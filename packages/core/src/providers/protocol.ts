import type { GenerationParameters, PromptMessage } from "../types/benchmark";
import type {
  CloudProvider,
  JsonValue,
  OpenAICompatibleProvider,
} from "../types/provider";
import type { RunError, TokenCounts } from "../types/run";
import type { SafeResponseHeaders } from "../ports/transport";
import type { SseEvent } from "./sse";

export type ProviderProtocolId =
  | "openai"
  | "anthropic"
  | "google"
  | "deepseek"
  | "openai_compatible";

export type HttpCloudProvider = CloudProvider | OpenAICompatibleProvider;

export interface BuildProviderRequestInput {
  readonly provider: HttpCloudProvider;
  readonly apiKey: string;
  readonly messages: readonly PromptMessage[];
  readonly generation: GenerationParameters;
}

export interface UpstreamRequestSpec {
  readonly protocol: ProviderProtocolId;
  readonly targetOrigin: string;
  readonly upstreamPath: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: JsonValue;
}

export type ProviderStreamEvent =
  | { readonly type: "visible_delta"; readonly text: string }
  | { readonly type: "usage"; readonly tokenCounts: TokenCounts }
  | {
      readonly type: "done";
      readonly finishReason?: string;
      readonly tokenCounts?: TokenCounts;
      readonly responseId?: string;
    }
  | { readonly type: "error"; readonly error: RunError };

export interface ProviderStreamParser {
  pushEvent(event: SseEvent): readonly ProviderStreamEvent[];
  finish(): readonly ProviderStreamEvent[];
}

export interface CloudProviderAdapter {
  readonly protocol: ProviderProtocolId;
  buildUpstreamRequest(input: BuildProviderRequestInput): UpstreamRequestSpec;
  createStreamParser(): ProviderStreamParser;
  parseHttpError(
    status: number,
    bodyText: string,
    headers: SafeResponseHeaders,
  ): RunError;
}

export interface ParsedHttpUrl {
  readonly scheme: "http" | "https";
  readonly host: string;
  readonly hostname: string;
  readonly origin: string;
  readonly pathname: string;
  readonly hasQuery: boolean;
  readonly hasFragment: boolean;
  readonly hasUserinfo: boolean;
}

/**
 * Pure ES2022 HTTP/HTTPS URL parser (no DOM URL dependency).
 */
export function parseHttpUrl(raw: string): ParsedHttpUrl | null {
  const trimmed = raw.trim();
  const schemeMatch = /^(https?):\/\/(.*)$/i.exec(trimmed);
  if (!schemeMatch) return null;

  const scheme = schemeMatch[1]!.toLowerCase() as "http" | "https";
  const rest = schemeMatch[2]!;
  if (rest.length === 0) return null;

  const hashIdx = rest.indexOf("#");
  const hasFragment = hashIdx !== -1;
  const beforeHash = hasFragment ? rest.slice(0, hashIdx) : rest;

  const queryIdx = beforeHash.indexOf("?");
  const hasQuery = queryIdx !== -1;
  const beforeQuery = hasQuery ? beforeHash.slice(0, queryIdx) : beforeHash;

  const slashIdx = beforeQuery.indexOf("/");
  const authority = slashIdx === -1 ? beforeQuery : beforeQuery.slice(0, slashIdx);
  const pathname = slashIdx === -1 ? "" : beforeQuery.slice(slashIdx);

  if (authority.length === 0) return null;

  const hasUserinfo = authority.includes("@");
  const hostPart = hasUserinfo
    ? authority.slice(authority.lastIndexOf("@") + 1)
    : authority;
  if (hostPart.length === 0) return null;

  let hostname: string;
  if (hostPart.startsWith("[")) {
    const closeBracket = hostPart.indexOf("]");
    if (closeBracket === -1) return null;
    hostname = hostPart.slice(0, closeBracket + 1).toLowerCase();
  } else {
    const colonIdx = hostPart.indexOf(":");
    hostname = (colonIdx === -1 ? hostPart : hostPart.slice(0, colonIdx)).toLowerCase();
  }

  if (hostname.length === 0) return null;

  return {
    scheme,
    host: hostPart.toLowerCase(),
    hostname,
    origin: `${scheme}://${hostPart.toLowerCase()}`,
    pathname,
    hasQuery,
    hasFragment,
    hasUserinfo,
  };
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

export interface UrlValidationResult {
  readonly ok: boolean;
  readonly parsed?: ParsedHttpUrl;
  readonly reason?: string;
}

export function validateEndpointUrl(raw: string): UrlValidationResult {
  const parsed = parseHttpUrl(raw);
  if (!parsed) {
    return { ok: false, reason: "Endpoint URL must be a valid HTTP(S) URL." };
  }
  if (parsed.hasUserinfo) {
    return { ok: false, reason: "Endpoint URL must not contain userinfo credentials." };
  }
  if (parsed.hasQuery || parsed.hasFragment) {
    return {
      ok: false,
      reason: "Endpoint URL must not contain query parameters or fragments.",
    };
  }
  if (parsed.scheme === "http" && !isLoopbackHostname(parsed.hostname)) {
    return {
      ok: false,
      reason: "Endpoint URL must use HTTPS (HTTP is only allowed for localhost/loopback).",
    };
  }
  return { ok: true, parsed };
}

export function extractJsonErrorMessage(bodyText: string): {
  readonly message?: string;
  readonly causeCode?: string;
} {
  if (!bodyText.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed === "object" && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      const nested =
        typeof record["error"] === "object" && record["error"] !== null
          ? (record["error"] as Record<string, unknown>)
          : record;
      const msg =
        typeof nested["message"] === "string"
          ? nested["message"]
          : typeof record["message"] === "string"
            ? record["message"]
            : undefined;
      const code =
        typeof nested["code"] === "string"
          ? nested["code"]
          : typeof nested["type"] === "string"
            ? nested["type"]
            : typeof record["code"] === "string"
              ? record["code"]
              : undefined;
      return {
        ...(msg !== undefined ? { message: msg } : {}),
        ...(code !== undefined ? { causeCode: code } : {}),
      };
    }
  } catch {
    // Non-JSON error body
  }
  return {};
}
