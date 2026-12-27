import type { SafeResponseHeaders } from "../ports/transport";
import type { RetryPolicy, RunError, RunErrorCode } from "../types/run";

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttemptsPerUnit: 3,
  initialBackoffMs: 1000,
  maxBackoffMs: 16000,
  jitterRatio: 0.2,
  retryableCodes: [
    "timeout",
    "rate_limited",
    "network_interrupted",
    "provider_unavailable",
    "stream_protocol_error",
  ],
};

export function extractRequestId(headers: SafeResponseHeaders): string | undefined {
  return (
    headers["x-aiqmeter-request-id"] ??
    headers["x-request-id"] ??
    headers["openai-request-id"] ??
    headers["anthropic-request-id"] ??
    headers["request-id"]
  );
}

/**
 * Parses Retry-After header (numeric seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(
  retryAfterHeader: string | undefined,
  nowMs?: number,
): number | undefined {
  if (!retryAfterHeader) return undefined;
  const trimmed = retryAfterHeader.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.round(seconds * 1000);
    }
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    const base = nowMs ?? Date.now();
    const diff = parsedDate - base;
    return diff > 0 ? Math.round(diff) : 0;
  }
  return undefined;
}

export function mapHttpStatusToRunError(
  status: number,
  options: {
    readonly phase?: RunError["phase"];
    readonly message?: string;
    readonly headers?: SafeResponseHeaders;
    readonly causeCode?: string;
    readonly nowMs?: number;
  } = {},
): RunError {
  const phase = options.phase ?? "request";
  const providerRequestId = options.headers
    ? extractRequestId(options.headers)
    : undefined;
  const retryAfterMs = options.headers
    ? parseRetryAfterMs(options.headers["retry-after"], options.nowMs)
    : undefined;

  let code: RunErrorCode;
  let retryable: boolean;
  let defaultMessage: string;

  if (status === 401 || status === 403) {
    code = "authentication_failed";
    retryable = false;
    defaultMessage = `Provider rejected credentials (HTTP ${status}).`;
  } else if (status === 429) {
    code = "rate_limited";
    retryable = true;
    defaultMessage = "Provider rate limit exceeded (HTTP 429).";
  } else if (status === 408 || status === 504) {
    code = "timeout";
    retryable = true;
    defaultMessage = `Provider request timed out (HTTP ${status}).`;
  } else if (status >= 500 && status <= 599) {
    code = "provider_unavailable";
    retryable = true;
    defaultMessage = `Provider returned server error (HTTP ${status}).`;
  } else if (status >= 400 && status <= 499) {
    code = "invalid_provider_response";
    retryable = false;
    defaultMessage = `Provider rejected request (HTTP ${status}).`;
  } else {
    code = "unknown";
    retryable = false;
    defaultMessage = `Unexpected HTTP status ${status}.`;
  }

  return {
    code,
    phase,
    message: options.message ?? defaultMessage,
    retryable,
    httpStatus: status,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(providerRequestId !== undefined ? { providerRequestId } : {}),
    ...(options.causeCode !== undefined ? { causeCode: options.causeCode } : {}),
  };
}

export interface TransportErrorLike {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly code?: unknown;
  readonly causeCode?: unknown;
}

export function mapTransportExceptionToRunError(
  error: unknown,
  phase: RunError["phase"] = "request",
): RunError {
  if (isRunError(error)) {
    return error;
  }

  const errObj =
    typeof error === "object" && error !== null
      ? (error as TransportErrorLike)
      : undefined;
  const name = typeof errObj?.name === "string" ? errObj.name : "";
  const message =
    typeof errObj?.message === "string" && errObj.message.length > 0
      ? errObj.message
      : "Transport request failed.";
  const codeField = typeof errObj?.code === "string" ? errObj.code : "";
  const causeCode =
    typeof errObj?.causeCode === "string"
      ? errObj.causeCode
      : codeField.length > 0
        ? codeField
        : undefined;

  const lowerMsg = message.toLowerCase();
  const lowerCode = codeField.toLowerCase();

  if (
    lowerCode === "cancelled" ||
    lowerCode === "abort_err" ||
    name === "AbortError" ||
    lowerMsg.includes("cancelled") ||
    lowerMsg.includes("aborted")
  ) {
    return {
      code: "cancelled",
      phase,
      message,
      retryable: false,
      ...(causeCode !== undefined ? { causeCode } : {}),
    };
  }

  if (
    lowerCode === "timeout" ||
    lowerCode === "etimedout" ||
    name === "TimeoutError" ||
    lowerMsg.includes("timed out") ||
    lowerMsg.includes("timeout")
  ) {
    return {
      code: "timeout",
      phase,
      message,
      retryable: true,
      ...(causeCode !== undefined ? { causeCode } : {}),
    };
  }

  if (
    lowerCode === "cors_suspected" ||
    (name === "TypeError" &&
      (lowerMsg.includes("failed to fetch") ||
        lowerMsg.includes("networkerror") ||
        lowerMsg.includes("load failed") ||
        lowerMsg.includes("cors")))
  ) {
    return {
      code: "cors_suspected",
      phase,
      message:
        "Browser fetch failed (possible CORS, DNS, TLS, or offline issue). Check developer tools, network, or configure a trusted CORS proxy.",
      retryable: false,
      ...(causeCode !== undefined ? { causeCode } : {}),
    };
  }

  return {
    code: "network_interrupted",
    phase,
    message,
    retryable: true,
    ...(causeCode !== undefined ? { causeCode } : {}),
  };
}

export function isRunError(value: unknown): value is RunError {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<RunError>;
  return (
    typeof candidate.code === "string" &&
    typeof candidate.phase === "string" &&
    typeof candidate.message === "string" &&
    typeof candidate.retryable === "boolean"
  );
}

/**
 * Computes retry delay in milliseconds.
 * Honors explicit Retry-After when present; otherwise uses exponential backoff with jitter.
 */
export function computeRetryDelayMs(
  policy: RetryPolicy,
  attemptNumber: number,
  error: RunError,
  randomFraction = 0.5,
): number {
  const clampedRandom = Math.max(0, Math.min(1, randomFraction));
  const exponent = Math.max(0, attemptNumber - 1);
  const exponential = Math.min(
    policy.maxBackoffMs,
    policy.initialBackoffMs * Math.pow(2, exponent),
  );
  const jitterSpan = exponential * Math.max(0, policy.jitterRatio);
  const jitterOffset = (clampedRandom * 2 - 1) * jitterSpan;
  const backoffWithJitter = Math.max(0, Math.round(exponential + jitterOffset));

  if (error.retryAfterMs !== undefined && error.retryAfterMs >= 0) {
    return Math.max(error.retryAfterMs, 0);
  }
  return backoffWithJitter;
}

export function isRetryableError(
  policy: RetryPolicy,
  error: RunError,
): boolean {
  if (!error.retryable) return false;
  if (error.code === "authentication_failed" || error.code === "cors_suspected" || error.code === "cancelled") {
    return false;
  }
  return policy.retryableCodes.includes(error.code);
}
