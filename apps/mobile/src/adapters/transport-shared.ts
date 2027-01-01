import type {
  CancellationToken,
  SafeResponseHeaderName,
  SafeResponseHeaders,
} from "@aiqmeter/core";

export const SAFE_RESPONSE_HEADER_WHITELIST: readonly SafeResponseHeaderName[] = [
  "content-type",
  "retry-after",
  "x-request-id",
  "x-aiqmeter-request-id",
  "openai-request-id",
  "request-id",
  "anthropic-request-id",
];

export type TransportErrorCode =
  | "cancelled"
  | "timeout"
  | "cors_suspected"
  | "network_interrupted";

export class TransportError extends Error {
  readonly code: TransportErrorCode;
  readonly causeCode?: string;
  readonly corsSuspected?: boolean;

  constructor(
    code: TransportErrorCode,
    message: string,
    options?: { readonly causeCode?: string; readonly corsSuspected?: boolean },
  ) {
    super(message);
    this.name =
      code === "cancelled"
        ? "AbortError"
        : code === "timeout"
          ? "TimeoutError"
          : "TransportError";
    this.code = code;
    if (options?.causeCode !== undefined) {
      this.causeCode = options.causeCode;
    }
    if (options?.corsSuspected !== undefined) {
      this.corsSuspected = options.corsSuspected;
    }
  }
}

export function extractSafeResponseHeaders(
  headers: { get(name: string): string | null },
): SafeResponseHeaders {
  const result: Partial<Record<SafeResponseHeaderName, string>> = {};
  for (const headerName of SAFE_RESPONSE_HEADER_WHITELIST) {
    const value = headers.get(headerName);
    if (value !== null && value.length > 0) {
      result[headerName] = value;
    }
  }
  return result;
}

export interface LinkedAbortHandle {
  readonly controller: AbortController;
  readonly getAbortReason: () => "cancelled" | "timeout" | null;
  readonly resetTimeout: () => void;
  readonly cleanup: () => void;
}

export function createLinkedAbortHandle(
  timeoutMs: number,
  signal?: CancellationToken,
): LinkedAbortHandle {
  const controller = new AbortController();
  let abortReason: "cancelled" | "timeout" | null = null;
  let cleaned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const unsubscribe = signal?.onCancel(() => {
    if (abortReason === null) {
      abortReason = "cancelled";
      controller.abort();
    }
  });

  if (signal?.isCancelled && abortReason === null) {
    abortReason = "cancelled";
    controller.abort();
  }

  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60000;

  const resetTimeout = () => {
    if (cleaned || abortReason !== null) {
      return;
    }
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      if (abortReason === null) {
        abortReason = "timeout";
        controller.abort();
      }
    }, effectiveTimeoutMs);
  };

  resetTimeout();

  return {
    controller,
    getAbortReason: () => abortReason,
    resetTimeout,
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      unsubscribe?.();
    },
  };
}

export function mapAbortOrStreamError(
  err: unknown,
  abortReason: "cancelled" | "timeout" | null,
  options: { readonly webOpaqueTypeErrorAsCors: boolean },
): TransportError {
  if (err instanceof TransportError) {
    return err;
  }
  if (abortReason === "cancelled") {
    return new TransportError("cancelled", "Request was cancelled by caller.", {
      causeCode: "cancelled",
    });
  }
  if (abortReason === "timeout") {
    return new TransportError("timeout", "Request timed out.", {
      causeCode: "timeout",
    });
  }

  if (
    options.webOpaqueTypeErrorAsCors &&
    err instanceof TypeError
  ) {
    return new TransportError(
      "cors_suspected",
      "Browser fetch failed with an opaque TypeError (possible CORS, DNS, TLS, or offline issue).",
      {
        causeCode: "browser_fetch_type_error",
        corsSuspected: true,
      },
    );
  }

  const message =
    err instanceof Error && err.message.length > 0
      ? err.message
      : "Network transport interrupted.";

  if (err instanceof Error && err.name === "AbortError") {
    return new TransportError("cancelled", message, { causeCode: "abort_err" });
  }

  return new TransportError("network_interrupted", message, {
    causeCode: "network_error",
  });
}

export function readableStreamToAsyncIterable(
  stream: ReadableStream<Uint8Array>,
  onFinally: () => void,
  onError: (err: unknown) => TransportError,
  onActivity?: () => void,
): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      const reader = stream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value !== undefined && value.byteLength > 0) {
            onActivity?.();
            yield value;
          }
        }
      } catch (err) {
        throw onError(err);
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Ignore releaseLock errors when stream already errored
        }
        onFinally();
      }
    },
  };
}

export function singleChunkAsyncIterable(
  bytes: Uint8Array,
  onFinally: () => void,
): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      try {
        if (bytes.byteLength > 0) {
          yield bytes;
        }
      } finally {
        onFinally();
      }
    },
  };
}
