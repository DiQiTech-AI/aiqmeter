import type { CancellationToken, ClockPort } from "../ports/clock";
import type { SecretStorePort } from "../ports/secrets";
import type {
  HttpRequest,
  HttpTransport,
  LocalRuntimePort,
} from "../ports/transport";
import {
  buildCorsProxyHttpRequest,
  parseCorsProxyError,
} from "../providers/cors-proxy";
import { validateEndpointUrl } from "../providers/protocol";
import {
  resolveProviderDefaultBaseUrl,
  resolveProviderRuntime,
} from "../providers/registry";
import { SseStreamParser } from "../providers/sse";
import { Utf8StreamDecoder } from "../providers/utf8";
import type { GenerationParameters, PromptMessage } from "../types/benchmark";
import type {
  ConnectionRoute,
  Provider,
  SecretMaterial,
} from "../types/provider";
import type { RunError, TokenCountSource } from "../types/run";
import { mapTransportExceptionToRunError } from "./errors";
import { redactRunError } from "./redaction";

const CONNECTIVITY_PROBE_MESSAGES: readonly PromptMessage[] = [
  { role: "user", content: "Reply with OK." },
];

const CONNECTIVITY_PROBE_GENERATION: GenerationParameters = {
  maxOutputTokens: 256,
  temperature: 0,
};

export interface ConnectivityCheckInput {
  readonly provider: Provider;
  readonly clock: ClockPort;
  readonly transport: HttpTransport;
  readonly secretStore: SecretStorePort;
  readonly localRuntime?: LocalRuntimePort;
  readonly signal?: CancellationToken;
}

export interface ConnectivityCheckSuccess {
  readonly ok: true;
  readonly connectionMode: ConnectionRoute["mode"] | "local";
  readonly httpStatus?: number;
  readonly timeToFirstTokenMs?: number;
  readonly totalLatencyMs: number;
  readonly tokenCountSource: TokenCountSource;
  readonly streamingSupported: boolean;
}

export interface ConnectivityCheckFailure {
  readonly ok: false;
  readonly connectionMode: ConnectionRoute["mode"] | "local";
  readonly httpStatus?: number;
  readonly totalLatencyMs: number;
  readonly error: RunError;
}

export type ConnectivityCheckResult =
  | ConnectivityCheckSuccess
  | ConnectivityCheckFailure;

async function readStreamToText(body: AsyncIterable<Uint8Array>): Promise<string> {
  const decoder = new Utf8StreamDecoder();
  let text = "";
  for await (const chunk of body) {
    text += decoder.decode(chunk);
  }
  text += decoder.flush();
  return text;
}

function makeConnectivityError(
  code: RunError["code"],
  message: string,
  causeCode?: string,
): RunError {
  return {
    code,
    phase: "connectivity",
    message,
    retryable: false,
    ...(causeCode !== undefined ? { causeCode } : {}),
  };
}

/**
 * One-click connectivity probe following docs/ARCHITECTURE.md ADR-004 & ADR-005:
 * 1. Local validation: model non-empty, HTTPS/loopback URL, Proxy trust acknowledged,
 *    SecretRef resolvable.
 * 2. Low-cost streaming request (with headroom for reasoning models) validating
 *    first visible delta and valid protocol completion event.
 * 3. Returns structured diagnostics without persisting raw text to history.
 */
export async function runConnectivityCheck(
  input: ConnectivityCheckInput,
): Promise<ConnectivityCheckResult> {
  const { provider, clock, transport, secretStore, localRuntime, signal } =
    input;
  const connectionMode: ConnectionRoute["mode"] | "local" =
    provider.kind === "local_runtime" ? "local" : provider.connection.mode;
  const startMs = clock.nowMonotonicMs();

  if (provider.model.trim().length === 0) {
    return {
      ok: false,
      connectionMode,
      totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
      error: makeConnectivityError(
        "invalid_provider_response",
        "Provider model name must not be empty.",
        "empty_model",
      ),
    };
  }

  const resolvedRuntime = resolveProviderRuntime(
    provider,
    localRuntime,
    "connectivity",
  );
  if (resolvedRuntime.kind === "unavailable") {
    return {
      ok: false,
      connectionMode,
      totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
      error: resolvedRuntime.error,
    };
  }

  if (resolvedRuntime.kind === "local" && provider.kind === "local_runtime") {
    try {
      let firstVisibleDeltaMs: number | undefined;
      let sawDone = false;
      let tokenCountSource: TokenCountSource = "unavailable";

      for await (const event of resolvedRuntime.runtime.stream({
        provider,
        messages: CONNECTIVITY_PROBE_MESSAGES,
        generation: CONNECTIVITY_PROBE_GENERATION,
        timeoutMs: provider.requestTimeoutMs,
        ...(signal !== undefined ? { signal } : {}),
      })) {
        if (event.type === "text_delta" && event.text.length > 0) {
          if (firstVisibleDeltaMs === undefined) {
            firstVisibleDeltaMs = clock.nowMonotonicMs();
          }
        } else if (event.type === "done") {
          sawDone = true;
          if (event.tokenCounts) {
            tokenCountSource = event.tokenCounts.source;
          }
        }
      }

      const totalLatencyMs = Math.max(0, clock.nowMonotonicMs() - startMs);
      if (firstVisibleDeltaMs === undefined || !sawDone) {
        return {
          ok: false,
          connectionMode,
          totalLatencyMs,
          error: makeConnectivityError(
            "stream_protocol_error",
            "Local runtime stream did not emit both visible text and completion event.",
          ),
        };
      }

      return {
        ok: true,
        connectionMode,
        timeToFirstTokenMs: Math.max(0, firstVisibleDeltaMs - startMs),
        totalLatencyMs,
        tokenCountSource,
        streamingSupported: true,
      };
    } catch (err) {
      return {
        ok: false,
        connectionMode,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
        error: mapTransportExceptionToRunError(err, "connectivity"),
      };
    }
  }

  // Cloud / OpenAI-Compatible validation
  if (provider.kind === "local_runtime" || resolvedRuntime.kind !== "http") {
    return {
      ok: false,
      connectionMode,
      totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
      error: makeConnectivityError("unknown", "Invalid provider runtime state."),
    };
  }

  const baseUrl = resolveProviderDefaultBaseUrl(provider);
  const baseUrlValidation = validateEndpointUrl(baseUrl);
  if (!baseUrlValidation.ok) {
    return {
      ok: false,
      connectionMode,
      totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
      error: makeConnectivityError(
        "invalid_provider_response",
        baseUrlValidation.reason ?? "Invalid provider base URL.",
        "invalid_url",
      ),
    };
  }

  if (provider.connection.mode === "cors_proxy") {
    const proxy = provider.connection;
    if (proxy.trustAcknowledgedAt.trim().length === 0) {
      return {
        ok: false,
        connectionMode,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
        error: makeConnectivityError(
          "invalid_provider_response",
          "CORS proxy trust acknowledgement is required before sending requests.",
          "proxy_trust_missing",
        ),
      };
    }
    if (proxy.routeId.trim().length === 0) {
      return {
        ok: false,
        connectionMode,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
        error: makeConnectivityError(
          "invalid_provider_response",
          "CORS proxy routeId must not be empty.",
          "invalid_proxy_route",
        ),
      };
    }
    const proxyUrlValidation = validateEndpointUrl(proxy.proxyBaseUrl);
    if (!proxyUrlValidation.ok) {
      return {
        ok: false,
        connectionMode,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
        error: makeConnectivityError(
          "invalid_provider_response",
          proxyUrlValidation.reason ?? "Invalid CORS proxy URL.",
          "invalid_proxy_url",
        ),
      };
    }
    const targetOriginValidation = validateEndpointUrl(proxy.targetOrigin);
    if (!targetOriginValidation.ok) {
      return {
        ok: false,
        connectionMode,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
        error: makeConnectivityError(
          "invalid_provider_response",
          targetOriginValidation.reason ?? "Invalid CORS proxy targetOrigin.",
          "invalid_target_origin",
        ),
      };
    }
  }

  const resolvedSecrets: SecretMaterial[] = [];
  const apiKeyMaterial = await secretStore.resolve(provider.secretRef);
  if (!apiKeyMaterial || apiKeyMaterial.value.trim().length === 0) {
    return {
      ok: false,
      connectionMode,
      totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
      error: makeConnectivityError(
        "authentication_failed",
        "API key could not be resolved from SecretStore.",
        "secret_not_found",
      ),
    };
  }
  resolvedSecrets.push(apiKeyMaterial);

  let proxyTokenMaterial: SecretMaterial | undefined;
  if (
    provider.connection.mode === "cors_proxy" &&
    provider.connection.proxyTokenRef !== undefined
  ) {
    const resolvedProxyToken = await secretStore.resolve(
      provider.connection.proxyTokenRef,
    );
    if (!resolvedProxyToken || resolvedProxyToken.value.trim().length === 0) {
      return {
        ok: false,
        connectionMode,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - startMs),
        error: makeConnectivityError(
          "authentication_failed",
          "CORS proxy token could not be resolved from SecretStore.",
          "proxy_secret_not_found",
        ),
      };
    }
    proxyTokenMaterial = resolvedProxyToken;
    resolvedSecrets.push(resolvedProxyToken);
  }

  const adapter = resolvedRuntime.adapter;
  const upstream = adapter.buildUpstreamRequest({
    provider,
    apiKey: apiKeyMaterial.value,
    messages: CONNECTIVITY_PROBE_MESSAGES,
    generation: CONNECTIVITY_PROBE_GENERATION,
  });

  const httpRequest: HttpRequest =
    provider.connection.mode === "cors_proxy"
      ? buildCorsProxyHttpRequest({
          config: provider.connection,
          upstream,
          upstreamKey: apiKeyMaterial,
          ...(proxyTokenMaterial !== undefined
            ? { proxyToken: proxyTokenMaterial }
            : {}),
          timeoutMs: provider.requestTimeoutMs,
          ...(signal !== undefined ? { signal } : {}),
        })
      : {
          method: "POST",
          url: `${upstream.targetOrigin}${upstream.upstreamPath}`,
          headers: upstream.headers,
          body: JSON.stringify(upstream.body),
          timeoutMs: provider.requestTimeoutMs,
          ...(signal !== undefined ? { signal } : {}),
        };

  const requestStartMs = clock.nowMonotonicMs();

  try {
    const response = await transport.stream(httpRequest);
    if (response.status < 200 || response.status >= 300) {
      const errorBody = await readStreamToText(response.body);
      const rawError =
        provider.connection.mode === "cors_proxy"
          ? parseCorsProxyError(
              response.status,
              errorBody,
              response.headers,
              "connectivity",
            )
          : {
              ...adapter.parseHttpError(
                response.status,
                errorBody,
                response.headers,
              ),
              phase: "connectivity" as const,
            };
      return {
        ok: false,
        connectionMode,
        httpStatus: response.status,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - requestStartMs),
        error: redactRunError(rawError, resolvedSecrets),
      };
    }

    const utf8Decoder = new Utf8StreamDecoder();
    const sseParser = new SseStreamParser();
    const streamParser = adapter.createStreamParser();

    let firstVisibleDeltaMs: number | undefined;
    let sawDone = false;
    let tokenCountSource: TokenCountSource = "unavailable";

    const processProviderEvents = (
      events: ReturnType<typeof streamParser.pushEvent>,
    ): RunError | null => {
      for (const ev of events) {
        if (ev.type === "visible_delta") {
          if (firstVisibleDeltaMs === undefined) {
            firstVisibleDeltaMs = clock.nowMonotonicMs();
          }
        } else if (ev.type === "usage") {
          tokenCountSource = ev.tokenCounts.source;
        } else if (ev.type === "done") {
          sawDone = true;
          if (ev.tokenCounts) {
            tokenCountSource = ev.tokenCounts.source;
          }
        } else if (ev.type === "error") {
          return { ...ev.error, phase: "connectivity" };
        }
      }
      return null;
    };

    for await (const chunk of response.body) {
      const text = utf8Decoder.decode(chunk);
      const sseEvents = sseParser.push(text);
      for (const sseEvent of sseEvents) {
        const err = processProviderEvents(streamParser.pushEvent(sseEvent));
        if (err) {
          return {
            ok: false,
            connectionMode,
            httpStatus: response.status,
            totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - requestStartMs),
            error: redactRunError(err, resolvedSecrets),
          };
        }
      }
    }

    const trailingText = utf8Decoder.flush();
    const trailingSse = [
      ...sseParser.push(trailingText),
      ...sseParser.flush(),
    ];
    for (const sseEvent of trailingSse) {
      const err = processProviderEvents(streamParser.pushEvent(sseEvent));
      if (err) {
        return {
          ok: false,
          connectionMode,
          httpStatus: response.status,
          totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - requestStartMs),
          error: redactRunError(err, resolvedSecrets),
        };
      }
    }

    const finishErr = processProviderEvents(streamParser.finish());
    if (finishErr) {
      return {
        ok: false,
        connectionMode,
        httpStatus: response.status,
        totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - requestStartMs),
        error: redactRunError(finishErr, resolvedSecrets),
      };
    }

    const totalLatencyMs = Math.max(0, clock.nowMonotonicMs() - requestStartMs);
    if (!sawDone || firstVisibleDeltaMs === undefined) {
      return {
        ok: false,
        connectionMode,
        httpStatus: response.status,
        totalLatencyMs,
        error: makeConnectivityError(
          "stream_protocol_error",
          "Provider stream completed without emitting visible text and a protocol completion signal.",
        ),
      };
    }

    const streamingSupported = response.streamingSupported !== false;
    return {
      ok: true,
      connectionMode,
      httpStatus: response.status,
      ...(streamingSupported
        ? { timeToFirstTokenMs: Math.max(0, firstVisibleDeltaMs - requestStartMs) }
        : {}),
      totalLatencyMs,
      tokenCountSource,
      streamingSupported,
    };
  } catch (err) {
    const mapped = mapTransportExceptionToRunError(err, "connectivity");
    return {
      ok: false,
      connectionMode,
      totalLatencyMs: Math.max(0, clock.nowMonotonicMs() - requestStartMs),
      error: redactRunError(mapped, resolvedSecrets),
    };
  }
}
