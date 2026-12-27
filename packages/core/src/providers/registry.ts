import type { LocalRuntimePort } from "../ports/transport";
import type {
  CloudProvider,
  LocalRuntimeProvider,
  OpenAICompatibleProvider,
  Provider,
} from "../types/provider";
import type { RunError } from "../types/run";
import { ANTHROPIC_DEFAULT_BASE_URL, anthropicAdapter } from "./anthropic";
import { DEEPSEEK_DEFAULT_BASE_URL, deepseekAdapter } from "./deepseek";
import { GOOGLE_DEFAULT_BASE_URL, googleAdapter } from "./google";
import { OPENAI_DEFAULT_BASE_URL, openaiAdapter } from "./openai";
import { openaiCompatibleAdapter } from "./openai-compatible";
import { parseHttpUrl, type CloudProviderAdapter } from "./protocol";

export function getCloudProviderAdapter(
  provider: CloudProvider | OpenAICompatibleProvider,
): CloudProviderAdapter {
  if (provider.kind === "openai_compatible") {
    return openaiCompatibleAdapter;
  }
  switch (provider.vendor) {
    case "openai":
      return openaiAdapter;
    case "anthropic":
      return anthropicAdapter;
    case "google":
      return googleAdapter;
    case "deepseek":
      return deepseekAdapter;
  }
}

export function resolveProviderDefaultBaseUrl(
  provider: CloudProvider | OpenAICompatibleProvider,
): string {
  if (provider.kind === "openai_compatible") {
    return provider.baseUrl;
  }
  if (provider.baseUrl !== undefined && provider.baseUrl.length > 0) {
    return provider.baseUrl;
  }
  switch (provider.vendor) {
    case "openai":
      return OPENAI_DEFAULT_BASE_URL;
    case "anthropic":
      return ANTHROPIC_DEFAULT_BASE_URL;
    case "google":
      return GOOGLE_DEFAULT_BASE_URL;
    case "deepseek":
      return DEEPSEEK_DEFAULT_BASE_URL;
  }
}

export function resolveProviderEndpointOrigin(
  provider: Provider,
): string | undefined {
  if (provider.kind === "local_runtime") {
    return undefined;
  }
  if (provider.connection.mode === "cors_proxy") {
    const parsedProxy = parseHttpUrl(provider.connection.proxyBaseUrl);
    return parsedProxy?.origin;
  }
  const baseUrl = resolveProviderDefaultBaseUrl(provider);
  const parsed = parseHttpUrl(baseUrl);
  return parsed?.origin;
}

export function createLocalRuntimeUnavailableError(
  provider: LocalRuntimeProvider,
  phase: RunError["phase"] = "request",
): RunError {
  return {
    code: "provider_unavailable",
    phase,
    message: `Local runtime "${provider.runtime}" is not available because no LocalRuntimePort was provided.`,
    retryable: false,
    causeCode: "local_runtime_not_configured",
  };
}

export type ResolvedProviderRuntime =
  | { readonly kind: "http"; readonly adapter: CloudProviderAdapter }
  | { readonly kind: "local"; readonly runtime: LocalRuntimePort }
  | { readonly kind: "unavailable"; readonly error: RunError };

export function resolveProviderRuntime(
  provider: Provider,
  localRuntime?: LocalRuntimePort,
  phase: RunError["phase"] = "request",
): ResolvedProviderRuntime {
  if (provider.kind === "local_runtime") {
    if (!localRuntime) {
      return {
        kind: "unavailable",
        error: createLocalRuntimeUnavailableError(provider, phase),
      };
    }
    return { kind: "local", runtime: localRuntime };
  }
  return {
    kind: "http",
    adapter: getCloudProviderAdapter(provider),
  };
}
