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

export const GOOGLE_DEFAULT_BASE_URL =
  "https://generativelanguage.googleapis.com";

function resolveGeminiStreamPath(
  pathname: string,
  model: string,
  apiVersion: string,
): string {
  const trimmed = pathname.replace(/\/+$/, "");
  const encodedModel = encodeURIComponent(model);
  if (trimmed.length === 0) {
    return `/${apiVersion}/models/${encodedModel}:streamGenerateContent?alt=sse`;
  }
  return `${trimmed}/models/${encodedModel}:streamGenerateContent?alt=sse`;
}

export function buildGoogleGeminiRequest(
  input: BuildProviderRequestInput,
): UpstreamRequestSpec {
  const { provider, apiKey, messages, generation } = input;
  const rawBaseUrl =
    provider.kind === "cloud"
      ? (provider.baseUrl ?? GOOGLE_DEFAULT_BASE_URL)
      : provider.baseUrl;
  const apiVersion =
    provider.kind === "cloud" && provider.apiVersion
      ? provider.apiVersion
      : "v1beta";
  const parsed = parseHttpUrl(rawBaseUrl);
  const targetOrigin = parsed ? parsed.origin : GOOGLE_DEFAULT_BASE_URL;
  const upstreamPath = resolveGeminiStreamPath(
    parsed ? parsed.pathname : "",
    provider.model,
    apiVersion,
  );

  // API key is always sent in header (x-goog-api-key), never in URL query string
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    "x-goog-api-key": apiKey,
  };

  if (provider.nonSecretHeaders) {
    for (const [key, value] of Object.entries(provider.nonSecretHeaders)) {
      if (value !== undefined) {
        headers[key] = value;
      }
    }
  }

  const systemParts: Array<{ readonly text: string }> = [];
  const contents: Array<{
    readonly role: "user" | "model";
    readonly parts: readonly { readonly text: string }[];
  }> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      systemParts.push({ text: msg.content });
    } else {
      contents.push({
        role: msg.role === "assistant" ? "model" : "user",
        parts: [{ text: msg.content }],
      });
    }
  }

  const generationConfig: Record<string, JsonValue> = {};
  if (generation.temperature !== undefined) {
    generationConfig["temperature"] = generation.temperature;
  }
  if (generation.maxOutputTokens !== undefined) {
    generationConfig["maxOutputTokens"] = generation.maxOutputTokens;
  }
  if (generation.topP !== undefined) {
    generationConfig["topP"] = generation.topP;
  }
  if (generation.seed !== undefined) {
    generationConfig["seed"] = generation.seed;
  }
  if (generation.stop !== undefined && generation.stop.length > 0) {
    generationConfig["stopSequences"] = [...generation.stop];
  }
  if (generation.responseFormat === "json_object") {
    generationConfig["responseMimeType"] = "application/json";
  }

  const body: Record<string, JsonValue> = {
    contents,
  };

  if (systemParts.length > 0) {
    body["systemInstruction"] = { parts: systemParts };
  }
  if (Object.keys(generationConfig).length > 0) {
    body["generationConfig"] = generationConfig;
  }

  return {
    protocol: "google",
    targetOrigin,
    upstreamPath,
    headers,
    body,
  };
}

export function createGoogleGeminiStreamParser(): ProviderStreamParser {
  let finishReason: string | undefined;
  let responseId: string | undefined;
  let tokenCounts: TokenCounts | undefined;
  let sawThought = false;
  let errored = false;

  return {
    pushEvent(event: SseEvent): readonly ProviderStreamEvent[] {
      if (errored) return [];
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
              message: "Malformed JSON chunk in Google Gemini SSE stream.",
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
              message: "Unexpected non-object payload in Google Gemini SSE stream.",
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
            : "Google Gemini stream returned an error payload.";
        const statusCode =
          typeof errObj["code"] === "number" ? errObj["code"] : undefined;
        const statusText =
          typeof errObj["status"] === "string" ? errObj["status"] : undefined;
        const mapped =
          statusCode !== undefined
            ? mapHttpStatusToRunError(statusCode, {
                phase: "stream",
                message,
                ...(statusText !== undefined ? { causeCode: statusText } : {}),
              })
            : {
                code: "invalid_provider_response" as const,
                phase: "stream" as const,
                message,
                retryable: false,
                ...(statusText !== undefined ? { causeCode: statusText } : {}),
              };
        return [{ type: "error", error: mapped }];
      }

      if (
        typeof record["responseId"] === "string" &&
        record["responseId"].length > 0
      ) {
        responseId = record["responseId"];
      }

      const candidates = record["candidates"];
      const promptFeedback =
        typeof record["promptFeedback"] === "object" &&
        record["promptFeedback"] !== null
          ? (record["promptFeedback"] as Record<string, unknown>)
          : undefined;

      if (
        promptFeedback &&
        typeof promptFeedback["blockReason"] === "string" &&
        (!Array.isArray(candidates) || candidates.length === 0)
      ) {
        errored = true;
        return [
          {
            type: "error",
            error: {
              code: "invalid_provider_response",
              phase: "stream",
              message: `Google Gemini blocked prompt: ${promptFeedback["blockReason"]}.`,
              retryable: false,
              causeCode: promptFeedback["blockReason"],
            },
          },
        ];
      }

      const emitted: ProviderStreamEvent[] = [];

      if (Array.isArray(candidates)) {
        for (const item of candidates) {
          if (typeof item !== "object" || item === null) continue;
          const candidate = item as Record<string, unknown>;
          const content =
            typeof candidate["content"] === "object" &&
            candidate["content"] !== null
              ? (candidate["content"] as Record<string, unknown>)
              : undefined;
          const parts = content?.["parts"];
          if (Array.isArray(parts)) {
            for (const partItem of parts) {
              if (typeof partItem !== "object" || partItem === null) continue;
              const part = partItem as Record<string, unknown>;
              if (part["thought"] === true) {
                sawThought = true;
                continue;
              }
              if (
                typeof part["text"] === "string" &&
                part["text"].length > 0
              ) {
                emitted.push({
                  type: "visible_delta",
                  text: part["text"],
                });
              }
            }
          }
          if (
            typeof candidate["finishReason"] === "string" &&
            candidate["finishReason"].length > 0
          ) {
            finishReason = candidate["finishReason"];
          }
        }
      }

      const usage = record["usageMetadata"];
      if (typeof usage === "object" && usage !== null) {
        const usageObj = usage as Record<string, unknown>;
        const input =
          typeof usageObj["promptTokenCount"] === "number"
            ? usageObj["promptTokenCount"]
            : undefined;
        const output =
          typeof usageObj["candidatesTokenCount"] === "number"
            ? usageObj["candidatesTokenCount"]
            : undefined;
        const thoughtsTokens =
          typeof usageObj["thoughtsTokenCount"] === "number"
            ? usageObj["thoughtsTokenCount"]
            : 0;

        if (input !== undefined || output !== undefined) {
          const includesReasoning = sawThought || thoughtsTokens > 0;
          tokenCounts = {
            ...(input !== undefined ? { input } : {}),
            ...(output !== undefined ? { output } : {}),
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
      if (errored) return [];
      if (finishReason !== undefined) {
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
              "Google Gemini stream terminated at EOF without any candidate finishReason.",
            retryable: true,
          },
        },
      ];
    },
  };
}

export function parseGoogleHttpError(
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

export const googleAdapter: CloudProviderAdapter = {
  protocol: "google",
  buildUpstreamRequest: buildGoogleGeminiRequest,
  createStreamParser: createGoogleGeminiStreamParser,
  parseHttpError: parseGoogleHttpError,
};
