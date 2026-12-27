import * as SecureStore from "expo-secure-store";
import type { SecretMaterial, SecretRef } from "@aiqmeter/core";
import type { AppSecretStore } from "./secrets-types";

export type { AppSecretStore, SecretStorageKind } from "./secrets-types";

const SECURE_STORE_PREFIX = "aiqmeter.sec.";
const ALLOWED_KEY_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Deterministic 32-bit FNV-1a hex suffix to avoid collisions when sanitizing SecretRef.
 */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Maps an arbitrary SecretRef to an expo-secure-store compliant key ([A-Za-z0-9._-]).
 */
export function toSecureStoreKey(ref: SecretRef): string {
  const raw = String(ref);
  if (ALLOWED_KEY_PATTERN.test(raw) && raw.length <= 180) {
    return `${SECURE_STORE_PREFIX}${raw}`;
  }
  const sanitized = raw.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 140);
  return `${SECURE_STORE_PREFIX}${sanitized}.${fnv1aHex(raw)}`;
}

export function createSecretStore(): AppSecretStore {
  const memoryCache = new Map<SecretRef, string>();

  return {
    storageKind: "secure_store",

    async resolve(ref: SecretRef): Promise<SecretMaterial | null> {
      const cached = memoryCache.get(ref);
      if (cached !== undefined) {
        return { ref, value: cached };
      }

      const key = toSecureStoreKey(ref);
      const stored = await SecureStore.getItemAsync(key);
      if (stored === null || stored.length === 0) {
        return null;
      }

      memoryCache.set(ref, stored);
      return { ref, value: stored };
    },

    async setSecret(ref: SecretRef, value: string): Promise<void> {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        await this.deleteSecret(ref);
        return;
      }
      const key = toSecureStoreKey(ref);
      await SecureStore.setItemAsync(key, trimmed);
      memoryCache.set(ref, trimmed);
    },

    async deleteSecret(ref: SecretRef): Promise<void> {
      memoryCache.delete(ref);
      const key = toSecureStoreKey(ref);
      try {
        await SecureStore.deleteItemAsync(key);
      } catch {
        // Ignore missing-item errors during deletion
      }
    },

    async hasSecret(ref: SecretRef): Promise<boolean> {
      if (memoryCache.has(ref)) {
        return true;
      }
      const key = toSecureStoreKey(ref);
      const stored = await SecureStore.getItemAsync(key);
      if (stored !== null && stored.length > 0) {
        memoryCache.set(ref, stored);
        return true;
      }
      return false;
    },

    evictMemoryCache(ref: SecretRef): void {
      memoryCache.delete(ref);
    },

    clearAllMemoryCache(): void {
      memoryCache.clear();
    },
  };
}
