import type { GenerationParameters, PromptMessage } from "../types/benchmark";
import type { LocalRuntimeProvider } from "../types/provider";
import type { TokenCounts } from "../types/run";
import type { CancellationToken } from "./clock";

export type SafeResponseHeaderName =
  | "content-type"
  | "retry-after"
  | "x-request-id"
  | "x-aiqmeter-request-id"
  | "openai-request-id"
  | "request-id"
  | "anthropic-request-id";

export type SafeResponseHeaders = Readonly<
  Partial<Record<SafeResponseHeaderName, string>>
>;

export interface HttpRequest {
  readonly method: "POST" | "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal?: CancellationToken;
}

export interface HttpStreamResponse {
  readonly status: number;
  readonly headers: SafeResponseHeaders;
  readonly body: AsyncIterable<Uint8Array>;
  /**
   * Indicates whether the underlying runtime guarantees incremental chunk delivery.
   * When explicitly false, callers must not emit TTFT / throughput scores (ADR-004).
   */
  readonly streamingSupported?: boolean;
}

export interface HttpTransport {
  stream(request: HttpRequest): Promise<HttpStreamResponse>;
}

export interface LocalRuntimeRequest {
  readonly provider: LocalRuntimeProvider;
  readonly messages: readonly PromptMessage[];
  readonly generation: GenerationParameters;
  readonly timeoutMs: number;
  readonly signal?: CancellationToken;
}

export type LocalRuntimeEvent =
  | { readonly type: "text_delta"; readonly text: string }
  | {
      readonly type: "done";
      readonly finishReason?: string;
      readonly tokenCounts?: TokenCounts;
    };

export interface LocalRuntimePort {
  stream(request: LocalRuntimeRequest): AsyncIterable<LocalRuntimeEvent>;
}
