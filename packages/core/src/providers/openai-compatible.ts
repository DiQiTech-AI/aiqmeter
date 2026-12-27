import {
  buildOpenAIChatRequest,
  createOpenAIStyleStreamParser,
  parseOpenAIHttpError,
} from "./openai";
import type { CloudProviderAdapter } from "./protocol";

/**
 * Generic OpenAI-Compatible provider adapter supporting custom baseUrl
 * and optional organization header.
 */
export const openaiCompatibleAdapter: CloudProviderAdapter = {
  protocol: "openai_compatible",
  buildUpstreamRequest(input) {
    const organization =
      input.provider.kind === "openai_compatible"
        ? input.provider.organization
        : undefined;
    const defaultBaseUrl =
      input.provider.kind === "openai_compatible"
        ? input.provider.baseUrl
        : "https://api.openai.com";
    return buildOpenAIChatRequest(input, {
      protocol: "openai_compatible",
      defaultBaseUrl,
      ...(organization !== undefined ? { organization } : {}),
    });
  },
  createStreamParser: createOpenAIStyleStreamParser,
  parseHttpError: parseOpenAIHttpError,
};
