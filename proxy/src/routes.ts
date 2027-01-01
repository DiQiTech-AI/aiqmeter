import { validateTargetOrigin } from "./security.ts";

export type ProviderProtocol =
  | "openai"
  | "anthropic"
  | "google"
  | "deepseek"
  | "openai_compatible";

export type UpstreamAuthMode = "bearer" | "anthropic" | "google_header";

export interface ProxyRouteConfig {
  readonly routeId: string;
  readonly providerProtocol: ProviderProtocol;
  readonly allowedOrigin: string;
  readonly allowedPathPrefixes: readonly string[];
  readonly upstreamAuthMode: UpstreamAuthMode;
  readonly anthropicVersion?: string;
}

export const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";

const VALID_PROTOCOLS = new Set<ProviderProtocol>([
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "openai_compatible",
]);

const VALID_AUTH_MODES = new Set<UpstreamAuthMode>([
  "bearer",
  "anthropic",
  "google_header",
]);

const ROUTE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * Built-in trusted route table per ADR-005.
 * Clients can only select one of these routeIds (or custom routes configured via CUSTOM_ROUTES_JSON).
 */
export const DEFAULT_PROXY_ROUTES: readonly ProxyRouteConfig[] = Object.freeze([
  Object.freeze({
    routeId: "openai-chat",
    providerProtocol: "openai",
    allowedOrigin: "https://api.openai.com",
    allowedPathPrefixes: Object.freeze(["/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "anthropic-messages",
    providerProtocol: "anthropic",
    allowedOrigin: "https://api.anthropic.com",
    allowedPathPrefixes: Object.freeze(["/v1/messages"]),
    upstreamAuthMode: "anthropic",
    anthropicVersion: DEFAULT_ANTHROPIC_VERSION,
  }),
  Object.freeze({
    routeId: "google-gemini",
    providerProtocol: "google",
    allowedOrigin: "https://generativelanguage.googleapis.com",
    allowedPathPrefixes: Object.freeze(["/v1beta/models/", "/v1/models/"]),
    upstreamAuthMode: "google_header",
  }),
  Object.freeze({
    routeId: "deepseek-chat",
    providerProtocol: "deepseek",
    allowedOrigin: "https://api.deepseek.com",
    allowedPathPrefixes: Object.freeze(["/chat/completions", "/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "zhipu-glm",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://open.bigmodel.cn",
    allowedPathPrefixes: Object.freeze(["/api/paas/v4/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "aliyun-qwen",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://dashscope.aliyuncs.com",
    allowedPathPrefixes: Object.freeze(["/compatible-mode/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "moonshot-kimi",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://api.moonshot.cn",
    allowedPathPrefixes: Object.freeze(["/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "volcengine-doubao",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://ark.cn-beijing.volces.com",
    allowedPathPrefixes: Object.freeze(["/api/v3/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "minimax",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://api.minimax.chat",
    allowedPathPrefixes: Object.freeze(["/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "siliconflow",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://api.siliconflow.cn",
    allowedPathPrefixes: Object.freeze(["/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "xai-grok",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://api.x.ai",
    allowedPathPrefixes: Object.freeze(["/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
  Object.freeze({
    routeId: "openrouter",
    providerProtocol: "openai_compatible",
    allowedOrigin: "https://openrouter.ai",
    allowedPathPrefixes: Object.freeze(["/api/v1/chat/completions"]),
    upstreamAuthMode: "bearer",
  }),
]);

export class RouteConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RouteConfigError";
  }
}

function validateRoutePrefix(prefix: unknown): string {
  if (typeof prefix !== "string" || !prefix.startsWith("/") || prefix.startsWith("//")) {
    throw new RouteConfigError("Route allowedPathPrefixes entries must start with a single '/'.");
  }
  if (/[?#\\\s\u0000-\u001f\u007f]/.test(prefix) || prefix.includes("..")) {
    throw new RouteConfigError("Route allowedPathPrefixes entry contains forbidden characters.");
  }
  return prefix;
}

function validateCustomRoute(
  entry: unknown,
  allowLoopbackDev: boolean,
): ProxyRouteConfig {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    throw new RouteConfigError("Each custom route must be a JSON object.");
  }

  const record = entry as Record<string, unknown>;
  const {
    routeId,
    providerProtocol,
    allowedOrigin,
    allowedPathPrefixes,
    upstreamAuthMode,
    anthropicVersion,
  } = record;

  if (typeof routeId !== "string" || !ROUTE_ID_PATTERN.test(routeId)) {
    throw new RouteConfigError("Invalid custom routeId.");
  }

  if (
    typeof providerProtocol !== "string" ||
    !VALID_PROTOCOLS.has(providerProtocol as ProviderProtocol)
  ) {
    throw new RouteConfigError(`Invalid providerProtocol for route '${routeId}'.`);
  }

  if (
    typeof upstreamAuthMode !== "string" ||
    !VALID_AUTH_MODES.has(upstreamAuthMode as UpstreamAuthMode)
  ) {
    throw new RouteConfigError(`Invalid upstreamAuthMode for route '${routeId}'.`);
  }

  if (typeof allowedOrigin !== "string") {
    throw new RouteConfigError(`Invalid allowedOrigin for route '${routeId}'.`);
  }
  const originCheck = validateTargetOrigin(allowedOrigin, { allowLoopbackDev });
  if (!originCheck.ok || !originCheck.normalizedOrigin) {
    throw new RouteConfigError(
      `Unsafe allowedOrigin for route '${routeId}': ${originCheck.reason ?? "invalid origin"}`,
    );
  }

  if (!Array.isArray(allowedPathPrefixes) || allowedPathPrefixes.length === 0) {
    throw new RouteConfigError(`Route '${routeId}' must define at least one allowedPathPrefixes entry.`);
  }
  const validatedPrefixes = allowedPathPrefixes.map((prefix) => validateRoutePrefix(prefix));

  if (anthropicVersion !== undefined && (typeof anthropicVersion !== "string" || !anthropicVersion.trim())) {
    throw new RouteConfigError(`Invalid anthropicVersion for route '${routeId}'.`);
  }

  return Object.freeze({
    routeId,
    providerProtocol: providerProtocol as ProviderProtocol,
    allowedOrigin: originCheck.normalizedOrigin,
    allowedPathPrefixes: Object.freeze(validatedPrefixes),
    upstreamAuthMode: upstreamAuthMode as UpstreamAuthMode,
    ...(anthropicVersion !== undefined ? { anthropicVersion } : {}),
  });
}

/**
 * Builds the active trusted route registry from built-in routes and optional CUSTOM_ROUTES_JSON.
 */
export function loadRouteRegistry(
  customRoutesJson: string | undefined,
  allowLoopbackDev: boolean,
): ReadonlyMap<string, ProxyRouteConfig> {
  const registry = new Map<string, ProxyRouteConfig>();
  for (const route of DEFAULT_PROXY_ROUTES) {
    registry.set(route.routeId, route);
  }

  if (!customRoutesJson || !customRoutesJson.trim()) {
    return registry;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(customRoutesJson);
  } catch {
    throw new RouteConfigError("CUSTOM_ROUTES_JSON is not valid JSON.");
  }

  if (!Array.isArray(parsed)) {
    throw new RouteConfigError("CUSTOM_ROUTES_JSON must be a JSON array of route objects.");
  }

  for (const item of parsed) {
    const validated = validateCustomRoute(item, allowLoopbackDev);
    registry.set(validated.routeId, validated);
  }

  return registry;
}
