import { mapHttpStatusToRunError } from "../engine/errors";
import type { SafeResponseHeaders } from "../ports/transport";
import type { JsonValue } from "../types/provider";
import type { RunError, TokenCounts } from "../types/run";
import {
  extractJsonErrorMessage,
  parseHttpUrl,
  type BuildProviderRequestInput,
  type CloudProviderAdapter,
  type ProviderStreamEvent,
  type ProviderStreamParser,
  type UpstreamRequestSpec,
} from "./protocol";
import type { SseEvent } from "./sse";

export const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com";
export const ANTHROPIC_DEFAULT_API_VERSION = "2023-06-01";
const ANTHROPIC_DEFAULT_MAX_TOKENS = 1024;

function resolveAnthropicMessagesPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  if (trimmed.endsWith("/messages")) {
    return trimmed;
  }
  if (trimmed.endsWith("/v1")) {
    return `${trimmed}/messages`;
  }
  if (trimmed.length === 0) {
    return "/v1/messages";
  }
  return `${trimmed}/v1/messages`;
}

export function buildAnthropicRequest(
  input: BuildProviderRequestInput,
): UpstreamRequestSpec {
  const { provider, apiKey, messages, generation } = input;
  const rawBaseUrl =
    provider.kind === "cloud"
      ? (provider.baseUrl ?? ANTHROPIC_DEFAULT_BASE_URL)
      : provider.baseUrl;
  const parsed = parseHttpUrl(rawBaseUrl);
  const targetOrigin = parsed ? parsed.origin : ANTHROPIC_DEFAULT_BASE_URL;
  const upstreamPath = resolveAnthropicMessagesPath(parsed ? parsed.pathname : "");
  const apiVersion =
    provider.kind === "cloud" && provider.apiVersion
      ? provider.apiVersion
      : ANTHROPIC_DEFAULT_API_VERSION;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    "x-api-key": apiKey,
    "anthropic-version": apiVersion,
    "anthropic-dangerous-direct-browser-access": "true",
  };

  if (provider.nonSecretHeaders) {
    for (const [key, value] of Object.entries(provider.nonSecretHeaders)) {
      if (value !== undefined) {
        headers[key] = value;
      }
    }
  }

  const systemParts: string[] = [];
  const chatMessages: Array<{ readonly role: "user" | "assistant"; readonly content: string }> = [];
  for (const msg of messages) {
    if (msg.role === "system") {
      systemParts.push(msg.content);
    } else {
      chatMessages.push({ role: msg.role, content: msg.content });
    }
  }

  const body: Record<string, JsonValue> = {
    model: provider.model,
    max_tokens: generation.maxOutputTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
    stream: true,
    messages: chatMessages,
  };

  if (systemParts.length > 0) {
    body["system"] = systemParts.join("\n\n");
  }
  if (generation.temperature !== undefined) {
    body["temperature"] = generation.temperature;
  }
  if (generation.topP !== undefined) {
    body["top_p"] = generation.topP;
  }
  if (generation.stop !== undefined && generation.stop.length > 0) {
    body["stop_sequences"] = [...generation.stop];
  }

  return {
    protocol: "anthropic",
    targetOrigin,
    upstreamPath,
    headers,
    body,
  };
}

export function createAnthropicStreamParser(): ProviderStreamParser {
  let responseId: string | undefined;
  let finishReason: string | undefined;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let sawThinking = false;
  let completed = false;
  let errored = false;

  function buildTokenCounts(): TokenCounts | undefined {
    if (inputTokens === undefined && outputTokens === undefined) return undefined;
    return {
      ...(inputTokens !== undefined ? { input: inputTokens } : {}),
      ...(outputTokens !== undefined ? { output: outputTokens } : {}),
      source: "provider_usage",
      scope: sawThinking ? "includes_reasoning" : "visible_output",
      aggregateEligibility: sawThinking
        ? "excluded_includes_reasoning"
        : "eligible_visible_output",
    };
  }

  return {
    pushEvent(event: SseEvent): readonly ProviderStreamEvent[] {
      if (completed || errored) return [];
      const trimmed = event.data.trim();
      if (trimmed.length === 0) return [];

      let payload: unknown;
      try {
        payload = JSON.parse(trimmed);
      } catch {
        errored = true;
        return [
          {
            type: "error",
            error: {
              code: "stream_protocol_error",
              phase: "stream",
              message: "Malformed JSON chunk in Anthropic SSE stream.",
              retryable: true,
            },
          },
        ];
      }

      if (typeof payload !== "object" || payload === null) {
        errored = true;
        return [
          {
            type: "error",
            error: {
              code: "stream_protocol_error",
              phase: "stream",
              message: "Unexpected non-object payload in Anthropic SSE stream.",
              retryable: true,
            },
          },
        ];
      }

      const record = payload as Record<string, unknown>;
      const eventType =
        event.event !== "message"
          ? event.event
          : typeof record["type"] === "string"
            ? record["type"]
            : "";

      if (eventType === "error" || record["type"] === "error") {
        errored = true;
        const errObj =
          typeof record["error"] === "object" && record["error"] !== null
            ? (record["error"] as Record<string, unknown>)
            : record;
        const errType =
          typeof errObj["type"] === "string" ? errObj["type"] : undefined;
        const message =
          typeof errObj["message"] === "string"
            ? errObj["message"]
            : "Anthropic stream returned an error event.";
        const isRateLimit = errType === "rate_limit_error";
        const isOverloaded = errType === "overloaded_error";
        const isAuth = errType === "authentication_error";
        return [
          {
            type: "error",
            error: {
              code: isAuth
                ? "authentication_failed"
                : isRateLimit
                  ? "rate_limited"
                  : isOverloaded
                    ? "provider_unavailable"
                    : "invalid_provider_response",
              phase: "stream",
              message,
              retryable: isRateLimit || isOverloaded,
              ...(errType !== undefined ? { causeCode: errType } : {}),
            },
          },
        ];
      }

      if (eventType === "message_start") {
        const msg =
          typeof record["message"] === "object" && record["message"] !== null
            ? (record["message"] as Record<string, unknown>)
            : undefined;
        if (msg) {
          if (typeof msg["id"] === "string" && msg["id"].length > 0) {
            responseId = msg["id"];
          }
          const usage =
            typeof msg["usage"] === "object" && msg["usage"] !== null
              ? (msg["usage"] as Record<string, unknown>)
              : undefined;
          if (typeof usage?.["input_tokens"] === "number") {
            inputTokens = usage["input_tokens"];
          }
        }
        return [];
      }

      if (eventType === "content_block_delta") {
        const delta =
          typeof record["delta"] === "object" && record["delta"] !== null
            ? (record["delta"] as Record<string, unknown>)
            : undefined;
        if (!delta) return [];

        if (delta["type"] === "thinking_delta") {
          sawThinking = true;
          return [];
        }

        if (
          delta["type"] === "text_delta" &&
          typeof delta["text"] === "string" &&
          delta["text"].length > 0
        ) {
          return [{ type: "visible_delta", text: delta["text"] }];
        }
        return [];
      }

      if (eventType === "message_delta") {
        const delta =
          typeof record["delta"] === "object" && record["delta"] !== null
            ? (record["delta"] as Record<string, unknown>)
            : undefined;
        if (
          typeof delta?.["stop_reason"] === "string" &&
          delta["stop_reason"].length > 0
        ) {
          finishReason = delta["stop_reason"];
        }
        const usage =
          typeof record["usage"] === "object" && record["usage"] !== null
            ? (record["usage"] as Record<string, unknown>)
            : undefined;
        if (typeof usage?.["output_tokens"] === "number") {
          outputTokens = usage["output_tokens"];
        }
        const counts = buildTokenCounts();
        return counts !== undefined ? [{ type: "usage", tokenCounts: counts }] : [];
      }

      if (eventType === "message_stop") {
        completed = true;
        const counts = buildTokenCounts();
        return [
          {
            type: "done",
            ...(finishReason !== undefined ? { finishReason } : {}),
            ...(counts !== undefined ? { tokenCounts: counts } : {}),
            ...(responseId !== undefined ? { responseId } : {}),
          },
        ];
      }

      return [];
    },

    finish(): readonly ProviderStreamEvent[] {
      if (completed || errored) return [];
      errored = true;
      return [
        {
          type: "error",
          error: {
            code: "stream_protocol_error",
            phase: "stream",
            message:
              "Anthropic stream terminated at EOF without required message_stop event.",
            retryable: true,
          },
        },
      ];
    },
  };
}

export function parseAnthropicHttpError(
  status: number,
  bodyText: string,
  headers: SafeResponseHeaders,
): RunError {
  const { message, causeCode } = extractJsonErrorMessage(bodyText);
  return mapHttpStatusToRunError(status, {
    phase: "request",
    headers,
    ...(message !== undefined ? { message } : {}),
    ...(causeCode !== undefined ? { causeCode } : {}),
  });
}

export const anthropicAdapter: CloudProviderAdapter = {
  protocol: "anthropic",
  buildUpstreamRequest: buildAnthropicRequest,
  createStreamParser: createAnthropicStreamParser,
  parseHttpError: parseAnthropicHttpError,
};
