import type { IsoDateTime } from "../types/provider";

export interface CancellationToken {
  readonly isCancelled: boolean;
  readonly reason?: string;
  onCancel(listener: () => void): () => void;
}

export interface ClockPort {
  nowMonotonicMs(): number;
  nowIso(): IsoDateTime;
  sleep(ms: number, signal?: CancellationToken): Promise<void>;
}
