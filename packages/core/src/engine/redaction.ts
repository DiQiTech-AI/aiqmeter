import { resolveProviderEndpointOrigin } from "../providers/registry";
import type {
  ExportProviderProjection,
  Provider,
  ProviderSnapshot,
  SecretMaterial,
} from "../types/provider";
import type { RunError } from "../types/run";

export const REDACTION_RULE_VERSION = "redaction-v1.0.0";
const REDACTED_PLACEHOLDER = "[REDACTED]";

export interface RedactionMetadata {
  readonly ruleVersion: string;
  readonly applied: boolean;
  readonly matchCount: number;
}

export interface RedactionResult {
  readonly text: string;
  readonly redaction: RedactionMetadata;
}

const PATTERN_RULES: readonly RegExp[] = [
  // OpenAI / DeepSeek / Anthropic secret keys (e.g. sk-..., sk-proj-..., sk-ant-...)
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  // Google API keys (AIza...)
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  // Bearer tokens in echoed headers or error messages
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/**
 * Explicit whitelist projection from Provider -> ProviderSnapshot.
 * Never uses object spread so SecretRef, headers, and unknown fields can never leak.
 */
export function toProviderSnapshot(provider: Provider): ProviderSnapshot {
  if (provider.kind === "local_runtime") {
    return {
      id: provider.id,
      kind: "local_runtime",
      displayName: provider.displayName,
      model: provider.model,
      connectionMode: "local",
      localRuntime: provider.runtime,
    };
  }

  const endpointOrigin = resolveProviderEndpointOrigin(provider);

  if (provider.kind === "cloud") {
    return {
      id: provider.id,
      kind: "cloud",
      displayName: provider.displayName,
      model: provider.model,
      connectionMode: provider.connection.mode,
      vendor: provider.vendor,
      ...(endpointOrigin !== undefined ? { endpointOrigin } : {}),
    };
  }

  return {
    id: provider.id,
    kind: "openai_compatible",
    displayName: provider.displayName,
    model: provider.model,
    connectionMode: provider.connection.mode,
    ...(endpointOrigin !== undefined ? { endpointOrigin } : {}),
  };
}

/**
 * Explicit whitelist projection from ProviderSnapshot -> ExportProviderProjection.
 * Strips local ProviderId and endpointOrigin.
 */
export function toExportProviderProjection(
  snapshot: ProviderSnapshot,
): ExportProviderProjection {
  return {
    kind: snapshot.kind,
    displayName: snapshot.displayName,
    model: snapshot.model,
    connectionMode: snapshot.connectionMode,
    ...(snapshot.vendor !== undefined ? { vendor: snapshot.vendor } : {}),
    ...(snapshot.localRuntime !== undefined
      ? { localRuntime: snapshot.localRuntime }
      : {}),
  };
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Redacts all known resolved secret materials and versioned credential patterns
 * from arbitrary text (model output, error messages, diagnostics).
 */
export function redactText(
  input: string,
  secrets: readonly (SecretMaterial | string)[] = [],
): RedactionResult {
  let result = input;
  let matchCount = 0;

  // 1. Exact secret values (longest first to avoid partial shadowing)
  const uniqueSecrets = Array.from(
    new Set(
      secrets
        .map((item) => (typeof item === "string" ? item : item.value))
        .filter((val) => val.length > 0),
    ),
  ).sort((a, b) => b.length - a.length);

  for (const secret of uniqueSecrets) {
    const regex = new RegExp(escapeRegExp(secret), "g");
    result = result.replace(regex, () => {
      matchCount += 1;
      return REDACTED_PLACEHOLDER;
    });
  }

  // 2. Versioned heuristic credential patterns
  for (const pattern of PATTERN_RULES) {
    const regex = new RegExp(pattern.source, pattern.flags);
    result = result.replace(regex, (matched) => {
      matchCount += 1;
      if (/^bearer\s+/i.test(matched)) {
        return `Bearer ${REDACTED_PLACEHOLDER}`;
      }
      return REDACTED_PLACEHOLDER;
    });
  }

  return {
    text: result,
    redaction: {
      ruleVersion: REDACTION_RULE_VERSION,
      applied: matchCount > 0,
      matchCount,
    },
  };
}

export function redactRunError(
  error: RunError,
  secrets: readonly (SecretMaterial | string)[] = [],
): RunError {
  const redactedMessage = redactText(error.message, secrets).text;
  if (redactedMessage === error.message) {
    return error;
  }
  return {
    ...error,
    message: redactedMessage,
  };
}
