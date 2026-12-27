export type Brand<T, Name extends string> = T & { readonly __brand: Name };

export type ProviderId = Brand<string, "ProviderId">;
export type SecretRef = Brand<string, "SecretRef">;
export type DatasetId = Brand<string, "DatasetId">;
export type CaseId = Brand<string, "CaseId">;
export type RunId = Brand<string, "RunId">;
export type AttemptId = Brand<string, "AttemptId">;
export type IsoDateTime = Brand<string, "IsoDateTime">;
export type Sha256 = Brand<string, "Sha256">;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | { readonly [key: string]: JsonValue }
  | readonly JsonValue[];

export interface SecretReference {
  readonly ref: SecretRef;
  readonly purpose: "provider_api_key" | "judge_api_key" | "proxy_token";
  readonly storage: "secure_store" | "web_memory" | "external";
  readonly label?: string;
}

/** 只能由 SecretStore 返回。禁止序列化、日志记录或放入 RunResult。 */
export interface SecretMaterial {
  readonly ref: SecretRef;
  readonly value: string;
}

export type CloudVendor = "openai" | "anthropic" | "google" | "deepseek";

export interface CorsProxyConfig {
  readonly mode: "cors_proxy";
  readonly proxyBaseUrl: string;
  readonly routeId: string;
  readonly targetOrigin: string;
  readonly proxyTokenRef?: SecretRef;
  readonly trustAcknowledgedAt: IsoDateTime;
}

export interface DirectConnection {
  readonly mode: "direct";
}

export type ConnectionRoute = DirectConnection | CorsProxyConfig;

export interface ProviderBase {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly model: string;
  readonly secretRef: SecretRef;
  readonly connection: ConnectionRoute;
  readonly requestTimeoutMs: number;
  readonly nonSecretHeaders?: Readonly<
    Partial<Record<"OpenAI-Organization" | "OpenAI-Project" | "X-Client-Name", string>>
  >;
}

export interface CloudProvider extends ProviderBase {
  readonly kind: "cloud";
  readonly vendor: CloudVendor;
  readonly baseUrl?: string;
  readonly apiVersion?: string;
}

export interface OpenAICompatibleProvider extends ProviderBase {
  readonly kind: "openai_compatible";
  readonly baseUrl: string;
  readonly organization?: string;
}

export interface LocalRuntimeProvider {
  readonly kind: "local_runtime";
  readonly id: ProviderId;
  readonly displayName: string;
  readonly model: string;
  readonly runtime: "llama.rn" | "executorch" | "custom";
  readonly modelLocator: string;
  readonly runtimeOptions?: Readonly<Record<string, JsonValue>>;
  readonly requestTimeoutMs: number;
}

export type Provider =
  | CloudProvider
  | OpenAICompatibleProvider
  | LocalRuntimeProvider;

/** 本地运行与历史快照，导出必须另行逐字段生成 ExportProviderProjection，禁止加入 SecretRef 或 headers。 */
export interface ProviderSnapshot {
  readonly id: ProviderId;
  readonly kind: Provider["kind"];
  readonly displayName: string;
  readonly model: string;
  readonly connectionMode: ConnectionRoute["mode"] | "local";
  readonly vendor?: CloudVendor;
  readonly endpointOrigin?: string;
  readonly localRuntime?: LocalRuntimeProvider["runtime"];
}

/** 导出专用投影，不含本地 ProviderId、端点或 secret 引用。 */
export interface ExportProviderProjection {
  readonly kind: ProviderSnapshot["kind"];
  readonly displayName: string;
  readonly model: string;
  readonly connectionMode: ProviderSnapshot["connectionMode"];
  readonly vendor?: CloudVendor;
  readonly localRuntime?: LocalRuntimeProvider["runtime"];
}
