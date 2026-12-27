import {
  buildOpenAIChatRequest,
  createOpenAIStyleStreamParser,
  parseOpenAIHttpError,
} from "./openai";
import type { CloudProviderAdapter } from "./protocol";

export const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com";

/**
 * DeepSeek Chat Completions adapter.
 * Reuses OpenAI SSE protocol core and explicitly excludes `reasoning_content`
 * deltas from TTFT and visible text output (ADR-004).
 */
export const deepseekAdapter: CloudProviderAdapter = {
  protocol: "deepseek",
  buildUpstreamRequest(input) {
    return buildOpenAIChatRequest(input, {
      protocol: "deepseek",
      defaultBaseUrl: DEEPSEEK_DEFAULT_BASE_URL,
    });
  },
  createStreamParser: createOpenAIStyleStreamParser,
  parseHttpError: parseOpenAIHttpError,
};
