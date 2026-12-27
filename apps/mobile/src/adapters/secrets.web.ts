import type { SecretMaterial, SecretRef } from "@aiqmeter/core";
import type { AppSecretStore } from "./secrets-types";

export type { AppSecretStore, SecretStorageKind } from "./secrets-types";

/**
 * Web SecretStore strictly keeps API keys and Proxy tokens in current-page memory (Map).
 * Per ADR-003, secrets are NEVER persisted to localStorage, sessionStorage, IndexedDB, or URLs.
 */
export function createSecretStore(): AppSecretStore {
  const memoryStore = new Map<SecretRef, string>();

  return {
    storageKind: "web_memory",

    async resolve(ref: SecretRef): Promise<SecretMaterial | null> {
      const value = memoryStore.get(ref);
      if (value === undefined || value.length === 0) {
        return null;
      }
      return { ref, value };
    },

    async setSecret(ref: SecretRef, value: string): Promise<void> {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        memoryStore.delete(ref);
        return;
      }
      memoryStore.set(ref, trimmed);
    },

    async deleteSecret(ref: SecretRef): Promise<void> {
      memoryStore.delete(ref);
    },

    async hasSecret(ref: SecretRef): Promise<boolean> {
      const value = memoryStore.get(ref);
      return value !== undefined && value.length > 0;
    },

    evictMemoryCache(_ref: SecretRef): void {
      // On Web, memory is the sole store; evicting cache here would silently wipe user-entered keys
      // without backing storage. Explicit deletion uses deleteSecret().
    },

    clearAllMemoryCache(): void {
      memoryStore.clear();
    },
  };
}
