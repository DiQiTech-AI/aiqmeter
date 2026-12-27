import {
  extractRequestId,
  mapHttpStatusToRunError,
  parseRetryAfterMs,
} from "../engine/errors";
import type { CancellationToken } from "../ports/clock";
import type { HttpRequest, SafeResponseHeaders } from "../ports/transport";
import type { CorsProxyConfig, JsonValue, SecretMaterial } from "../types/provider";
import type { RunError, RunErrorCode } from "../types/run";
import {
  parseHttpUrl,
  type ProviderProtocolId,
  type UpstreamRequestSpec,
} from "./protocol";

export interface CorsProxyRequestBody {
  readonly targetOrigin: string;
  readonly upstreamPath: string;
  readonly providerProtocol: ProviderProtocolId;
  readonly body: JsonValue;
}

const VALID_PROXY_ERROR_CODES: ReadonlySet<string> = new Set<RunErrorCode>([
  "timeout",
  "rate_limited",
  "authentication_failed",
  "cors_suspected",
  "network_interrupted",
  "stream_protocol_error",
  "invalid_provider_response",
  "provider_unavailable",
  "judge_failed",
  "dataset_invalid",
  "cancelled",
  "storage_failed",
  "unknown",
]);

/**
 * Wraps an upstream provider request into the ADR-005 CORS Proxy v1 contract:
 * - POST /v1/stream/:routeId
 * - JSON body strictly limited to 4 whitelisted fields:
 *   targetOrigin, upstreamPath, providerProtocol, body
 * - Secrets injected only into request headers right before dispatch.
 */
export function buildCorsProxyHttpRequest(options: {
  readonly config: CorsProxyConfig;
  readonly upstream: UpstreamRequestSpec;
  readonly upstreamKey: SecretMaterial;
  readonly proxyToken?: SecretMaterial;
  readonly timeoutMs: number;
  readonly signal?: CancellationToken;
}): HttpRequest {
  const { config, upstream, upstreamKey, proxyToken, timeoutMs, signal } =
    options;
  const parsedProxy = parseHttpUrl(config.proxyBaseUrl);
  const proxyOrigin = parsedProxy ? parsedProxy.origin : config.proxyBaseUrl;
  const proxyPrefix = parsedProxy
    ? parsedProxy.pathname.replace(/\/+$/, "")
    : "";
  const url = `${proxyOrigin}${proxyPrefix}/v1/stream/${encodeURIComponent(config.routeId)}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    "X-AIQMeter-Upstream-Key": upstreamKey.value,
  };

  if (proxyToken !== undefined) {
    headers["X-AIQMeter-Proxy-Token"] = proxyToken.value;
  }

  const payload: CorsProxyRequestBody = {
    targetOrigin: config.targetOrigin,
    upstreamPath: upstream.upstreamPath,
    providerProtocol: upstream.protocol,
    body: upstream.body,
  };

  return {
    method: "POST",
    url,
    headers,
    body: JSON.stringify(payload),
    timeoutMs,
    ...(signal !== undefined ? { signal } : {}),
  };
}

/**
 * Maps an ADR-005 proxy JSON error body to a structured RunError.
 */
export function parseCorsProxyError(
  status: number,
  bodyText: string,
  headers: SafeResponseHeaders,
  phase: RunError["phase"] = "request",
): RunError {
  const headerRequestId = extractRequestId(headers);
  const retryAfterMs = parseRetryAfterMs(headers["retry-after"]);

  if (bodyText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(bodyText);
      if (typeof parsed === "object" && parsed !== null) {
        const record = parsed as Record<string, unknown>;
        const rawCode = record["code"];
        const message =
          typeof record["message"] === "string" && record["message"].length > 0
            ? record["message"]
            : undefined;
        const retryable =
          typeof record["retryable"] === "boolean"
            ? record["retryable"]
            : undefined;
        const upstreamStatus =
          typeof record["upstreamStatus"] === "number"
            ? record["upstreamStatus"]
            : status;
        const requestId =
          typeof record["requestId"] === "string" && record["requestId"].length > 0
            ? record["requestId"]
            : headerRequestId;
        const bodyRetryAfterMs =
          typeof record["retryAfterMs"] === "number" &&
          record["retryAfterMs"] >= 0
            ? record["retryAfterMs"]
            : retryAfterMs;

        if (typeof rawCode === "string" && VALID_PROXY_ERROR_CODES.has(rawCode)) {
          const code = rawCode as RunErrorCode;
          return {
            code,
            phase,
            message: message ?? `CORS proxy returned error (${code}).`,
            retryable:
              retryable ??
              (code === "rate_limited" ||
                code === "timeout" ||
                code === "provider_unavailable" ||
                code === "network_interrupted"),
            httpStatus: upstreamStatus,
            ...(bodyRetryAfterMs !== undefined
              ? { retryAfterMs: bodyRetryAfterMs }
              : {}),
            ...(requestId !== undefined ? { providerRequestId: requestId } : {}),
          };
        }
      }
    } catch {
      // Fallback to status-based mapping
    }
  }

  return mapHttpStatusToRunError(status, {
    phase,
    headers,
  });
}
