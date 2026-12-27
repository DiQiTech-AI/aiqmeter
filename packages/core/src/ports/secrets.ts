import type { SecretMaterial, SecretRef } from "../types/provider";

export interface SecretStorePort {
  resolve(ref: SecretRef): Promise<SecretMaterial | null>;
}
