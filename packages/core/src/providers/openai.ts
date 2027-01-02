import { mapHttpStatusToRunError } from "../engine/errors";
import type { SafeResponseHeaders } from "../ports/transport";
import type { JsonValue } from "../types/provider";
import type { RunError, TokenCounts } from "../types/run";
import {
  extractJsonErrorMessage,
  parseHttpUrl,
  type BuildProviderRequestInput,
  type CloudProviderAdapter,
  type ProviderProtocolId,
  type ProviderStreamEvent,
  type ProviderStreamParser,
  type UpstreamRequestSpec,
} from "./protocol";
import type { SseEvent } from "./sse";

export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com";

export function resolveOpenAIChatPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) {
    return trimmed;
  }
  if (/\/v\d+$/.test(trimmed)) {
    return `${trimmed}/chat/completions`;
  }
  if (trimmed.length === 0) {
    return "/v1/chat/completions";
  }
  return `${trimmed}/v1/chat/completions`;
}

export function buildOpenAIChatRequest(
  input: BuildProviderRequestInput,
  options: {
    readonly protocol: ProviderProtocolId;
    readonly defaultBaseUrl: string;
    readonly organization?: string;
  },
): UpstreamRequestSpec {
  const { provider, apiKey, messages, generation } = input;
  const rawBaseUrl =
    provider.kind === "openai_compatible"
      ? provider.baseUrl
      : (provider.baseUrl ?? options.defaultBaseUrl);
  const parsed = parseHttpUrl(rawBaseUrl);
  const targetOrigin = parsed ? parsed.origin : options.defaultBaseUrl;
  const upstreamPath = resolveOpenAIChatPath(parsed ? parsed.pathname : "");

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    Authorization: `Bearer ${apiKey}`,
  };

  if (options.organization) {
    headers["OpenAI-Organization"] = options.organization;
  }

  if (provider.nonSecretHeaders) {
    for (const [key, value] of Object.entries(provider.nonSecretHeaders)) {
      if (value !== undefined) {
        headers[key] = value;
      }
    }
  }

  const body: Record<string, JsonValue> = {
    model: provider.model,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    stream: true,
    stream_options: { include_usage: true },
  };

  if (generation.temperature !== undefined) {
    body["temperature"] = generation.temperature;
  }
  if (generation.maxOutputTokens !== undefined) {
    body["max_tokens"] = generation.maxOutputTokens;
  }
  if (generation.topP !== undefined) {
    body["top_p"] = generation.topP;
  }
  if (generation.seed !== undefined) {
    body["seed"] = generation.seed;
  }
  if (generation.stop !== undefined && generation.stop.length > 0) {
    body["stop"] = [...generation.stop];
  }
  if (generation.responseFormat === "json_object") {
    body["response_format"] = { type: "json_object" };
  }

  return {
    protocol: options.protocol,
    targetOrigin,
    upstreamPath,
    headers,
    body,
  };
}

export function createOpenAIStyleStreamParser(): ProviderStreamParser {
  let finishReason: string | undefined;
  let responseId: string | undefined;
  let tokenCounts: TokenCounts | undefined;
  let sawReasoningContent = false;
  let completed = false;
  let errored = false;

  return {
    pushEvent(event: SseEvent): readonly ProviderStreamEvent[] {
      if (completed || errored) return [];
      const trimmed = event.data.trim();
      if (trimmed.length === 0) return [];

      if (trimmed === "[DONE]") {
        if (finishReason !== undefined) {
          completed = true;
          return [
            {
              type: "done",
              finishReason,
              ...(tokenCounts !== undefined ? { tokenCounts } : {}),
              ...(responseId !== undefined ? { responseId } : {}),
            },
          ];
        }
        errored = true;
        return [
          {
            type: "error",
            error: {
              code: "stream_protocol_error",
              phase: "stream",
              message:
                "Received [DONE] sentinel before any terminal finish_reason.",
              retryable: true,
            },
          },
        ];
      }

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
              message: "Malformed JSON chunk in OpenAI-compatible SSE stream.",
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
              message: "Unexpected non-object JSON payload in SSE stream.",
              retryable: true,
            },
          },
        ];
      }

      const record = payload as Record<string, unknown>;

      if (record["error"] !== undefined && record["error"] !== null) {
        errored = true;
        const errObj =
          typeof record["error"] === "object"
            ? (record["error"] as Record<string, unknown>)
            : {};
        const message =
          typeof errObj["message"] === "string"
            ? errObj["message"]
            : "Provider emitted error frame in stream.";
        const causeCode =
          typeof errObj["code"] === "string"
            ? errObj["code"]
            : typeof errObj["type"] === "string"
              ? errObj["type"]
              : undefined;
        return [
          {
            type: "error",
            error: {
              code:
                causeCode === "rate_limit_exceeded"
                  ? "rate_limited"
                  : "invalid_provider_response",
              phase: "stream",
              message,
              retryable: causeCode === "rate_limit_exceeded",
              ...(causeCode !== undefined ? { causeCode } : {}),
            },
          },
        ];
      }

      if (typeof record["id"] === "string" && record["id"].length > 0) {
        responseId = record["id"];
      }

      const emitted: ProviderStreamEvent[] = [];

      const choices = record["choices"];
      if (Array.isArray(choices)) {
        for (const item of choices) {
          if (typeof item !== "object" || item === null) continue;
          const choice = item as Record<string, unknown>;
          const delta =
            typeof choice["delta"] === "object" && choice["delta"] !== null
              ? (choice["delta"] as Record<string, unknown>)
              : undefined;

          if (delta) {
            // Explicitly ignore reasoning_content so it never triggers TTFT
            if (
              typeof delta["reasoning_content"] === "string" &&
              delta["reasoning_content"].length > 0
            ) {
              sawReasoningContent = true;
            }
            if (
              typeof delta["content"] === "string" &&
              delta["content"].length > 0
            ) {
              emitted.push({
                type: "visible_delta",
                text: delta["content"],
              });
            }
          }

          if (
            typeof choice["finish_reason"] === "string" &&
            choice["finish_reason"].length > 0
          ) {
            finishReason = choice["finish_reason"];
          }
        }
      }

      const usage = record["usage"];
      if (typeof usage === "object" && usage !== null) {
        const usageObj = usage as Record<string, unknown>;
        const input =
          typeof usageObj["prompt_tokens"] === "number"
            ? usageObj["prompt_tokens"]
            : undefined;
        const output =
          typeof usageObj["completion_tokens"] === "number"
            ? usageObj["completion_tokens"]
            : undefined;
        const details =
          typeof usageObj["completion_tokens_details"] === "object" &&
          usageObj["completion_tokens_details"] !== null
            ? (usageObj["completion_tokens_details"] as Record<string, unknown>)
            : undefined;
        const reasoningTokens =
          typeof details?.["reasoning_tokens"] === "number"
            ? details["reasoning_tokens"]
            : 0;

        if (input !== undefined || output !== undefined) {
          const includesReasoning = sawReasoningContent || reasoningTokens > 0;
          tokenCounts = {
            ...(input !== undefined ? { input } : {}),
            ...(output !== undefined ? { output } : {}),
            ...(reasoningTokens > 0 ? { reasoning: reasoningTokens } : {}),
            source: "provider_usage",
            scope: includesReasoning ? "includes_reasoning" : "visible_output",
            aggregateEligibility: includesReasoning
              ? "excluded_includes_reasoning"
              : "eligible_visible_output",
          };
          emitted.push({ type: "usage", tokenCounts });
        }
      }

      return emitted;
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
              "Stream terminated at EOF without required finish_reason and [DONE] sentinel.",
            retryable: true,
          },
        },
      ];
    },
  };
}

export function parseOpenAIHttpError(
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

export const openaiAdapter: CloudProviderAdapter = {
  protocol: "openai",
  buildUpstreamRequest(input) {
    return buildOpenAIChatRequest(input, {
      protocol: "openai",
      defaultBaseUrl: OPENAI_DEFAULT_BASE_URL,
    });
  },
  createStreamParser: createOpenAIStyleStreamParser,
  parseHttpError: parseOpenAIHttpError,
};
