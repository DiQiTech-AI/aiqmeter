import type {
  CancellationToken,
  ClockPort,
  IsoDateTime,
} from "@aiqmeter/core";

export interface CancellationController {
  readonly token: CancellationToken;
  cancel(reason?: string): void;
}

export function createCancellationController(): CancellationController {
  const listeners = new Set<() => void>();

  const tokenState: {
    isCancelled: boolean;
    reason?: string;
    onCancel(listener: () => void): () => void;
  } = {
    isCancelled: false,
    onCancel(listener: () => void): () => void {
      if (tokenState.isCancelled) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    token: tokenState,
    cancel(reason?: string): void {
      if (tokenState.isCancelled) return;
      tokenState.isCancelled = true;
      if (reason !== undefined) {
        tokenState.reason = reason;
      }
      for (const listener of Array.from(listeners)) {
        try {
          listener();
        } catch {
          // Ignore listener exceptions during cancellation broadcast
        }
      }
      listeners.clear();
    },
  };
}

function createCancelledError(reason?: string): Error & { code: string } {
  const err = new Error(reason ?? "Operation was cancelled.") as Error & {
    code: string;
  };
  err.name = "AbortError";
  err.code = "cancelled";
  return err;
}

export function createClock(): ClockPort {
  return {
    nowMonotonicMs(): number {
      if (
        typeof globalThis !== "undefined" &&
        typeof globalThis.performance !== "undefined" &&
        typeof globalThis.performance.now === "function"
      ) {
        return globalThis.performance.now();
      }
      return Date.now();
    },

    nowIso(): IsoDateTime {
      return new Date().toISOString() as IsoDateTime;
    },

    sleep(ms: number, signal?: CancellationToken): Promise<void> {
      if (signal?.isCancelled) {
        return Promise.reject(createCancelledError(signal.reason));
      }
      if (ms <= 0) {
        return Promise.resolve();
      }

      return new Promise<void>((resolve, reject) => {
        let settled = false;
        let unsubscribe: (() => void) | undefined;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          unsubscribe?.();
          resolve();
        }, ms);

        if (signal) {
          unsubscribe = signal.onCancel(() => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(createCancelledError(signal.reason));
          });
        }
      });
    },
  };
}
