import {
  DEFAULT_ANTHROPIC_VERSION,
  loadRouteRegistry,
  RouteConfigError,
  type ProxyRouteConfig,
} from "./routes.ts";
import {
  DEFAULT_MAX_BODY_BYTES,
  parseAllowedOrigins,
  readAndValidateProxyPayload,
  timingSafeEqualString,
  validateCorsOrigin,
  validateTargetOrigin,
  validateUpstreamPath,
} from "./security.ts";

export interface ProxyEnv {
  readonly ALLOWED_ORIGINS?: string;
  readonly PROXY_TOKEN?: string;
  readonly CUSTOM_ROUTES_JSON?: string;
  readonly ALLOW_LOOPBACK_DEV?: string;
  readonly MAX_BODY_BYTES?: string;
  readonly UPSTREAM_TIMEOUT_MS?: string;
}

export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface ProxyErrorBody {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly upstreamStatus?: number;
  readonly requestId: string;
}

const CORS_ALLOW_METHODS = "POST, OPTIONS";
const CORS_ALLOW_HEADERS =
  "Content-Type, Accept, X-AIQMeter-Proxy-Token, X-AIQMeter-Upstream-Key";
const CORS_EXPOSE_HEADERS = "X-AIQMeter-Request-Id, Retry-After";
const DEFAULT_UPSTREAM_TIMEOUT_MS = 60_000;
const STREAM_ROUTE_PATTERN = /^\/v1\/stream\/([a-zA-Z0-9_-]+)$/;

function generateRequestId(): string {
  return `req_${crypto.randomUUID().replace(/-/g, "")}`;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function sanitizeRetryAfter(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || /[\r\n]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function buildCorsHeaders(allowedOrigin: string | undefined, requestId: string): Headers {
  const headers = new Headers();
  headers.set("X-AIQMeter-Request-Id", requestId);
  headers.set("Vary", "Origin");
  if (allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
    headers.set("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
  }
  return headers;
}

function jsonErrorResponse(params: {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly requestId: string;
  readonly allowedOrigin?: string;
  readonly upstreamStatus?: number;
  readonly retryAfter?: string | null;
}): Response {
  const headers = buildCorsHeaders(params.allowedOrigin, params.requestId);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  if (params.retryAfter) {
    headers.set("Retry-After", params.retryAfter);
  }

  const body: ProxyErrorBody = {
    code: params.code,
    message: params.message,
    retryable: params.retryable,
    ...(params.upstreamStatus !== undefined ? { upstreamStatus: params.upstreamStatus } : {}),
    requestId: params.requestId,
  };

  return new Response(JSON.stringify(body), {
    status: params.status,
    headers,
  });
}

function mapUpstreamHttpError(status: number): {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
} {
  if (status === 401 || status === 403) {
    return {
      status,
      code: "authentication_failed",
      message: `Upstream returned HTTP ${status}.`,
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      status: 429,
      code: "rate_limited",
      message: "Upstream returned HTTP 429.",
      retryable: true,
    };
  }
  if (status === 408 || status === 504) {
    return {
      status: 504,
      code: "timeout",
      message: `Upstream returned HTTP ${status}.`,
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      status: status === 503 ? 503 : 502,
      code: "provider_unavailable",
      message: `Upstream returned HTTP ${status}.`,
      retryable: true,
    };
  }
  return {
    status,
    code: "invalid_provider_response",
    message: `Upstream returned HTTP ${status}.`,
    retryable: false,
  };
}

function buildUpstreamHeaders(
  route: ProxyRouteConfig,
  upstreamKey: string,
  clientAccept: string | null,
): Headers {
  const headers = new Headers();
  headers.set("Content-Type", "application/json");

  const normalizedAccept = clientAccept?.trim().toLowerCase();
  if (normalizedAccept === "application/json") {
    headers.set("Accept", "application/json");
  } else {
    headers.set("Accept", "text/event-stream");
  }

  switch (route.upstreamAuthMode) {
    case "bearer":
      headers.set("Authorization", `Bearer ${upstreamKey}`);
      break;
    case "anthropic":
      headers.set("x-api-key", upstreamKey);
      headers.set("anthropic-version", route.anthropicVersion ?? DEFAULT_ANTHROPIC_VERSION);
      break;
    case "google_header":
      headers.set("x-goog-api-key", upstreamKey);
      break;
  }

  return headers;
}

/**
 * Pure request handler for the AIQMeter Web CORS Proxy v1 (ADR-005).
 * Never logs or echoes upstream keys, proxy tokens, Authorization headers, or request bodies.
 */
export async function handleProxyRequest(
  request: Request,
  env: ProxyEnv = {},
  fetcher: Fetcher = fetch,
): Promise<Response> {
  const requestId = generateRequestId();
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const originCheck = validateCorsOrigin(request.headers.get("origin"), allowedOrigins);

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    if (!originCheck.ok || !originCheck.origin) {
      return jsonErrorResponse({
        status: 403,
        code: "cors_origin_denied",
        message: "Origin is not allowed by proxy CORS policy.",
        retryable: false,
        requestId,
      });
    }

    const preflightHeaders = buildCorsHeaders(originCheck.origin, requestId);
    preflightHeaders.set("Access-Control-Allow-Methods", CORS_ALLOW_METHODS);
    preflightHeaders.set("Access-Control-Allow-Headers", CORS_ALLOW_HEADERS);
    preflightHeaders.set("Access-Control-Max-Age", "600");
    return new Response(null, {
      status: 204,
      headers: preflightHeaders,
    });
  }

  // Enforce exact Origin allowlist on all non-preflight requests
  if (!originCheck.ok || !originCheck.origin) {
    return jsonErrorResponse({
      status: 403,
      code: "cors_origin_denied",
      message: "Origin is not allowed by proxy CORS policy.",
      retryable: false,
      requestId,
    });
  }
  const allowedOrigin = originCheck.origin;

  if (request.method !== "POST") {
    return jsonErrorResponse({
      status: 405,
      code: "method_not_allowed",
      message: "Only POST and OPTIONS methods are supported.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const requestUrl = new URL(request.url);
  const routeMatch = STREAM_ROUTE_PATTERN.exec(requestUrl.pathname);
  if (!routeMatch || !routeMatch[1]) {
    return jsonErrorResponse({
      status: 404,
      code: "route_not_found",
      message: "Requested proxy route does not exist.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }
  const routeId = routeMatch[1];

  const allowLoopbackDev = env.ALLOW_LOOPBACK_DEV === "true";
  let routeRegistry: ReadonlyMap<string, ProxyRouteConfig>;
  try {
    routeRegistry = loadRouteRegistry(env.CUSTOM_ROUTES_JSON, allowLoopbackDev);
  } catch (error) {
    const message =
      error instanceof RouteConfigError
        ? "Proxy route configuration is invalid."
        : "Proxy configuration error.";
    return jsonErrorResponse({
      status: 500,
      code: "proxy_misconfigured",
      message,
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const route = routeRegistry.get(routeId);
  if (!route) {
    return jsonErrorResponse({
      status: 404,
      code: "route_not_found",
      message: `Route '${routeId}' is not configured on this proxy.`,
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  // Optional proxy token authentication (constant-time comparison)
  if (env.PROXY_TOKEN && env.PROXY_TOKEN.length > 0) {
    const providedToken = request.headers.get("x-aiqmeter-proxy-token");
    if (!providedToken || !timingSafeEqualString(providedToken, env.PROXY_TOKEN)) {
      return jsonErrorResponse({
        status: 401,
        code: "proxy_auth_failed",
        message: "Missing or invalid proxy token.",
        retryable: false,
        requestId,
        allowedOrigin,
      });
    }
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return jsonErrorResponse({
      status: 415,
      code: "unsupported_media_type",
      message: "Content-Type must be application/json.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const rawUpstreamKey = request.headers.get("x-aiqmeter-upstream-key");
  const upstreamKey = rawUpstreamKey?.trim() ?? "";
  if (!upstreamKey || /[\r\n]/.test(upstreamKey)) {
    return jsonErrorResponse({
      status: 400,
      code: "missing_upstream_key",
      message: "Header X-AIQMeter-Upstream-Key is required.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const maxBodyBytes = parsePositiveInt(env.MAX_BODY_BYTES, DEFAULT_MAX_BODY_BYTES);
  const payloadResult = await readAndValidateProxyPayload(request, maxBodyBytes);
  if (!payloadResult.ok) {
    return jsonErrorResponse({
      status: payloadResult.status,
      code: payloadResult.code,
      message: payloadResult.message,
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const { payload } = payloadResult;

  if (payload.providerProtocol !== route.providerProtocol) {
    return jsonErrorResponse({
      status: 400,
      code: "protocol_mismatch",
      message: "providerProtocol does not match the configured route.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const targetOriginCheck = validateTargetOrigin(payload.targetOrigin, { allowLoopbackDev });
  if (!targetOriginCheck.ok || !targetOriginCheck.normalizedOrigin) {
    return jsonErrorResponse({
      status: 403,
      code: "ssrf_blocked",
      message: targetOriginCheck.reason ?? "targetOrigin rejected by security policy.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  if (targetOriginCheck.normalizedOrigin !== route.allowedOrigin) {
    return jsonErrorResponse({
      status: 403,
      code: "target_origin_not_allowed",
      message: "targetOrigin does not match the trusted route allowlist.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const pathCheck = validateUpstreamPath(payload.upstreamPath, route.allowedPathPrefixes);
  if (!pathCheck.ok || !pathCheck.normalizedPath) {
    return jsonErrorResponse({
      status: 403,
      code: "upstream_path_not_allowed",
      message: pathCheck.reason ?? "upstreamPath is not allowed for this route.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  const upstreamUrl = new URL(pathCheck.normalizedPath, route.allowedOrigin);
  if (upstreamUrl.origin !== route.allowedOrigin || upstreamUrl.search || upstreamUrl.hash) {
    return jsonErrorResponse({
      status: 403,
      code: "ssrf_blocked",
      message: "Resolved upstream URL violates route origin boundary.",
      retryable: false,
      requestId,
      allowedOrigin,
    });
  }

  // Construct clean-room upstream headers and discard key reference immediately after injection
  const upstreamHeaders = buildUpstreamHeaders(
    route,
    upstreamKey,
    request.headers.get("accept"),
  );

  const timeoutMs = parsePositiveInt(env.UPSTREAM_TIMEOUT_MS, DEFAULT_UPSTREAM_TIMEOUT_MS);
  const abortController = new AbortController();
  const timeoutHandle = setTimeout(() => abortController.abort(), timeoutMs);

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetcher(upstreamUrl.toString(), {
      method: "POST",
      headers: upstreamHeaders,
      body: JSON.stringify(payload.body),
      redirect: "manual",
      signal: abortController.signal,
    });
  } catch (error) {
    clearTimeout(timeoutHandle);
    const isAbort =
      error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError");
    return jsonErrorResponse({
      status: isAbort ? 504 : 502,
      code: isAbort ? "timeout" : "network_interrupted",
      message: isAbort
        ? "Upstream request timed out."
        : "Failed to reach upstream provider.",
      retryable: true,
      requestId,
      allowedOrigin,
    });
  }
  clearTimeout(timeoutHandle);

  // Reject any redirect response to prevent cross-origin / SSRF redirect bypass
  if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
    await upstreamResponse.body?.cancel().catch(() => undefined);
    return jsonErrorResponse({
      status: 502,
      code: "upstream_redirect_blocked",
      message: "Upstream redirect responses are not permitted.",
      retryable: false,
      upstreamStatus: upstreamResponse.status,
      requestId,
      allowedOrigin,
    });
  }

  // Map upstream non-2xx errors into ADR-005 JSON format without echoing upstream body
  if (!upstreamResponse.ok) {
    const retryAfter = sanitizeRetryAfter(upstreamResponse.headers.get("retry-after"));
    await upstreamResponse.body?.cancel().catch(() => undefined);
    const mapped = mapUpstreamHttpError(upstreamResponse.status);
    return jsonErrorResponse({
      status: mapped.status,
      code: mapped.code,
      message: mapped.message,
      retryable: mapped.retryable,
      upstreamStatus: upstreamResponse.status,
      retryAfter,
      requestId,
      allowedOrigin,
    });
  }

  // Stream upstream response body directly without buffering
  const responseHeaders = buildCorsHeaders(allowedOrigin, requestId);
  responseHeaders.set(
    "Content-Type",
    upstreamResponse.headers.get("content-type") ?? "text/event-stream; charset=utf-8",
  );
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Accel-Buffering", "no");

  const retryAfter = sanitizeRetryAfter(upstreamResponse.headers.get("retry-after"));
  if (retryAfter) {
    responseHeaders.set("Retry-After", retryAfter);
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  });
}

export default {
  fetch(request: Request, env: ProxyEnv): Promise<Response> {
    return handleProxyRequest(request, env, fetch);
  },
};
