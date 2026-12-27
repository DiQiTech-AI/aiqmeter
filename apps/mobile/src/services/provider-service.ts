import {
  parseHttpUrl,
  resolveProviderDefaultBaseUrl,
  runConnectivityCheck,
  validateEndpointUrl,
  type CancellationToken,
  type CloudProvider,
  type CloudVendor,
  type ConnectionRoute,
  type ConnectivityCheckResult,
  type IsoDateTime,
  type OpenAICompatibleProvider,
  type Provider,
  type ProviderId,
  type RunErrorCode,
  type SecretRef,
  type TokenCountSource,
} from "@aiqmeter/core";
import type { SecretStorageKind } from "@/adapters";
import type { CoreRuntime } from "./core-runtime";

export type ConfigurableProviderKind = CloudVendor | "openai_compatible";

export interface ProviderPresetMeta {
  readonly id: ConfigurableProviderKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly defaultBaseUrl: string;
  readonly defaultModels: readonly string[];
  readonly requiresCustomBaseUrl: boolean;
  readonly supportsOrganization: boolean;
}

export const PROVIDER_PRESETS: Readonly<
  Record<ConfigurableProviderKind, ProviderPresetMeta>
> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    shortLabel: "OpenAI",
    defaultBaseUrl: "https://api.openai.com",
    defaultModels: ["gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o4-mini"],
    requiresCustomBaseUrl: false,
    supportsOrganization: true,
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    shortLabel: "Claude",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModels: [
      "claude-sonnet-4-5",
      "claude-3-7-sonnet-latest",
      "claude-3-5-haiku-latest",
    ],
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  google: {
    id: "google",
    label: "Google Gemini",
    shortLabel: "Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    defaultModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    shortLabel: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com",
    defaultModels: ["deepseek-chat", "deepseek-reasoner"],
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  openai_compatible: {
    id: "openai_compatible",
    label: "OpenAI-Compatible 自定义",
    shortLabel: "Compatible",
    defaultBaseUrl: "https://api.example.com",
    defaultModels: ["gpt-4o-mini", "qwen-plus", "llama-3.3-70b-instruct"],
    requiresCustomBaseUrl: true,
    supportsOrganization: true,
  },
};

export const PROVIDER_PRESET_LIST: readonly ProviderPresetMeta[] = [
  PROVIDER_PRESETS.openai,
  PROVIDER_PRESETS.anthropic,
  PROVIDER_PRESETS.google,
  PROVIDER_PRESETS.deepseek,
  PROVIDER_PRESETS.openai_compatible,
];

function randomHexSegment(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  if (
    typeof globalThis !== "undefined" &&
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length);
}

export function generateProviderId(kind: ConfigurableProviderKind): ProviderId {
  const ts = Date.now().toString(36);
  const rand = randomHexSegment(8);
  return `prov_${kind}_${ts}_${rand}` as ProviderId;
}

export function generateSecretRef(
  purpose: "api_key" | "proxy_token",
  providerId: ProviderId,
): SecretRef {
  const safeId = String(providerId).replace(/[^A-Za-z0-9._-]/g, "_");
  const rand = randomHexSegment(6);
  return `sec_${purpose}_${safeId}_${rand}` as SecretRef;
}

export interface SaveProviderInput {
  readonly existingId?: ProviderId;
  readonly presetKind: ConfigurableProviderKind;
  readonly displayName: string;
  readonly model: string;
  readonly baseUrl?: string;
  readonly organization?: string;
  readonly requestTimeoutMs: number;
  readonly apiKey?: string;
  readonly connectionMode: "direct" | "cors_proxy";
  readonly proxyBaseUrl?: string;
  readonly proxyRouteId?: string;
  readonly proxyTargetOrigin?: string;
  readonly proxyToken?: string;
  readonly clearProxyToken?: boolean;
  readonly proxyTrustAcknowledgedAt?: IsoDateTime;
}

export interface ProviderSecretStatus {
  readonly hasApiKey: boolean;
  readonly hasProxyToken: boolean;
  readonly storageKind: SecretStorageKind;
}

export interface SaveProviderResult {
  readonly provider: CloudProvider | OpenAICompatibleProvider;
  readonly secretStatus: ProviderSecretStatus;
}

function deriveTargetOrigin(
  presetKind: ConfigurableProviderKind,
  customBaseUrl: string | undefined,
  explicitTargetOrigin: string | undefined,
): string {
  const candidate =
    explicitTargetOrigin && explicitTargetOrigin.trim().length > 0
      ? explicitTargetOrigin.trim()
      : customBaseUrl && customBaseUrl.trim().length > 0
        ? customBaseUrl.trim()
        : PROVIDER_PRESETS[presetKind].defaultBaseUrl;
  const parsed = parseHttpUrl(candidate);
  return parsed ? parsed.origin : candidate;
}

export async function listProviders(
  runtime: CoreRuntime,
): Promise<readonly Provider[]> {
  return runtime.prefs.getProviders();
}

export async function getProviderById(
  runtime: CoreRuntime,
  providerId: ProviderId,
): Promise<Provider | null> {
  const all = await runtime.prefs.getProviders();
  return all.find((p) => p.id === providerId) ?? null;
}

export async function getProviderSecretStatus(
  runtime: CoreRuntime,
  provider: Provider,
): Promise<ProviderSecretStatus> {
  if (provider.kind === "local_runtime") {
    return {
      hasApiKey: true,
      hasProxyToken: false,
      storageKind: runtime.secrets.storageKind,
    };
  }
  const hasApiKey = await runtime.secrets.hasSecret(provider.secretRef);
  const hasProxyToken =
    provider.connection.mode === "cors_proxy" &&
    provider.connection.proxyTokenRef !== undefined
      ? await runtime.secrets.hasSecret(provider.connection.proxyTokenRef)
      : false;

  return {
    hasApiKey,
    hasProxyToken,
    storageKind: runtime.secrets.storageKind,
  };
}

export async function saveProvider(
  runtime: CoreRuntime,
  input: SaveProviderInput,
): Promise<SaveProviderResult> {
  const trimmedName = input.displayName.trim();
  const trimmedModel = input.model.trim();
  const trimmedBaseUrl = input.baseUrl?.trim() ?? "";
  const trimmedOrg = input.organization?.trim() ?? "";
  const trimmedApiKey = input.apiKey?.trim() ?? "";
  const trimmedProxyToken = input.proxyToken?.trim() ?? "";

  if (trimmedName.length === 0) {
    throw new Error("请填写模型配置名称。");
  }
  if (trimmedModel.length === 0) {
    throw new Error("请填写 Model Name。");
  }
  if (
    input.presetKind === "openai_compatible" &&
    trimmedBaseUrl.length === 0
  ) {
    throw new Error("OpenAI-Compatible 接口必须填写 Base URL。");
  }
  if (trimmedBaseUrl.length > 0) {
    const check = validateEndpointUrl(trimmedBaseUrl);
    if (!check.ok) {
      throw new Error(check.reason ?? "Base URL 格式不合法（须为 HTTPS 或本地回环地址）。");
    }
  }

  const existingProviders = await runtime.prefs.getProviders();
  const existing = input.existingId
    ? existingProviders.find((p) => p.id === input.existingId)
    : undefined;
  const existingHttp =
    existing && existing.kind !== "local_runtime" ? existing : undefined;

  const providerId =
    existingHttp?.id ?? generateProviderId(input.presetKind);
  const secretRef =
    existingHttp?.secretRef ?? generateSecretRef("api_key", providerId);

  const existingHasKey = existingHttp
    ? await runtime.secrets.hasSecret(secretRef)
    : false;
  if (trimmedApiKey.length === 0 && !existingHasKey) {
    throw new Error("请填写 API Key。");
  }

  let connection: ConnectionRoute;
  let oldProxyTokenRefToDelete: SecretRef | undefined;
  let nextProxyTokenRef: SecretRef | undefined;

  if (input.connectionMode === "cors_proxy") {
    const proxyBaseUrl = input.proxyBaseUrl?.trim() ?? "";
    const routeId = input.proxyRouteId?.trim() ?? "";
    const targetOrigin = deriveTargetOrigin(
      input.presetKind,
      trimmedBaseUrl,
      input.proxyTargetOrigin,
    );

    const proxyUrlCheck = validateEndpointUrl(proxyBaseUrl);
    if (!proxyUrlCheck.ok) {
      throw new Error(
        proxyUrlCheck.reason ??
          "Proxy Base URL 格式不合法（须为 HTTPS 或本地回环地址）。",
      );
    }
    if (routeId.length === 0) {
      throw new Error("启用 CORS Proxy 时必须填写 Route ID。");
    }
    const targetCheck = validateEndpointUrl(targetOrigin);
    if (!targetCheck.ok) {
      throw new Error(
        targetCheck.reason ??
          "Target Origin 格式不合法（须为 HTTPS 或本地回环地址）。",
      );
    }
    if (
      !input.proxyTrustAcknowledgedAt ||
      input.proxyTrustAcknowledgedAt.trim().length === 0
    ) {
      throw new Error(
        "请先勾选确认“我理解并信任该代理将转发上游 API Key”。",
      );
    }

    const prevProxyRef =
      existingHttp?.connection.mode === "cors_proxy"
        ? existingHttp.connection.proxyTokenRef
        : undefined;

    if (input.clearProxyToken) {
      oldProxyTokenRefToDelete = prevProxyRef;
      nextProxyTokenRef = undefined;
    } else if (trimmedProxyToken.length > 0) {
      nextProxyTokenRef =
        prevProxyRef ?? generateSecretRef("proxy_token", providerId);
    } else if (prevProxyRef !== undefined) {
      const stillExists = await runtime.secrets.hasSecret(prevProxyRef);
      nextProxyTokenRef = stillExists ? prevProxyRef : undefined;
    }

    connection = {
      mode: "cors_proxy",
      proxyBaseUrl,
      routeId,
      targetOrigin,
      trustAcknowledgedAt: input.proxyTrustAcknowledgedAt,
      ...(nextProxyTokenRef !== undefined
        ? { proxyTokenRef: nextProxyTokenRef }
        : {}),
    };
  } else {
    if (
      existingHttp?.connection.mode === "cors_proxy" &&
      existingHttp.connection.proxyTokenRef !== undefined
    ) {
      oldProxyTokenRefToDelete = existingHttp.connection.proxyTokenRef;
    }
    connection = { mode: "direct" };
  }

  const timeoutMs =
    Number.isFinite(input.requestTimeoutMs) && input.requestTimeoutMs >= 1000
      ? Math.round(input.requestTimeoutMs)
      : 30000;

  const nonSecretHeaders =
    trimmedOrg.length > 0 &&
    (input.presetKind === "openai" || input.presetKind === "openai_compatible")
      ? { "OpenAI-Organization": trimmedOrg }
      : undefined;

  let nextProvider: CloudProvider | OpenAICompatibleProvider;
  if (input.presetKind === "openai_compatible") {
    nextProvider = {
      kind: "openai_compatible",
      id: providerId,
      displayName: trimmedName,
      model: trimmedModel,
      baseUrl: trimmedBaseUrl,
      secretRef,
      connection,
      requestTimeoutMs: timeoutMs,
      ...(trimmedOrg.length > 0 ? { organization: trimmedOrg } : {}),
      ...(nonSecretHeaders !== undefined ? { nonSecretHeaders } : {}),
    };
  } else {
    nextProvider = {
      kind: "cloud",
      vendor: input.presetKind,
      id: providerId,
      displayName: trimmedName,
      model: trimmedModel,
      secretRef,
      connection,
      requestTimeoutMs: timeoutMs,
      ...(trimmedBaseUrl.length > 0 ? { baseUrl: trimmedBaseUrl } : {}),
      ...(nonSecretHeaders !== undefined ? { nonSecretHeaders } : {}),
    };
  }

  // Persist secrets first so Provider config never points to missing newly-entered secrets
  if (trimmedApiKey.length > 0) {
    await runtime.secrets.setSecret(secretRef, trimmedApiKey);
  }
  if (nextProxyTokenRef !== undefined && trimmedProxyToken.length > 0) {
    await runtime.secrets.setSecret(nextProxyTokenRef, trimmedProxyToken);
  }
  if (oldProxyTokenRefToDelete !== undefined) {
    await runtime.secrets.deleteSecret(oldProxyTokenRefToDelete);
  }

  await runtime.prefs.update((current) => {
    const idx = current.providers.findIndex((p) => p.id === providerId);
    const updatedList =
      idx >= 0
        ? current.providers.map((p) => (p.id === providerId ? nextProvider : p))
        : [nextProvider, ...current.providers];

    const updatedDefaultProxy =
      connection.mode === "cors_proxy"
        ? {
            proxyBaseUrl: connection.proxyBaseUrl,
            routeId: connection.routeId,
            trustAcknowledgedAt: connection.trustAcknowledgedAt,
            ...(connection.proxyTokenRef !== undefined
              ? { proxyTokenRef: connection.proxyTokenRef }
              : {}),
          }
        : current.defaultCorsProxy;

    return {
      schemaVersion: 1,
      theme: current.theme,
      providers: updatedList,
      ...(current.defaultJudgeProviderId !== undefined
        ? { defaultJudgeProviderId: current.defaultJudgeProviderId }
        : {}),
      ...(updatedDefaultProxy !== undefined
        ? { defaultCorsProxy: updatedDefaultProxy }
        : {}),
    };
  });

  const secretStatus = await getProviderSecretStatus(runtime, nextProvider);
  return { provider: nextProvider, secretStatus };
}

export async function deleteProvider(
  runtime: CoreRuntime,
  providerId: ProviderId,
): Promise<void> {
  const existing = await getProviderById(runtime, providerId);

  await runtime.prefs.update((current) => {
    const nextProviders = current.providers.filter((p) => p.id !== providerId);
    const nextJudgeId =
      current.defaultJudgeProviderId === providerId
        ? undefined
        : current.defaultJudgeProviderId;

    return {
      schemaVersion: 1,
      theme: current.theme,
      providers: nextProviders,
      ...(nextJudgeId !== undefined
        ? { defaultJudgeProviderId: nextJudgeId }
        : {}),
      ...(current.defaultCorsProxy !== undefined
        ? { defaultCorsProxy: current.defaultCorsProxy }
        : {}),
    };
  });

  if (existing && existing.kind !== "local_runtime") {
    await runtime.secrets.deleteSecret(existing.secretRef);
    if (
      existing.connection.mode === "cors_proxy" &&
      existing.connection.proxyTokenRef !== undefined
    ) {
      await runtime.secrets.deleteSecret(existing.connection.proxyTokenRef);
    }
  }
}

export interface ConnectivityDiagnostics {
  readonly ok: boolean;
  readonly connectionMode: ConnectionRoute["mode"] | "local";
  readonly httpStatus?: number;
  readonly timeToFirstTokenMs?: number;
  readonly totalLatencyMs: number;
  readonly tokenCountSource?: TokenCountSource;
  readonly streamingSupported?: boolean;
  readonly errorCode?: RunErrorCode;
  readonly headline: string;
  readonly details: string;
  readonly troubleshootingHint?: string;
  readonly rawResult: ConnectivityCheckResult;
}

export function formatTokenSourceLabel(source: TokenCountSource): string {
  switch (source) {
    case "provider_usage":
      return "厂商 Usage 精确返回";
    case "exact_tokenizer":
      return "精确 Tokenizer";
    case "estimated_tokenizer":
      return "估算 Tokenizer";
    case "unavailable":
      return "未返回 Usage";
  }
}

export function formatConnectionModeLabel(
  mode: ConnectionRoute["mode"] | "local",
): string {
  switch (mode) {
    case "direct":
      return "直连 (direct)";
    case "cors_proxy":
      return "CORS 代理 (cors_proxy)";
    case "local":
      return "端侧本地 (local)";
  }
}

function buildFailureDiagnosis(
  result: Extract<ConnectivityCheckResult, { readonly ok: false }>,
  platform: CoreRuntime["platform"],
): { readonly headline: string; readonly details: string; readonly troubleshootingHint: string } {
  const { error, httpStatus } = result;
  const statusTag = httpStatus !== undefined ? `HTTP ${httpStatus}` : error.code;

  if (error.causeCode === "secret_not_found") {
    return {
      headline: "未找到 API Key",
      details:
        platform === "web"
          ? "当前页面内存中没有此配置的 API Key（Web 端刷新后会清空内存密钥）。"
          : "无法从本地安全存储中读取此配置的 API Key。",
      troubleshootingHint: "请点击“编辑”重新输入 API Key 后保存，再执行连通性测试。",
    };
  }

  if (error.causeCode === "proxy_secret_not_found") {
    return {
      headline: "未找到 Proxy Token",
      details: "当前代理配置引用了 Proxy Token，但本地密钥存储中不存在该值。",
      troubleshootingHint: "请点击“编辑”重新填写 Proxy Token，或清空代理令牌选项后保存。",
    };
  }

  if (error.causeCode === "proxy_trust_missing") {
    return {
      headline: "缺少代理信任确认",
      details: "启用 Web CORS Proxy 必须先显式确认信任该代理转发上游 API Key。",
      troubleshootingHint: "请编辑配置并勾选代理信任确认框后重试。",
    };
  }

  switch (error.code) {
    case "authentication_failed":
      return {
        headline: `鉴权失败 (${statusTag})`,
        details: error.message,
        troubleshootingHint:
          "请检查 API Key（或 Proxy Token / Organization）是否正确、是否已过期或缺少对应模型访问权限。",
      };
    case "rate_limited": {
      const retryHint =
        error.retryAfterMs !== undefined
          ? `建议等待约 ${Math.ceil(error.retryAfterMs / 1000)} 秒后重试。`
          : "请稍后重试或检查账户额度与限流配额。";
      return {
        headline: `触发限流 (${statusTag})`,
        details: error.message,
        troubleshootingHint: retryHint,
      };
    }
    case "timeout":
      return {
        headline: `请求超时 (${Math.round(result.totalLatencyMs)} ms)`,
        details: error.message,
        troubleshootingHint:
          "请检查目标端点网络可达性、代理延迟，或在配置中适当增大请求超时时间。",
      };
    case "cors_suspected":
      return {
        headline: "疑似浏览器 CORS / 网络拦截 (cors_suspected)",
        details:
          "浏览器 fetch 抛出不透明 TypeError，可能由目标 API 未开放 CORS、DNS/TLS 异常或离线导致。",
        troubleshootingHint:
          "请打开浏览器开发者工具 Network 面板确认；若为上游未开放 CORS，请切换至“CORS 代理 (cors_proxy)”并配置受信代理服务。",
      };
    case "stream_protocol_error":
      return {
        headline: "流式协议解析异常",
        details: error.message,
        troubleshootingHint:
          "请确认所选服务商协议类型与接口实际 SSE 格式一致（例如自定义网关应选 OpenAI-Compatible）。",
      };
    case "provider_unavailable":
      return {
        headline: `服务暂不可用 (${statusTag})`,
        details: error.message,
        troubleshootingHint: "上游服务返回 5xx 或本地运行时不可用，请稍后重试。",
      };
    case "cancelled":
      return {
        headline: "测试已取消",
        details: error.message,
        troubleshootingHint: "可随时重新点击“一键连通性测试”。",
      };
    default:
      return {
        headline: `连通性测试失败 (${statusTag})`,
        details: error.message,
        troubleshootingHint:
          "请核对 Base URL、Model Name 与网络环境后重试。",
      };
  }
}

export async function testProviderConnectivity(
  runtime: CoreRuntime,
  providerId: ProviderId,
  signal?: CancellationToken,
): Promise<ConnectivityDiagnostics> {
  const provider = await getProviderById(runtime, providerId);
  if (!provider) {
    const fallbackError: ConnectivityCheckResult = {
      ok: false,
      connectionMode: "direct",
      totalLatencyMs: 0,
      error: {
        code: "invalid_provider_response",
        phase: "connectivity",
        message: "未找到对应的模型配置，可能已被删除。",
        retryable: false,
        causeCode: "provider_not_found",
      },
    };
    return {
      ok: false,
      connectionMode: "direct",
      totalLatencyMs: 0,
      errorCode: "invalid_provider_response",
      headline: "配置不存在",
      details: "未找到对应的模型配置，可能已被删除。",
      rawResult: fallbackError,
    };
  }

  const rawResult = await runConnectivityCheck({
    provider,
    clock: runtime.clock,
    transport: runtime.transport,
    secretStore: runtime.secrets,
    ...(signal !== undefined ? { signal } : {}),
  });

  if (rawResult.ok) {
    const ttftPart =
      rawResult.timeToFirstTokenMs !== undefined
        ? `TTFT ${Math.round(rawResult.timeToFirstTokenMs)} ms`
        : "TTFT 不可用（非增量流）";
    const totalPart = `总耗时 ${Math.round(rawResult.totalLatencyMs)} ms`;
    const statusPart =
      rawResult.httpStatus !== undefined ? `HTTP ${rawResult.httpStatus}` : "OK";
    const tokenPart = formatTokenSourceLabel(rawResult.tokenCountSource);

    return {
      ok: true,
      connectionMode: rawResult.connectionMode,
      ...(rawResult.httpStatus !== undefined
        ? { httpStatus: rawResult.httpStatus }
        : {}),
      ...(rawResult.timeToFirstTokenMs !== undefined
        ? { timeToFirstTokenMs: rawResult.timeToFirstTokenMs }
        : {}),
      totalLatencyMs: rawResult.totalLatencyMs,
      tokenCountSource: rawResult.tokenCountSource,
      streamingSupported: rawResult.streamingSupported,
      headline: `连接成功 (${statusPart})`,
      details: `${formatConnectionModeLabel(rawResult.connectionMode)} · ${ttftPart} · ${totalPart} · Token 来源：${tokenPart}`,
      rawResult,
    };
  }

  // On 401/403 authentication failure, evict native memory cache copy per ADR-003
  if (
    rawResult.error.code === "authentication_failed" &&
    provider.kind !== "local_runtime"
  ) {
    runtime.secrets.evictMemoryCache(provider.secretRef);
  }

  const diagnosis = buildFailureDiagnosis(rawResult, runtime.platform);
  return {
    ok: false,
    connectionMode: rawResult.connectionMode,
    ...(rawResult.httpStatus !== undefined
      ? { httpStatus: rawResult.httpStatus }
      : {}),
    totalLatencyMs: rawResult.totalLatencyMs,
    errorCode: rawResult.error.code,
    headline: diagnosis.headline,
    details: diagnosis.details,
    troubleshootingHint: diagnosis.troubleshootingHint,
    rawResult,
  };
}

export function getProviderDisplayBaseUrl(provider: Provider): string {
  if (provider.kind === "local_runtime") {
    return provider.modelLocator;
  }
  return resolveProviderDefaultBaseUrl(provider);
}
