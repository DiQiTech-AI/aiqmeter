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

export type ProviderRegion = "domestic" | "international" | "custom";

export type ProviderCatalogId =
  | "deepseek"
  | "aliyun_dashscope"
  | "zhipu_glm"
  | "moonshot_kimi"
  | "volcengine_doubao"
  | "minimax"
  | "siliconflow"
  | "openai"
  | "anthropic"
  | "google"
  | "xai_grok"
  | "openrouter"
  | "openai_compatible";

export interface ModelOptionMeta {
  readonly id: string;
  readonly label: string;
  readonly labelEn: string;
  readonly tag?: string;
  readonly tagEn?: string;
}

export const DEFAULT_PUBLIC_CORS_PROXY_URL =
  "https://aiqmeter-proxy.diqitech.ai";

export interface ProviderCatalogEntry {
  readonly id: ProviderCatalogId;
  readonly protocolKind: ConfigurableProviderKind;
  readonly region: ProviderRegion;
  readonly label: string;
  readonly labelEn: string;
  readonly shortLabel: string;
  readonly shortLabelEn: string;
  readonly defaultBaseUrl: string;
  readonly defaultProxyRouteId?: string;
  readonly webRequiresCorsProxy?: boolean;
  readonly apiKeyPlaceholder: string;
  readonly apiKeyPlaceholderEn: string;
  readonly models: readonly ModelOptionMeta[];
  readonly requiresCustomBaseUrl: boolean;
  readonly supportsOrganization: boolean;
}

export const PROVIDER_CATALOG: Readonly<
  Record<ProviderCatalogId, ProviderCatalogEntry>
> = {
  // ---- Domestic (China) Popular Providers ----
  deepseek: {
    id: "deepseek",
    protocolKind: "deepseek",
    region: "domestic",
    label: "DeepSeek（深度求索）",
    labelEn: "DeepSeek",
    shortLabel: "DeepSeek",
    shortLabelEn: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com",
    defaultProxyRouteId: "deepseek-chat",
    apiKeyPlaceholder: "sk-...",
    apiKeyPlaceholderEn: "sk-...",
    models: [
      { id: "deepseek-chat", label: "DeepSeek V4 主力对话", labelEn: "DeepSeek V4 Flagship Chat", tag: "最新主力", tagEn: "Latest" },
      { id: "deepseek-reasoner", label: "DeepSeek 深度推理", labelEn: "DeepSeek Deep Reasoning", tag: "深度推理", tagEn: "Reasoning" },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro 旗舰", labelEn: "DeepSeek V4 Pro Flagship", tag: "旗舰", tagEn: "Flagship" },
      { id: "deepseek-flash", label: "DeepSeek Flash 1M 上下文", labelEn: "DeepSeek Flash 1M Context", tag: "极速", tagEn: "Fast" },
    ],
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  aliyun_dashscope: {
    id: "aliyun_dashscope",
    protocolKind: "openai_compatible",
    region: "domestic",
    label: "阿里云百炼 · 通义千问 Qwen",
    labelEn: "Alibaba Cloud · Qwen (DashScope)",
    shortLabel: "通义千问",
    shortLabelEn: "Qwen",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultProxyRouteId: "aliyun-qwen",
    apiKeyPlaceholder: "sk-...",
    apiKeyPlaceholderEn: "sk-...",
    models: [
      { id: "qwen3.5-plus", label: "Qwen3.5 Plus 最新主力", labelEn: "Qwen3.5 Plus Latest", tag: "最新主力", tagEn: "Latest" },
      { id: "qwen-max", label: "Qwen Max 旗舰通用", labelEn: "Qwen Max Flagship", tag: "旗舰", tagEn: "Flagship" },
      { id: "qwen3-coder-plus", label: "Qwen3 Coder Plus 编程专精", labelEn: "Qwen3 Coder Plus Coding", tag: "编程", tagEn: "Coding" },
      { id: "qwen-plus", label: "Qwen Plus 均衡性价比", labelEn: "Qwen Plus Balanced", tag: "均衡", tagEn: "Balanced" },
      { id: "qwen-turbo", label: "Qwen Turbo 轻量极速", labelEn: "Qwen Turbo Fast", tag: "极速", tagEn: "Fast" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },
  zhipu_glm: {
    id: "zhipu_glm",
    protocolKind: "openai_compatible",
    region: "domestic",
    label: "智谱 AI · GLM (BigModel)",
    labelEn: "Zhipu AI · GLM (BigModel)",
    shortLabel: "智谱 GLM",
    shortLabelEn: "Zhipu GLM",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultProxyRouteId: "zhipu-glm",
    webRequiresCorsProxy: true,
    apiKeyPlaceholder: "输入智谱 API Key",
    apiKeyPlaceholderEn: "Enter Zhipu API Key",
    models: [
      { id: "glm-5.3", label: "GLM-5.3 最新旗舰推理", labelEn: "GLM-5.3 Flagship Reasoning", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "glm-5.1", label: "GLM-5.1 高阶多模态", labelEn: "GLM-5.1 Multimodal", tag: "高阶", tagEn: "Pro" },
      { id: "glm-5", label: "GLM-5 旗舰通用", labelEn: "GLM-5 General Flagship", tag: "旗舰", tagEn: "Flagship" },
      { id: "glm-4.7", label: "GLM-4.7 高性价比主力", labelEn: "GLM-4.7 Value Workhorse", tag: "高性价比", tagEn: "Value" },
      { id: "glm-4-plus", label: "GLM-4-Plus 稳定通用别名", labelEn: "GLM-4-Plus Stable Alias", tag: "稳定", tagEn: "Stable" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },
  moonshot_kimi: {
    id: "moonshot_kimi",
    protocolKind: "openai_compatible",
    region: "domestic",
    label: "月之暗面 · Kimi (Moonshot)",
    labelEn: "Moonshot AI · Kimi",
    shortLabel: "Kimi",
    shortLabelEn: "Kimi",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    defaultProxyRouteId: "moonshot-kimi",
    apiKeyPlaceholder: "sk-...",
    apiKeyPlaceholderEn: "sk-...",
    models: [
      { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro 旗舰 1M 上下文", labelEn: "Kimi K3.1 Pro 1M Context", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "kimi-k3.1-pro-highspeed", label: "Kimi K3.1 Pro 高速版", labelEn: "Kimi K3.1 Pro High-Speed", tag: "高速", tagEn: "Fast" },
      { id: "kimi-k3.2-flash", label: "Kimi K3.2 Flash 轻量多模态", labelEn: "Kimi K3.2 Flash Multimodal", tag: "极速", tagEn: "Fast" },
      { id: "moonshot-v1-auto", label: "Moonshot v1 Auto 稳定兼容", labelEn: "Moonshot v1 Auto Stable", tag: "稳定", tagEn: "Stable" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },
  volcengine_doubao: {
    id: "volcengine_doubao",
    protocolKind: "openai_compatible",
    region: "domestic",
    label: "火山引擎 · 豆包 Doubao (方舟)",
    labelEn: "Volcengine Ark · Doubao",
    shortLabel: "豆包",
    shortLabelEn: "Doubao",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultProxyRouteId: "volcengine-doubao",
    apiKeyPlaceholder: "输入火山方舟 API Key",
    apiKeyPlaceholderEn: "Enter Volcengine Ark API Key",
    models: [
      { id: "doubao-seed-2-2-turbo-261215", label: "豆包 Seed 2.2 Turbo 最新", labelEn: "Doubao Seed 2.2 Turbo Latest", tag: "最新主力", tagEn: "Latest" },
      { id: "doubao-seed-1-8", label: "豆包 Seed 1.8 均衡旗舰", labelEn: "Doubao Seed 1.8 Flagship", tag: "旗舰", tagEn: "Flagship" },
      { id: "doubao-seed-1-6-thinking", label: "豆包 Seed 1.6 深度思考", labelEn: "Doubao Seed 1.6 Thinking", tag: "深度推理", tagEn: "Reasoning" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },
  minimax: {
    id: "minimax",
    protocolKind: "openai_compatible",
    region: "domestic",
    label: "MiniMax",
    labelEn: "MiniMax",
    shortLabel: "MiniMax",
    shortLabelEn: "MiniMax",
    defaultBaseUrl: "https://api.minimax.chat/v1",
    defaultProxyRouteId: "minimax",
    apiKeyPlaceholder: "输入 MiniMax API Key",
    apiKeyPlaceholderEn: "Enter MiniMax API Key",
    models: [
      { id: "MiniMax-M4", label: "MiniMax M4 最新旗舰", labelEn: "MiniMax M4 Latest Flagship", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "MiniMax-M4-Highspeed", label: "MiniMax M4 极速版", labelEn: "MiniMax M4 High-Speed", tag: "极速", tagEn: "Fast" },
      { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash 轻量高速", labelEn: "MiniMax M3.1 Flash Fast", tag: "高性价比", tagEn: "Value" },
      { id: "MiniMax-M3", label: "MiniMax M3 均衡主力", labelEn: "MiniMax M3 Balanced", tag: "均衡", tagEn: "Balanced" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },
  siliconflow: {
    id: "siliconflow",
    protocolKind: "openai_compatible",
    region: "domestic",
    label: "硅基流动 · SiliconFlow",
    labelEn: "SiliconFlow",
    shortLabel: "SiliconFlow",
    shortLabelEn: "SiliconFlow",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultProxyRouteId: "siliconflow",
    apiKeyPlaceholder: "sk-...",
    apiKeyPlaceholderEn: "sk-...",
    models: [
      { id: "deepseek-ai/DeepSeek-R1", label: "DeepSeek-R1 满血推理", labelEn: "DeepSeek-R1 Full Reasoning", tag: "深度推理", tagEn: "Reasoning" },
      { id: "deepseek-ai/DeepSeek-V3", label: "DeepSeek-V3 通用主力", labelEn: "DeepSeek-V3 General", tag: "热门", tagEn: "Popular" },
      { id: "Qwen/Qwen3-235B-A22B", label: "Qwen3 235B 开源旗舰", labelEn: "Qwen3 235B Open Flagship", tag: "开源旗舰", tagEn: "Open" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },

  // ---- International Popular Providers ----
  openai: {
    id: "openai",
    protocolKind: "openai",
    region: "international",
    label: "OpenAI",
    labelEn: "OpenAI",
    shortLabel: "OpenAI",
    shortLabelEn: "OpenAI",
    defaultBaseUrl: "https://api.openai.com",
    defaultProxyRouteId: "openai-chat",
    apiKeyPlaceholder: "sk-...",
    apiKeyPlaceholderEn: "sk-...",
    models: [
      { id: "gpt-6.3-astra", label: "GPT-6.3 Astra 旗舰推理编程", labelEn: "GPT-6.3 Astra Flagship Reasoning & Coding", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol 均衡主力", labelEn: "GPT-6.2 Sol Balanced", tag: "主力", tagEn: "Main" },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra 视觉高效", labelEn: "GPT-6.1 Terra Vision Efficient", tag: "高效", tagEn: "Efficient" },
      { id: "gpt-6-luna", label: "GPT-6 Luna 轻量高性价比", labelEn: "GPT-6 Luna Fast & Value", tag: "极速", tagEn: "Fast" },
      { id: "gpt-4.1", label: "GPT-4.1 经典兼容", labelEn: "GPT-4.1 Classic Compatible", tag: "经典", tagEn: "Classic" },
      { id: "gpt-4o", label: "GPT-4o 通用稳定", labelEn: "GPT-4o General Stable", tag: "稳定", tagEn: "Stable" },
      { id: "o4-mini", label: "o4-mini 轻量推理", labelEn: "o4-mini Compact Reasoning", tag: "推理", tagEn: "Reasoning" },
    ],
    requiresCustomBaseUrl: false,
    supportsOrganization: true,
  },
  anthropic: {
    id: "anthropic",
    protocolKind: "anthropic",
    region: "international",
    label: "Anthropic Claude",
    labelEn: "Anthropic Claude",
    shortLabel: "Claude",
    shortLabelEn: "Claude",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultProxyRouteId: "anthropic-messages",
    apiKeyPlaceholder: "sk-ant-...",
    apiKeyPlaceholderEn: "sk-ant-...",
    models: [
      { id: "claude-opus-5-6", label: "Claude Opus 5.6 顶级旗舰", labelEn: "Claude Opus 5.6 Top Flagship", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6 均衡主力", labelEn: "Claude Sonnet 5.6 Balanced", tag: "最新主力", tagEn: "Latest" },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2 深度推理", labelEn: "Claude Fable 5.2 Deep Reasoning", tag: "深度推理", tagEn: "Reasoning" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 超低延迟", labelEn: "Claude Haiku 5.5 Ultra-Low Latency", tag: "极速", tagEn: "Fast" },
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5 经典兼容", labelEn: "Claude Sonnet 4.5 Classic", tag: "经典", tagEn: "Classic" },
    ],
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  google: {
    id: "google",
    protocolKind: "google",
    region: "international",
    label: "Google Gemini",
    labelEn: "Google Gemini",
    shortLabel: "Gemini",
    shortLabelEn: "Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    defaultProxyRouteId: "google-gemini",
    apiKeyPlaceholder: "AIza...",
    apiKeyPlaceholderEn: "AIza...",
    models: [
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon 顶级旗舰", labelEn: "Gemini 4 Carbon Top Flagship", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon 高速旗舰", labelEn: "Gemini 4 Neon Fast Flagship", tag: "最新主力", tagEn: "Latest" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash 高速多模态", labelEn: "Gemini 3.8 Flash Multimodal", tag: "极速", tagEn: "Fast" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite 超低成本", labelEn: "Gemini 3.5 Flash Lite Value", tag: "高性价比", tagEn: "Value" },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro 经典兼容", labelEn: "Gemini 2.5 Pro Classic", tag: "经典", tagEn: "Classic" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash 稳定高速", labelEn: "Gemini 2.5 Flash Stable Fast", tag: "稳定", tagEn: "Stable" },
    ],
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  xai_grok: {
    id: "xai_grok",
    protocolKind: "openai_compatible",
    region: "international",
    label: "xAI · Grok",
    labelEn: "xAI · Grok",
    shortLabel: "Grok",
    shortLabelEn: "Grok",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultProxyRouteId: "xai-grok",
    apiKeyPlaceholder: "xai-...",
    apiKeyPlaceholderEn: "xai-...",
    models: [
      { id: "grok-4.7", label: "Grok 4.7 最新旗舰", labelEn: "Grok 4.7 Latest Flagship", tag: "最新旗舰", tagEn: "Flagship" },
      { id: "grok-4.6", label: "Grok 4.6 高性能推理", labelEn: "Grok 4.6 High-Perf Reasoning", tag: "深度推理", tagEn: "Reasoning" },
      { id: "grok-4.3", label: "Grok 4.3 1M 上下文", labelEn: "Grok 4.3 1M Context", tag: "长上下文", tagEn: "1M Context" },
      { id: "grok-4.20", label: "Grok 4.20 逻辑验证", labelEn: "Grok 4.20 Logic Verified", tag: "推理", tagEn: "Reasoning" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },
  openrouter: {
    id: "openrouter",
    protocolKind: "openai_compatible",
    region: "international",
    label: "OpenRouter（聚合网关）",
    labelEn: "OpenRouter (Unified Gateway)",
    shortLabel: "OpenRouter",
    shortLabelEn: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultProxyRouteId: "openrouter",
    apiKeyPlaceholder: "sk-or-...",
    apiKeyPlaceholderEn: "sk-or-...",
    models: [
      { id: "openai/gpt-6.3-astra", label: "OpenAI GPT-6.3 Astra", labelEn: "OpenAI GPT-6.3 Astra", tag: "旗舰", tagEn: "Flagship" },
      { id: "anthropic/claude-sonnet-5-6", label: "Claude Sonnet 5.6", labelEn: "Claude Sonnet 5.6", tag: "主力", tagEn: "Main" },
      { id: "google/gemini-4-neon", label: "Gemini 4 Neon", labelEn: "Gemini 4 Neon", tag: "高速", tagEn: "Fast" },
      { id: "deepseek/deepseek-reasoner", label: "DeepSeek Reasoner", labelEn: "DeepSeek Reasoner", tag: "推理", tagEn: "Reasoning" },
      { id: "x-ai/grok-4.7", label: "xAI Grok 4.7", labelEn: "xAI Grok 4.7", tag: "旗舰", tagEn: "Flagship" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: false,
  },

  // ---- Custom / Local OpenAI-Compatible ----
  openai_compatible: {
    id: "openai_compatible",
    protocolKind: "openai_compatible",
    region: "custom",
    label: "自定义 OpenAI-Compatible / 本地模型",
    labelEn: "Custom OpenAI-Compatible / Local Runtime",
    shortLabel: "自定义接口",
    shortLabelEn: "Custom",
    defaultBaseUrl: "http://127.0.0.1:8000/v1",
    apiKeyPlaceholder: "sk-... 或本地任意占位 Key",
    apiKeyPlaceholderEn: "sk-... or any placeholder for local runtime",
    models: [
      { id: "Qwen3.8-Flash-Next-oQ4e-mtp", label: "本地 oMLX Qwen3.8 Flash", labelEn: "Local oMLX Qwen3.8 Flash", tag: "本地", tagEn: "Local" },
      { id: "Qwen4-35B-A3B-oQ8e-mtp", label: "本地 oMLX Qwen4 35B", labelEn: "Local oMLX Qwen4 35B", tag: "本地", tagEn: "Local" },
      { id: "llama-3.3-70b-instruct", label: "Llama 3.3 70B Instruct", labelEn: "Llama 3.3 70B Instruct", tag: "开源", tagEn: "Open" },
    ],
    requiresCustomBaseUrl: true,
    supportsOrganization: true,
  },
};

export const PROVIDER_CATALOG_LIST: readonly ProviderCatalogEntry[] = [
  PROVIDER_CATALOG.deepseek,
  PROVIDER_CATALOG.aliyun_dashscope,
  PROVIDER_CATALOG.zhipu_glm,
  PROVIDER_CATALOG.moonshot_kimi,
  PROVIDER_CATALOG.volcengine_doubao,
  PROVIDER_CATALOG.minimax,
  PROVIDER_CATALOG.siliconflow,
  PROVIDER_CATALOG.openai,
  PROVIDER_CATALOG.anthropic,
  PROVIDER_CATALOG.google,
  PROVIDER_CATALOG.xai_grok,
  PROVIDER_CATALOG.openrouter,
  PROVIDER_CATALOG.openai_compatible,
];

export function inferCatalogIdFromProvider(
  provider: Provider,
): ProviderCatalogId {
  if (provider.kind === "local_runtime") {
    return "openai_compatible";
  }
  if (provider.kind === "cloud") {
    return provider.vendor;
  }
  const url = provider.baseUrl.toLowerCase();
  if (url.includes("dashscope.aliyuncs.com") || url.includes("maas.aliyuncs.com")) {
    return "aliyun_dashscope";
  }
  if (url.includes("bigmodel.cn")) {
    return "zhipu_glm";
  }
  if (url.includes("moonshot.cn") || url.includes("moonshot.ai") || url.includes("kimi.com")) {
    return "moonshot_kimi";
  }
  if (url.includes("volces.com")) {
    return "volcengine_doubao";
  }
  if (url.includes("minimax")) {
    return "minimax";
  }
  if (url.includes("siliconflow")) {
    return "siliconflow";
  }
  if (url.includes("api.x.ai")) {
    return "xai_grok";
  }
  if (url.includes("openrouter.ai")) {
    return "openrouter";
  }
  return "openai_compatible";
}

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
    label: PROVIDER_CATALOG.openai.label,
    shortLabel: PROVIDER_CATALOG.openai.shortLabel,
    defaultBaseUrl: PROVIDER_CATALOG.openai.defaultBaseUrl,
    defaultModels: PROVIDER_CATALOG.openai.models.map((m) => m.id),
    requiresCustomBaseUrl: false,
    supportsOrganization: true,
  },
  anthropic: {
    id: "anthropic",
    label: PROVIDER_CATALOG.anthropic.label,
    shortLabel: PROVIDER_CATALOG.anthropic.shortLabel,
    defaultBaseUrl: PROVIDER_CATALOG.anthropic.defaultBaseUrl,
    defaultModels: PROVIDER_CATALOG.anthropic.models.map((m) => m.id),
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  google: {
    id: "google",
    label: PROVIDER_CATALOG.google.label,
    shortLabel: PROVIDER_CATALOG.google.shortLabel,
    defaultBaseUrl: PROVIDER_CATALOG.google.defaultBaseUrl,
    defaultModels: PROVIDER_CATALOG.google.models.map((m) => m.id),
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  deepseek: {
    id: "deepseek",
    label: PROVIDER_CATALOG.deepseek.label,
    shortLabel: PROVIDER_CATALOG.deepseek.shortLabel,
    defaultBaseUrl: PROVIDER_CATALOG.deepseek.defaultBaseUrl,
    defaultModels: PROVIDER_CATALOG.deepseek.models.map((m) => m.id),
    requiresCustomBaseUrl: false,
    supportsOrganization: false,
  },
  openai_compatible: {
    id: "openai_compatible",
    label: PROVIDER_CATALOG.openai_compatible.label,
    shortLabel: PROVIDER_CATALOG.openai_compatible.shortLabel,
    defaultBaseUrl: PROVIDER_CATALOG.openai_compatible.defaultBaseUrl,
    defaultModels: PROVIDER_CATALOG.openai_compatible.models.map((m) => m.id),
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
  locale: "zh" | "en" = "zh",
): Promise<SaveProviderResult> {
  const isEn = locale === "en";
  const trimmedName = input.displayName.trim();
  const trimmedModel = input.model.trim();
  const trimmedBaseUrl = input.baseUrl?.trim() ?? "";
  const trimmedOrg = input.organization?.trim() ?? "";
  const trimmedApiKey = input.apiKey?.trim() ?? "";
  const trimmedProxyToken = input.proxyToken?.trim() ?? "";

  if (trimmedName.length === 0) {
    throw new Error(isEn ? "Please enter a display name." : "请填写模型配置名称。");
  }
  if (trimmedModel.length === 0) {
    throw new Error(isEn ? "Please select or enter a Model ID." : "请填写 Model Name。");
  }
  if (
    input.presetKind === "openai_compatible" &&
    trimmedBaseUrl.length === 0
  ) {
    throw new Error(
      isEn
        ? "Base URL is required for OpenAI-Compatible endpoints."
        : "OpenAI-Compatible 接口必须填写 Base URL。",
    );
  }
  if (trimmedBaseUrl.length > 0) {
    const check = validateEndpointUrl(trimmedBaseUrl);
    if (!check.ok) {
      throw new Error(
        check.reason ??
          (isEn
            ? "Invalid Base URL (must be HTTPS or localhost)."
            : "Base URL 格式不合法（须为 HTTPS 或本地回环地址）。"),
      );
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
    throw new Error(isEn ? "Please enter an API Key." : "请填写 API Key。");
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
          (isEn
            ? "Invalid Proxy Base URL (must be HTTPS or localhost)."
            : "Proxy Base URL 格式不合法（须为 HTTPS 或本地回环地址）。"),
      );
    }
    if (routeId.length === 0) {
      throw new Error(
        isEn
          ? "Route ID is required when using CORS Proxy."
          : "启用 CORS Proxy 时必须填写 Route ID。",
      );
    }
    const targetCheck = validateEndpointUrl(targetOrigin);
    if (!targetCheck.ok) {
      throw new Error(
        targetCheck.reason ??
          (isEn
            ? "Invalid Target Origin (must be HTTPS or localhost)."
            : "Target Origin 格式不合法（须为 HTTPS 或本地回环地址）。"),
      );
    }
    if (
      !input.proxyTrustAcknowledgedAt ||
      input.proxyTrustAcknowledgedAt.trim().length === 0
    ) {
      throw new Error(
        isEn
          ? "Please check the trust acknowledgement box for CORS Proxy."
          : "请先勾选确认“我理解并信任该代理将转发上游 API Key”。",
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
      : 60000;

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
      ...(current.locale !== undefined ? { locale: current.locale } : {}),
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
      ...(current.locale !== undefined ? { locale: current.locale } : {}),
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

export function formatTokenSourceLabel(
  source: TokenCountSource,
  locale: "zh" | "en" = "zh",
): string {
  if (locale === "en") {
    switch (source) {
      case "provider_usage":
        return "Provider Usage (exact)";
      case "exact_tokenizer":
        return "Exact Tokenizer";
      case "estimated_tokenizer":
        return "Estimated Tokenizer";
      case "unavailable":
        return "Usage Unavailable";
    }
  }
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
  locale: "zh" | "en" = "zh",
): string {
  if (locale === "en") {
    switch (mode) {
      case "direct":
        return "Direct";
      case "cors_proxy":
        return "CORS Proxy";
      case "local":
        return "Local Runtime";
    }
  }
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
  locale: "zh" | "en" = "zh",
): { readonly headline: string; readonly details: string; readonly troubleshootingHint: string } {
  const isEn = locale === "en";
  const { error, httpStatus } = result;
  const statusTag = httpStatus !== undefined ? `HTTP ${httpStatus}` : error.code;

  if (error.causeCode === "secret_not_found") {
    return {
      headline: isEn ? "API Key Not Found" : "未找到 API Key",
      details:
        platform === "web"
          ? isEn
            ? "No API key in current tab memory (Web keys are cleared on refresh)."
            : "当前页面内存中没有此配置的 API Key（Web 端刷新后会清空内存密钥）。"
          : isEn
            ? "Unable to read the API key from local secure storage."
            : "无法从本地安全存储中读取此配置的 API Key。",
      troubleshootingHint: isEn
        ? "Tap Edit, re-enter your API key, save, and test again."
        : "请点击“编辑”重新输入 API Key 后保存，再执行连通性测试。",
    };
  }

  if (error.causeCode === "proxy_secret_not_found") {
    return {
      headline: isEn ? "Proxy Token Not Found" : "未找到 Proxy Token",
      details: isEn
        ? "This proxy config references a token that is missing from local secure storage."
        : "当前代理配置引用了 Proxy Token，但本地密钥存储中不存在该值。",
      troubleshootingHint: isEn
        ? "Tap Edit to re-enter the Proxy Token or clear the token option."
        : "请点击“编辑”重新填写 Proxy Token，或清空代理令牌选项后保存。",
    };
  }

  if (error.causeCode === "proxy_trust_missing") {
    return {
      headline: isEn ? "Proxy Trust Acknowledgement Required" : "缺少代理信任确认",
      details: isEn
        ? "Using Web CORS Proxy requires explicit trust confirmation."
        : "启用 Web CORS Proxy 必须先显式确认信任该代理转发上游 API Key。",
      troubleshootingHint: isEn
        ? "Edit this provider and check the proxy trust box."
        : "请编辑配置并勾选代理信任确认框后重试。",
    };
  }

  switch (error.code) {
    case "authentication_failed":
      return {
        headline: isEn
          ? `Authentication Failed (${statusTag})`
          : `鉴权失败 (${statusTag})`,
        details: error.message,
        troubleshootingHint: isEn
          ? "Check that your API Key (or Proxy Token / Organization) is valid, active, and has access to this model."
          : "请检查 API Key（或 Proxy Token / Organization）是否正确、是否已过期或缺少对应模型访问权限。",
      };
    case "rate_limited": {
      const retryHint =
        error.retryAfterMs !== undefined
          ? isEn
            ? `Wait ~${Math.ceil(error.retryAfterMs / 1000)}s and retry.`
            : `建议等待约 ${Math.ceil(error.retryAfterMs / 1000)} 秒后重试。`
          : isEn
            ? "Retry shortly or check your account quota / rate limits."
            : "请稍后重试或检查账户额度与限流配额。";
      return {
        headline: isEn ? `Rate Limited (${statusTag})` : `触发限流 (${statusTag})`,
        details: error.message,
        troubleshootingHint: retryHint,
      };
    }
    case "timeout":
      return {
        headline: isEn
          ? `Request Timed Out (${Math.round(result.totalLatencyMs)} ms)`
          : `请求超时 (${Math.round(result.totalLatencyMs)} ms)`,
        details: error.message,
        troubleshootingHint: isEn
          ? "Check network reachability, proxy latency, or increase Request Timeout."
          : "请检查目标端点网络可达性、代理延迟，或在配置中适当增大请求超时时间。",
      };
    case "cors_suspected":
      return {
        headline: isEn
          ? "Suspected Browser CORS / Network Block (cors_suspected)"
          : "疑似浏览器 CORS / 网络拦截 (cors_suspected)",
        details: isEn
          ? "Browser fetch threw an opaque TypeError, typically due to missing CORS headers, DNS/TLS issues, or offline network."
          : "浏览器 fetch 抛出不透明 TypeError，可能由目标 API 未开放 CORS、DNS/TLS 异常或离线导致。",
        troubleshootingHint: isEn
          ? "Inspect browser DevTools Network tab, or switch to CORS Proxy mode with your trusted proxy."
          : "请打开浏览器开发者工具 Network 面板确认；若为上游未开放 CORS，请切换至“CORS 代理 (cors_proxy)”并配置受信代理服务。",
      };
    case "stream_protocol_error":
      return {
        headline: isEn ? "Streaming Protocol Error" : "流式协议解析异常",
        details: error.message,
        troubleshootingHint: isEn
          ? "Verify that the provider protocol matches the endpoint's SSE format."
          : "请确认所选服务商协议类型与接口实际 SSE 格式一致（例如自定义网关应选 OpenAI-Compatible）。",
      };
    case "provider_unavailable":
      return {
        headline: isEn
          ? `Provider Unavailable (${statusTag})`
          : `服务暂不可用 (${statusTag})`,
        details: error.message,
        troubleshootingHint: isEn
          ? "Upstream returned 5xx or local runtime is offline. Please retry later."
          : "上游服务返回 5xx 或本地运行时不可用，请稍后重试。",
      };
    case "cancelled":
      return {
        headline: isEn ? "Connectivity Check Cancelled" : "测试已取消",
        details: error.message,
        troubleshootingHint: isEn
          ? "Tap Test Connectivity anytime to retry."
          : "可随时重新点击“一键连通性测试”。",
      };
    default:
      return {
        headline: isEn
          ? `Connectivity Check Failed (${statusTag})`
          : `连通性测试失败 (${statusTag})`,
        details: error.message,
        troubleshootingHint: isEn
          ? "Verify Base URL, Model ID, and network connectivity, then retry."
          : "请核对 Base URL、Model Name 与网络环境后重试。",
      };
  }
}

export async function testProviderConnectivity(
  runtime: CoreRuntime,
  providerId: ProviderId,
  signal?: CancellationToken,
  locale: "zh" | "en" = "zh",
): Promise<ConnectivityDiagnostics> {
  const isEn = locale === "en";
  const provider = await getProviderById(runtime, providerId);
  if (!provider) {
    const missingMsg = isEn
      ? "Provider configuration not found; it may have been deleted."
      : "未找到对应的模型配置，可能已被删除。";
    const fallbackError: ConnectivityCheckResult = {
      ok: false,
      connectionMode: "direct",
      totalLatencyMs: 0,
      error: {
        code: "invalid_provider_response",
        phase: "connectivity",
        message: missingMsg,
        retryable: false,
        causeCode: "provider_not_found",
      },
    };
    return {
      ok: false,
      connectionMode: "direct",
      totalLatencyMs: 0,
      errorCode: "invalid_provider_response",
      headline: isEn ? "Provider Not Found" : "配置不存在",
      details: missingMsg,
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
        : isEn
          ? "TTFT N/A (non-incremental stream)"
          : "TTFT 不可用（非增量流）";
    const totalPart = isEn
      ? `Total ${Math.round(rawResult.totalLatencyMs)} ms`
      : `总耗时 ${Math.round(rawResult.totalLatencyMs)} ms`;
    const statusPart =
      rawResult.httpStatus !== undefined ? `HTTP ${rawResult.httpStatus}` : "OK";
    const tokenPart = formatTokenSourceLabel(rawResult.tokenCountSource, locale);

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
      headline: isEn ? `Connected (${statusPart})` : `连接成功 (${statusPart})`,
      details: `${formatConnectionModeLabel(rawResult.connectionMode, locale)} · ${ttftPart} · ${totalPart} · ${isEn ? "Tokens" : "Token 来源"}: ${tokenPart}`,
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

  const diagnosis = buildFailureDiagnosis(rawResult, runtime.platform, locale);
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
