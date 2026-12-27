import type {
  SecretMaterial,
  SecretRef,
  SecretStorePort,
} from "@aiqmeter/core";

export type SecretStorageKind = "secure_store" | "web_memory";

export interface AppSecretStore extends SecretStorePort {
  readonly storageKind: SecretStorageKind;
  resolve(ref: SecretRef): Promise<SecretMaterial | null>;
  setSecret(ref: SecretRef, value: string): Promise<void>;
  deleteSecret(ref: SecretRef): Promise<void>;
  hasSecret(ref: SecretRef): Promise<boolean>;
  /**
   * Clears the in-memory cached copy for a given SecretRef (e.g. after HTTP 401 on native).
   */
  evictMemoryCache(ref: SecretRef): void;
  clearAllMemoryCache(): void;
}
