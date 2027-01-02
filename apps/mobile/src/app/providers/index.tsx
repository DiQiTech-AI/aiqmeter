import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Button, Input, ScrollView, Text, XStack, YStack, useMedia } from "tamagui";
import type { IsoDateTime, Provider, ProviderId } from "@aiqmeter/core";
import { useI18n, type AppLocale } from "@/i18n";
import {
  DEFAULT_PUBLIC_CORS_PROXY_URL,
  deleteProvider,
  formatConnectionModeLabel,
  formatTokenSourceLabel,
  getProviderDisplayBaseUrl,
  getProviderSecretStatus,
  inferCatalogIdFromProvider,
  listProviders,
  PROVIDER_CATALOG,
  PROVIDER_CATALOG_LIST,
  saveProvider,
  testProviderConnectivity,
  useCoreRuntime,
  type ConnectivityDiagnostics,
  type ProviderCatalogId,
  type ProviderRegion,
  type ProviderSecretStatus,
} from "@/services";

interface ProviderFormState {
  readonly editingId?: ProviderId;
  readonly catalogId: ProviderCatalogId;
  readonly displayName: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly organization: string;
  readonly requestTimeoutMs: string;
  readonly apiKey: string;
  readonly connectionMode: "direct" | "cors_proxy";
  readonly proxyBaseUrl: string;
  readonly proxyRouteId: string;
  readonly proxyTargetOrigin: string;
  readonly proxyToken: string;
  readonly clearProxyToken: boolean;
  readonly proxyTrustAcknowledged: boolean;
  readonly proxyTrustAcknowledgedAt?: IsoDateTime;
}

function getRegionBadgeMeta(
  region: ProviderRegion,
  locale: AppLocale,
): {
  readonly label: string;
  readonly color: string;
} {
  switch (region) {
    case "domestic":
      return { label: locale === "en" ? "CN" : "国内", color: "#10B981" };
    case "international":
      return { label: locale === "en" ? "Global" : "海外", color: "#38BDF8" };
    case "custom":
      return { label: locale === "en" ? "Custom" : "自定义", color: "#A855F7" };
  }
}

function getDefaultTimeoutMsForCatalog(catalogId: ProviderCatalogId): number {
  return catalogId === "openai_compatible" ? 120000 : 60000;
}

function createInitialFormState(
  catalogId: ProviderCatalogId = "openai",
  defaultProxy?: { readonly proxyBaseUrl: string; readonly routeId: string },
): ProviderFormState {
  const entry = PROVIDER_CATALOG[catalogId];
  const firstModel = entry.models[0]?.id ?? "";
  const autoUseProxy = Platform.OS === "web" && entry.webRequiresCorsProxy === true;
  return {
    catalogId,
    displayName: `${entry.shortLabel} (${firstModel || "default"})`,
    model: firstModel,
    baseUrl: entry.region === "custom" ? "" : entry.defaultBaseUrl,
    organization: "",
    requestTimeoutMs: String(getDefaultTimeoutMsForCatalog(catalogId)),
    apiKey: "",
    connectionMode: autoUseProxy ? "cors_proxy" : "direct",
    proxyBaseUrl: defaultProxy?.proxyBaseUrl || DEFAULT_PUBLIC_CORS_PROXY_URL,
    proxyRouteId: entry.defaultProxyRouteId ?? defaultProxy?.routeId ?? "",
    proxyTargetOrigin: entry.defaultBaseUrl,
    proxyToken: "",
    clearProxyToken: false,
    proxyTrustAcknowledged: false,
  };
}

function providerToFormState(provider: Provider): ProviderFormState {
  if (provider.kind === "local_runtime") {
    return createInitialFormState("openai");
  }
  const catalogId = inferCatalogIdFromProvider(provider);
  const entry = PROVIDER_CATALOG[catalogId];
  const baseUrl =
    provider.kind === "openai_compatible"
      ? provider.baseUrl
      : (provider.baseUrl ?? entry.defaultBaseUrl);
  const organization =
    provider.kind === "openai_compatible"
      ? (provider.organization ??
        provider.nonSecretHeaders?.["OpenAI-Organization"] ??
        "")
      : (provider.nonSecretHeaders?.["OpenAI-Organization"] ?? "");

  const isProxy = provider.connection.mode === "cors_proxy";

  return {
    editingId: provider.id,
    catalogId,
    displayName: provider.displayName,
    model: provider.model,
    baseUrl,
    organization,
    requestTimeoutMs: String(provider.requestTimeoutMs),
    apiKey: "",
    connectionMode: provider.connection.mode,
    proxyBaseUrl: isProxy ? provider.connection.proxyBaseUrl : "",
    proxyRouteId: isProxy ? provider.connection.routeId : "",
    proxyTargetOrigin: isProxy
      ? provider.connection.targetOrigin
      : getProviderDisplayBaseUrl(provider),
    proxyToken: "",
    clearProxyToken: false,
    proxyTrustAcknowledged: isProxy
      ? provider.connection.trustAcknowledgedAt.length > 0
      : false,
    ...(isProxy
      ? { proxyTrustAcknowledgedAt: provider.connection.trustAcknowledgedAt }
      : {}),
  };
}

export default function ProvidersScreen() {
  const runtime = useCoreRuntime();
  const { locale, isEn, tr } = useI18n();
  const media = useMedia();
  const isWide = media.md || media.lg;
  const isWeb = Platform.OS === "web";
  const params = useLocalSearchParams<{ editProviderId?: string | string[] }>();
  const requestedEditProviderId = Array.isArray(params.editProviderId)
    ? params.editProviderId[0]
    : params.editProviderId;

  const scrollViewRef = useRef<{ scrollTo?: (opts: { y: number; animated?: boolean }) => void } | null>(null);
  const apiKeyInputRef = useRef<{ focus?: () => void } | null>(null);
  const appliedEditParamRef = useRef<string | null>(null);

  const [providers, setProviders] = useState<readonly Provider[]>([]);
  const [secretStatuses, setSecretStatuses] = useState<
    Readonly<Record<string, ProviderSecretStatus>>
  >({});
  const [loadingList, setLoadingList] = useState(true);
  const [form, setForm] = useState<ProviderFormState>(() =>
    createInitialFormState("openai"),
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);
  const [testingMap, setTestingMap] = useState<Readonly<Record<string, boolean>>>(
    {},
  );
  const [diagnosticsMap, setDiagnosticsMap] = useState<
    Readonly<Record<string, ConnectivityDiagnostics>>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<ProviderId | null>(null);
  const [providerDropdownOpen, setProviderDropdownOpen] = useState(false);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const refreshProviders = useCallback(async () => {
    setLoadingList(true);
    try {
      const list = await listProviders(runtime);
      setProviders(list);
      const statusEntries = await Promise.all(
        list.map(async (p) => {
          const status = await getProviderSecretStatus(runtime, p);
          return [p.id, status] as const;
        }),
      );
      setSecretStatuses(Object.fromEntries(statusEntries));
    } finally {
      setLoadingList(false);
    }
  }, [runtime]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await refreshProviders();
      const defaultProxy = await runtime.prefs.getDefaultCorsProxy();
      if (active && defaultProxy) {
        setForm((prev) =>
          prev.editingId !== undefined || prev.proxyBaseUrl.length > 0
            ? prev
            : {
                ...prev,
                proxyBaseUrl: defaultProxy.proxyBaseUrl,
                proxyRouteId: defaultProxy.routeId,
              },
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshProviders, runtime]);

  const activePreset = PROVIDER_CATALOG[form.catalogId];
  const selectedModelMeta = activePreset.models.find((m) => m.id === form.model);

  const handleSelectCatalog = (catalogId: ProviderCatalogId) => {
    const entry = PROVIDER_CATALOG[catalogId];
    const firstModel = entry.models[0]?.id ?? "";
    setFormError(null);
    setFormNotice(null);
    setProviderDropdownOpen(false);
    setModelDropdownOpen(false);
    setCustomModelMode(catalogId === "openai_compatible");
    setForm((prev) => {
      const prevDefaultTimeout = String(
        getDefaultTimeoutMsForCatalog(prev.catalogId),
      );
      const nextDefaultTimeout = String(
        getDefaultTimeoutMsForCatalog(catalogId),
      );
      const shouldUpdateTimeout =
        prev.editingId === undefined &&
        (prev.requestTimeoutMs.trim().length === 0 ||
          prev.requestTimeoutMs.trim() === prevDefaultTimeout);
      const nextConnectionMode =
        prev.editingId === undefined
          ? isWeb && entry.webRequiresCorsProxy === true
            ? "cors_proxy"
            : "direct"
          : prev.connectionMode;
      return {
        ...prev,
        catalogId,
        displayName:
          prev.editingId !== undefined
            ? prev.displayName
            : `${entry.shortLabel} (${firstModel || "default"})`,
        model: firstModel,
        baseUrl: entry.region === "custom" ? "" : entry.defaultBaseUrl,
        connectionMode: nextConnectionMode,
        proxyBaseUrl:
          prev.proxyBaseUrl.trim().length > 0
            ? prev.proxyBaseUrl
            : DEFAULT_PUBLIC_CORS_PROXY_URL,
        proxyRouteId:
          prev.editingId === undefined
            ? (entry.defaultProxyRouteId ?? "")
            : prev.proxyRouteId,
        proxyTargetOrigin: entry.defaultBaseUrl,
        ...(prev.editingId === undefined ? { proxyTrustAcknowledged: false } : {}),
        ...(shouldUpdateTimeout ? { requestTimeoutMs: nextDefaultTimeout } : {}),
      };
    });
  };

  const handleSelectModel = (modelId: string) => {
    setModelDropdownOpen(false);
    setCustomModelMode(false);
    setForm((prev) => ({
      ...prev,
      model: modelId,
      displayName:
        prev.editingId !== undefined
          ? prev.displayName
          : `${activePreset.shortLabel} (${modelId})`,
    }));
  };

  const handleResetForm = async () => {
    setFormError(null);
    setFormNotice(null);
    setProviderDropdownOpen(false);
    setModelDropdownOpen(false);
    setCustomModelMode(false);
    const defaultProxy = await runtime.prefs.getDefaultCorsProxy();
    setForm(createInitialFormState("openai", defaultProxy));
  };

  const handleEditProvider = useCallback(
    (provider: Provider, options?: { readonly focusApiKey?: boolean }) => {
      setFormError(null);
      setFormNotice(
        options?.focusApiKey
          ? tr(
              `已载入「${provider.displayName}」的配置，请重新填入 API Key 后点击保存。`,
              `Loaded "${provider.displayName}" — re-enter the API Key and save.`,
            )
          : null,
      );
      setConfirmDeleteId(null);
      setProviderDropdownOpen(false);
      setModelDropdownOpen(false);
      const nextForm = providerToFormState(provider);
      const entry = PROVIDER_CATALOG[nextForm.catalogId];
      const inList = entry.models.some((m) => m.id === nextForm.model);
      setCustomModelMode(!inList);
      setForm(nextForm);
      scrollViewRef.current?.scrollTo?.({ y: 0, animated: true });
      if (options?.focusApiKey) {
        setTimeout(() => {
          apiKeyInputRef.current?.focus?.();
        }, 80);
      }
    },
    [tr],
  );

  useEffect(() => {
    if (!requestedEditProviderId) {
      appliedEditParamRef.current = null;
      return;
    }
    if (loadingList || appliedEditParamRef.current === requestedEditProviderId) {
      return;
    }
    const target = providers.find((p) => p.id === requestedEditProviderId);
    if (target) {
      appliedEditParamRef.current = requestedEditProviderId;
      handleEditProvider(target, { focusApiKey: true });
    }
  }, [requestedEditProviderId, loadingList, providers, handleEditProvider]);

  const handleSave = async (autoTest = false) => {
    setFormError(null);
    setFormNotice(null);
    setSaving(true);

    try {
      const parsedTimeout = Number(form.requestTimeoutMs.trim());
      const trustAt: IsoDateTime | undefined =
        form.connectionMode === "cors_proxy" && form.proxyTrustAcknowledged
          ? (form.proxyTrustAcknowledgedAt ?? runtime.clock.nowIso())
          : undefined;

      const trimmedBaseUrl = form.baseUrl.trim();
      const effectiveBaseUrl =
        activePreset.protocolKind === "openai_compatible"
          ? trimmedBaseUrl || activePreset.defaultBaseUrl
          : trimmedBaseUrl.length > 0 && trimmedBaseUrl !== activePreset.defaultBaseUrl
            ? trimmedBaseUrl
            : undefined;

      const result = await saveProvider(
        runtime,
        {
        ...(form.editingId !== undefined ? { existingId: form.editingId } : {}),
        presetKind: activePreset.protocolKind,
        displayName: form.displayName.trim() || `${activePreset.shortLabel} (${form.model.trim()})`,
        model: form.model,
        ...(effectiveBaseUrl !== undefined ? { baseUrl: effectiveBaseUrl } : {}),
        ...(form.organization.trim().length > 0
          ? { organization: form.organization }
          : {}),
        requestTimeoutMs:
          Number.isFinite(parsedTimeout) && parsedTimeout >= 1000
            ? parsedTimeout
            : getDefaultTimeoutMsForCatalog(form.catalogId),
        ...(form.apiKey.trim().length > 0 ? { apiKey: form.apiKey } : {}),
        connectionMode: form.connectionMode,
        ...(form.connectionMode === "cors_proxy"
          ? {
              proxyBaseUrl: form.proxyBaseUrl,
              proxyRouteId: form.proxyRouteId,
              ...(form.proxyTargetOrigin.trim().length > 0
                ? { proxyTargetOrigin: form.proxyTargetOrigin }
                : {}),
              ...(form.proxyToken.trim().length > 0
                ? { proxyToken: form.proxyToken }
                : {}),
              clearProxyToken: form.clearProxyToken,
              ...(trustAt !== undefined
                ? { proxyTrustAcknowledgedAt: trustAt }
                : {}),
            }
          : {}),
        },
        locale,
      );

      await refreshProviders();
      setFormNotice(
        autoTest
          ? tr(
              `已保存「${result.provider.displayName}」，正在执行一键连通性测试...`,
              `Saved "${result.provider.displayName}", running connectivity check...`,
            )
          : form.editingId !== undefined
            ? tr(
                `已更新配置「${result.provider.displayName}」。`,
                `Updated "${result.provider.displayName}".`,
              )
            : tr(
                `已新增配置「${result.provider.displayName}」，可点击卡片中的“一键连通性测试”验证。`,
                `Added "${result.provider.displayName}". Tap "Test Connectivity" to verify.`,
              ),
      );
      const defaultProxy = await runtime.prefs.getDefaultCorsProxy();
      setForm(createInitialFormState(form.catalogId, defaultProxy));
      setCustomModelMode(form.catalogId === "openai_compatible");
      if (autoTest) {
        void handleTestConnectivity(result.provider.id);
      }
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : tr("保存配置失败，请检查输入。", "Failed to save provider. Please check inputs."),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProvider = async (providerId: ProviderId) => {
    if (confirmDeleteId !== providerId) {
      setConfirmDeleteId(providerId);
      return;
    }
    setConfirmDeleteId(null);
    await deleteProvider(runtime, providerId);
    if (form.editingId === providerId) {
      await handleResetForm();
    }
    setDiagnosticsMap((prev) => {
      const next = { ...prev };
      delete next[providerId];
      return next;
    });
    await refreshProviders();
  };

  const handleTestConnectivity = async (providerId: ProviderId) => {
    setTestingMap((prev) => ({ ...prev, [providerId]: true }));
    try {
      const diag = await testProviderConnectivity(
        runtime,
        providerId,
        undefined,
        locale,
      );
      setDiagnosticsMap((prev) => ({ ...prev, [providerId]: diag }));
    } finally {
      setTestingMap((prev) => ({ ...prev, [providerId]: false }));
      // Refresh secret status in case memory cache state changed
      const current = providers.find((p) => p.id === providerId);
      if (current) {
        const status = await getProviderSecretStatus(runtime, current);
        setSecretStatuses((prev) => ({ ...prev, [providerId]: status }));
      }
    }
  };

  const editingSecretStatus =
    form.editingId !== undefined ? secretStatuses[form.editingId] : undefined;

  return (
    <ScrollView
      ref={scrollViewRef as never}
      flex={1}
      backgroundColor="background"
      contentContainerStyle={{
        padding: 16,
        alignItems: "center",
        paddingBottom: 48,
      }}
    >
      <YStack width="100%" maxWidth={1200} gap={16}>
        {/* Header */}
        <YStack gap={6}>
          <Text fontSize={26} fontWeight="700" color="color">
            {tr("模型与接口配置", "Models & Providers")}
          </Text>
          <Text fontSize={14} color="color" opacity={0.78}>
            {tr(
              "内置国内外 12 家热门大模型提供商最新模型列表与官方 API 地址——下拉选择服务商与模型，只需填入 API Key（sk）即可一键测试与跑分。",
              "12 built-in popular domestic & international LLM providers with official API URLs and latest models — pick a provider & model, paste your API Key (sk), and test in one tap.",
            )}
          </Text>
        </YStack>

        {/* Security Notice Banner */}
        <YStack
          padding={14}
          borderRadius={12}
          borderWidth={1}
          borderColor={isWeb ? "#F59E0B" : "#10B981"}
          backgroundColor="backgroundHover"
          gap={4}
        >
          <Text
            fontSize={13}
            fontWeight="700"
            color={isWeb ? "#FBBF24" : "#34D399"}
          >
            {isWeb
              ? tr(
                  "Web 端密钥安全策略（仅当前页面内存）",
                  "Web Key Security (Active Tab Memory Only)",
                )
              : tr(
                  "移动端密钥安全策略（SecureStore 硬件级加密存储）",
                  "Mobile Key Security (Hardware-Backed SecureStore)",
                )}
          </Text>
          <Text fontSize={12} color="color" opacity={0.85}>
            {isWeb
              ? tr(
                  "您的 API Key 与 Proxy Token 仅保存在当前浏览器页面的内存中，绝不写入 localStorage、sessionStorage、IndexedDB 或 URL；刷新页面后需重新输入。",
                  "Your API Key and Proxy Token stay strictly in active tab memory and are never written to localStorage, sessionStorage, IndexedDB, or URLs. Refreshing clears them.",
                )
              : tr(
                  "您的 API Key 与 Proxy Token 经由 expo-secure-store（iOS Keychain / Android Keystore）加密保存，与运行历史数据库严格隔离，永不写入日志或导出报告。",
                  "Your API Key and Proxy Token are encrypted via expo-secure-store (iOS Keychain / Android Keystore), isolated from run history and never written to logs or exports.",
                )}
          </Text>
        </YStack>

        {/* Main Responsive Two-Column Grid */}
        <XStack
          flexDirection={isWide ? "row" : "column"}
          gap={16}
          alignItems="flex-start"
        >
          {/* Left Column: Add / Edit Provider Form */}
          <YStack
            flex={isWide ? 5 : undefined}
            width={isWide ? undefined : "100%"}
            padding={16}
            borderRadius={14}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={14}
          >
            <XStack justifyContent="space-between" alignItems="center">
              <Text fontSize={17} fontWeight="700" color="color">
                {form.editingId !== undefined
                  ? tr("编辑模型配置", "Edit Provider")
                  : tr("新增模型配置", "Add Provider")}
              </Text>
              {form.editingId !== undefined ? (
                <Button paddingHorizontal={10} paddingVertical={6} onPress={() => void handleResetForm()}>
                  {tr("取消编辑", "Cancel")}
                </Button>
              ) : null}
            </XStack>

            {/* 1. Provider Dropdown Selector */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                {tr(
                  "1. 选择模型提供商（已内置官方 API 地址）",
                  "1. Select Provider (Official API URL Built-In)",
                )}
              </Text>
              <Button
                paddingHorizontal={12}
                paddingVertical={10}
                height="auto"
                justifyContent="space-between"
                backgroundColor="background"
                borderWidth={1}
                borderColor={providerDropdownOpen ? "accentBackground" : "borderColor"}
                onPress={() => {
                  setProviderDropdownOpen((v) => !v);
                  setModelDropdownOpen(false);
                }}
              >
                <XStack alignItems="center" gap={8} flex={1}>
                  <YStack
                    paddingHorizontal={6}
                    paddingVertical={2}
                    borderRadius={4}
                    borderWidth={1}
                    borderColor={getRegionBadgeMeta(activePreset.region, locale).color as `#${string}`}
                  >
                    <Text
                      fontSize={10}
                      fontWeight="700"
                      color={getRegionBadgeMeta(activePreset.region, locale).color as `#${string}`}
                    >
                      {getRegionBadgeMeta(activePreset.region, locale).label}
                    </Text>
                  </YStack>
                  <YStack flex={1} gap={2}>
                    <Text fontSize={14} fontWeight="700" color="color" numberOfLines={1}>
                      {isEn ? activePreset.labelEn : activePreset.label}
                    </Text>
                    <Text fontSize={11} color="color" opacity={0.65} numberOfLines={1}>
                      {activePreset.region === "custom"
                        ? tr(
                            "自定义兼容接口 / 本地 oMLX / Ollama",
                            "Custom OpenAI-Compatible / Local oMLX / Ollama",
                          )
                        : activePreset.defaultBaseUrl}
                    </Text>
                  </YStack>
                </XStack>
                <Text fontSize={14} color="color" opacity={0.75}>
                  {providerDropdownOpen ? "▲" : "▼"}
                </Text>
              </Button>

              {providerDropdownOpen ? (
                <YStack
                  padding={8}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="accentBackground"
                  backgroundColor="background"
                  gap={10}
                >
                  {(
                    [
                      {
                        region: "domestic" as const,
                        title: tr("国内热门大模型提供商", "Popular China Providers"),
                      },
                      {
                        region: "international" as const,
                        title: tr("海外热门大模型提供商", "Popular Global Providers"),
                      },
                      {
                        region: "custom" as const,
                        title: tr("自定义 / 本地模型接口", "Custom / Local Endpoints"),
                      },
                    ] as const
                  ).map((group) => {
                    const items = PROVIDER_CATALOG_LIST.filter(
                      (p) => p.region === group.region,
                    );
                    const badge = getRegionBadgeMeta(group.region, locale);
                    return (
                      <YStack key={group.region} gap={4}>
                        <Text
                          fontSize={11}
                          fontWeight="700"
                          color={badge.color as `#${string}`}
                          paddingHorizontal={6}
                        >
                          {group.title}
                        </Text>
                        {items.map((item) => {
                          const isSelected = form.catalogId === item.id;
                          return (
                            <Button
                              key={item.id}
                              paddingHorizontal={10}
                              paddingVertical={8}
                              height="auto"
                              justifyContent="space-between"
                              backgroundColor={
                                isSelected ? "backgroundHover" : "transparent"
                              }
                              borderWidth={1}
                              borderColor={
                                isSelected ? "accentBackground" : "transparent"
                              }
                              onPress={() => handleSelectCatalog(item.id)}
                            >
                              <YStack flex={1} gap={2} alignItems="flex-start">
                                <Text
                                  fontSize={13}
                                  fontWeight={isSelected ? "700" : "500"}
                                  color="color"
                                >
                                  {isEn ? item.labelEn : item.label}
                                </Text>
                                <Text fontSize={10} color="color" opacity={0.6} numberOfLines={1}>
                                  {item.defaultBaseUrl}
                                </Text>
                              </YStack>
                              {isSelected ? (
                                <Text fontSize={12} fontWeight="700" color="#38BDF8">
                                  ✓
                                </Text>
                              ) : null}
                            </Button>
                          );
                        })}
                      </YStack>
                    );
                  })}
                </YStack>
              ) : null}
            </YStack>

            {/* 2. Model Dropdown Selector */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                {tr(
                  "2. 选择模型（默认最新旗舰，支持下拉切换或自定义）",
                  "2. Select Model (Defaults to Latest Flagship)",
                )}
              </Text>
              <Button
                paddingHorizontal={12}
                paddingVertical={10}
                height="auto"
                justifyContent="space-between"
                backgroundColor="background"
                borderWidth={1}
                borderColor={modelDropdownOpen ? "accentBackground" : "borderColor"}
                onPress={() => {
                  setModelDropdownOpen((v) => !v);
                  setProviderDropdownOpen(false);
                }}
              >
                <YStack flex={1} gap={2} alignItems="flex-start">
                  <XStack alignItems="center" gap={6} flexWrap="wrap">
                    <Text fontSize={14} fontWeight="700" color="color">
                      {form.model.trim().length > 0
                        ? form.model
                        : tr("请选择或输入模型", "Select or enter model ID")}
                    </Text>
                    {selectedModelMeta?.tag ? (
                      <YStack
                        paddingHorizontal={6}
                        paddingVertical={2}
                        borderRadius={4}
                        backgroundColor="backgroundHover"
                        borderWidth={1}
                        borderColor="#38BDF8"
                      >
                        <Text fontSize={10} fontWeight="700" color="#38BDF8">
                          {isEn
                            ? (selectedModelMeta.tagEn ?? selectedModelMeta.tag)
                            : selectedModelMeta.tag}
                        </Text>
                      </YStack>
                    ) : (
                      <YStack
                        paddingHorizontal={6}
                        paddingVertical={2}
                        borderRadius={4}
                        backgroundColor="backgroundHover"
                        borderWidth={1}
                        borderColor="borderColor"
                      >
                        <Text fontSize={10} color="color" opacity={0.75}>
                          {tr("自定义", "Custom")}
                        </Text>
                      </YStack>
                    )}
                  </XStack>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {selectedModelMeta
                      ? isEn
                        ? selectedModelMeta.labelEn
                        : selectedModelMeta.label
                      : tr("自定义 Model ID", "Custom Model ID")}
                  </Text>
                </YStack>
                <Text fontSize={14} color="color" opacity={0.75}>
                  {modelDropdownOpen ? "▲" : "▼"}
                </Text>
              </Button>

              {modelDropdownOpen ? (
                <YStack
                  padding={8}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="accentBackground"
                  backgroundColor="background"
                  gap={4}
                >
                  {activePreset.models.map((m) => {
                    const isSelected = !customModelMode && form.model === m.id;
                    return (
                      <Button
                        key={m.id}
                        paddingHorizontal={10}
                        paddingVertical={8}
                        height="auto"
                        justifyContent="space-between"
                        backgroundColor={isSelected ? "backgroundHover" : "transparent"}
                        borderWidth={1}
                        borderColor={isSelected ? "accentBackground" : "transparent"}
                        onPress={() => handleSelectModel(m.id)}
                      >
                        <YStack flex={1} gap={2} alignItems="flex-start">
                          <XStack alignItems="center" gap={6} flexWrap="wrap">
                            <Text
                              fontSize={13}
                              fontWeight={isSelected ? "700" : "500"}
                              color="color"
                            >
                              {m.id}
                            </Text>
                            {m.tag ? (
                              <Text fontSize={10} fontWeight="700" color="#10B981">
                                {isEn ? (m.tagEn ?? m.tag) : m.tag}
                              </Text>
                            ) : null}
                          </XStack>
                          <Text fontSize={11} color="color" opacity={0.65}>
                            {isEn ? m.labelEn : m.label}
                          </Text>
                        </YStack>
                        {isSelected ? (
                          <Text fontSize={12} fontWeight="700" color="#38BDF8">
                            ✓
                          </Text>
                        ) : null}
                      </Button>
                    );
                  })}

                  <Button
                    paddingHorizontal={10}
                    paddingVertical={8}
                    height="auto"
                    justifyContent="flex-start"
                    backgroundColor={customModelMode ? "backgroundHover" : "transparent"}
                    borderTopWidth={1}
                    borderTopColor="borderColor"
                    onPress={() => {
                      setCustomModelMode(true);
                      setModelDropdownOpen(false);
                    }}
                  >
                    <Text fontSize={12} fontWeight="600" color="#38BDF8">
                      {tr(
                        "✎ 手动输入自定义 Model ID（如方舟 Endpoint ID / 本地模型）",
                        "✎ Enter Custom Model ID (e.g. Ark Endpoint ID / Local Model)",
                      )}
                    </Text>
                  </Button>
                </YStack>
              ) : null}

              {customModelMode ? (
                <Input
                  value={form.model}
                  onChangeText={(text) =>
                    setForm((prev) => ({
                      ...prev,
                      model: text,
                      displayName:
                        prev.editingId !== undefined
                          ? prev.displayName
                          : `${activePreset.shortLabel} (${text.trim() || "custom"})`,
                    }))
                  }
                  placeholder={
                    activePreset.models[0]?.id ??
                    tr("输入自定义 Model ID", "Enter custom Model ID")
                  }
                  placeholderTextColor="placeholderColor"
                  autoCapitalize="none"
                  autoCorrect={false}
                  backgroundColor="background"
                  borderColor="borderColor"
                  color="color"
                />
              ) : null}
            </YStack>

            {/* 3. API Key (Only field required for preset providers!) */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                {tr("3. 填入 API Key（sk）", "3. Enter API Key (sk)")}
                {editingSecretStatus?.hasApiKey
                  ? tr("（当前已保存，留空则保持不变）", " (Saved; leave blank to keep)")
                  : tr("（必填，仅存本机）", " (Required, local only)")}
              </Text>
              <Input
                ref={apiKeyInputRef as never}
                value={form.apiKey}
                onChangeText={(text) =>
                  setForm((prev) => ({ ...prev, apiKey: text }))
                }
                placeholder={
                  editingSecretStatus?.hasApiKey
                    ? tr("••••••••（输入新密钥可覆盖）", "•••••••• (enter new key to replace)")
                    : isEn
                      ? activePreset.apiKeyPlaceholderEn
                      : activePreset.apiKeyPlaceholder
                }
                placeholderTextColor="placeholderColor"
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                backgroundColor="background"
                borderColor="borderColor"
                color="color"
              />
            </YStack>

            {/* 4. Base URL (Auto-filled from selected provider, editable anytime) */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                {tr(
                  "API Base URL（已自动填充官方地址，按需可修改）",
                  "API Base URL (Auto-filled official URL, editable)",
                )}
              </Text>
              <Input
                value={form.baseUrl}
                onChangeText={(text) =>
                  setForm((prev) => ({ ...prev, baseUrl: text }))
                }
                placeholder={activePreset.defaultBaseUrl}
                placeholderTextColor="placeholderColor"
                autoCapitalize="none"
                autoCorrect={false}
                backgroundColor="background"
                borderColor="borderColor"
                color="color"
              />
            </YStack>

            {/* Inline Official CORS Proxy Notice when auto-enabled on Web */}
            {isWeb && form.connectionMode === "cors_proxy" && !showAdvanced ? (
              <YStack
                padding={12}
                borderRadius={10}
                borderWidth={1}
                borderColor={form.proxyTrustAcknowledged ? "#10B981" : "#F59E0B"}
                backgroundColor="background"
                gap={8}
              >
                <Text fontSize={12} fontWeight="600" color="color">
                  {tr(
                    `已自动启用 Web CORS 代理：${form.proxyBaseUrl || DEFAULT_PUBLIC_CORS_PROXY_URL}（路由：${form.proxyRouteId || "-"}）`,
                    `Web CORS Proxy enabled: ${form.proxyBaseUrl || DEFAULT_PUBLIC_CORS_PROXY_URL} (route: ${form.proxyRouteId || "-"})`,
                  )}
                </Text>
                <Text fontSize={11} color="color" opacity={0.75}>
                  {tr(
                    "该厂商接口在浏览器端存在 CORS 限制，请求将通过 AIQMeter 官方 Cloudflare Worker 无状态转发（不记录或存储 Key）。如需更改代理地址，请展开下方“高级配置”。",
                    "This provider restricts direct browser CORS requests. Requests are forwarded statelessly through the AIQMeter Cloudflare Worker (no key logging or storage). Expand Advanced below to customize.",
                  )}
                </Text>
                <Button
                  paddingHorizontal={10}
                  paddingVertical={8}
                  height="auto"
                  justifyContent="flex-start"
                  backgroundColor="backgroundHover"
                  borderWidth={1}
                  borderColor={
                    form.proxyTrustAcknowledged ? "#10B981" : "#F59E0B"
                  }
                  onPress={() =>
                    setForm((prev) => {
                      const next = !prev.proxyTrustAcknowledged;
                      return {
                        ...prev,
                        proxyTrustAcknowledged: next,
                        ...(next
                          ? {
                              proxyTrustAcknowledgedAt:
                                prev.proxyTrustAcknowledgedAt ??
                                runtime.clock.nowIso(),
                            }
                          : {}),
                      };
                    })
                  }
                >
                  <Text fontSize={12} fontWeight="600" color="color">
                    {form.proxyTrustAcknowledged ? "☑ " : "☐ "}
                    {tr(
                      "我理解并信任该代理仅用于转发上游请求",
                      "I understand and trust this proxy to forward upstream requests",
                    )}
                  </Text>
                </Button>
              </YStack>
            ) : null}

            {/* Collapsible Advanced Settings */}
            <XStack
              paddingHorizontal={12}
              paddingVertical={10}
              borderRadius={10}
              alignItems="center"
              justifyContent="space-between"
              gap={10}
              backgroundColor="background"
              borderWidth={1}
              borderColor="borderColor"
              cursor="pointer"
              onPress={() => setShowAdvanced((v) => !v)}
            >
              <Text
                flex={1}
                fontSize={12}
                fontWeight="600"
                color="color"
                opacity={0.85}
              >
                {tr(
                  "高级配置（名称 / 超时 / Organization / Web 代理）",
                  "Advanced (Display Name / Timeout / Org / Web CORS Proxy)",
                )}
              </Text>
              <Text
                fontSize={12}
                fontWeight="600"
                color="color"
                opacity={0.7}
                flexShrink={0}
              >
                {showAdvanced ? tr("收起 ▲", "Hide ▲") : tr("展开 ▼", "Show ▼")}
              </Text>
            </XStack>

            {showAdvanced ? (
              <YStack gap={12}>
                {/* Display Name */}
                <YStack gap={6}>
                  <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                    {tr("配置名称", "Display Name")}
                  </Text>
                  <Input
                    value={form.displayName}
                    onChangeText={(text) =>
                      setForm((prev) => ({ ...prev, displayName: text }))
                    }
                    placeholder={tr("例如：DeepSeek 主力", "e.g. DeepSeek Main")}
                    placeholderTextColor="placeholderColor"
                    backgroundColor="background"
                    borderColor="borderColor"
                    color="color"
                  />
                </YStack>

            {/* Optional Organization + Timeout */}
            <XStack gap={10} flexDirection={isWide ? "row" : "column"}>
              {activePreset.supportsOrganization ? (
                <YStack flex={isWide ? 1 : undefined} width={isWide ? undefined : "100%"} gap={6}>
                  <Text
                    fontSize={12}
                    fontWeight="600"
                    color="color"
                    opacity={0.75}
                  >
                    {tr("Organization（可选）", "Organization (Optional)")}
                  </Text>
                  <Input
                    value={form.organization}
                    onChangeText={(text) =>
                      setForm((prev) => ({ ...prev, organization: text }))
                    }
                    placeholder="org-..."
                    placeholderTextColor="placeholderColor"
                    autoCapitalize="none"
                    autoCorrect={false}
                    backgroundColor="background"
                    borderColor="borderColor"
                    color="color"
                  />
                </YStack>
              ) : null}

              <YStack flex={isWide ? 1 : undefined} width={isWide ? undefined : "100%"} gap={6}>
                <Text
                  fontSize={12}
                  fontWeight="600"
                  color="color"
                  opacity={0.75}
                >
                  {tr("空闲超时 (ms)", "Idle Timeout (ms)")}
                </Text>
                <Input
                  value={form.requestTimeoutMs}
                  onChangeText={(text) =>
                    setForm((prev) => ({ ...prev, requestTimeoutMs: text }))
                  }
                  placeholder={String(getDefaultTimeoutMsForCatalog(form.catalogId))}
                  placeholderTextColor="placeholderColor"
                  keyboardType="numeric"
                  backgroundColor="background"
                  borderColor="borderColor"
                  color="color"
                />
              </YStack>
            </XStack>

            {/* Connection Route & Web CORS Proxy Section */}
            <YStack
              padding={12}
              borderRadius={10}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="background"
              gap={10}
            >
              <XStack justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={6}>
                <Text fontSize={13} fontWeight="700" color="color">
                  {tr("连接路由模式", "Connection Route")}
                  {isWeb ? tr("（Web CORS 代理可选）", " (CORS Proxy Optional)") : ""}
                </Text>
                <XStack gap={6}>
                  <Button
                    paddingHorizontal={10} paddingVertical={6}
                    backgroundColor={
                      form.connectionMode === "direct"
                        ? "accentBackground"
                        : "backgroundHover"
                    }
                    onPress={() =>
                      setForm((prev) => ({ ...prev, connectionMode: "direct" }))
                    }
                  >
                    <Text
                      fontSize={11}
                      fontWeight="600"
                      color={
                        form.connectionMode === "direct"
                          ? "accentColor"
                          : "color"
                      }
                    >
                      {tr("直连 (direct)", "Direct")}
                    </Text>
                  </Button>
                  <Button
                    paddingHorizontal={10} paddingVertical={6}
                    backgroundColor={
                      form.connectionMode === "cors_proxy"
                        ? "accentBackground"
                        : "backgroundHover"
                    }
                    onPress={() =>
                      setForm((prev) => ({
                        ...prev,
                        connectionMode: "cors_proxy",
                        proxyBaseUrl:
                          prev.proxyBaseUrl.trim().length > 0
                            ? prev.proxyBaseUrl
                            : DEFAULT_PUBLIC_CORS_PROXY_URL,
                        proxyRouteId:
                          prev.proxyRouteId.trim().length > 0
                            ? prev.proxyRouteId
                            : (activePreset.defaultProxyRouteId ?? ""),
                      }))
                    }
                  >
                    <Text
                      fontSize={11}
                      fontWeight="600"
                      color={
                        form.connectionMode === "cors_proxy"
                          ? "accentColor"
                          : "color"
                      }
                    >
                      {tr("CORS 代理 (cors_proxy)", "CORS Proxy")}
                    </Text>
                  </Button>
                </XStack>
              </XStack>

              {form.connectionMode === "cors_proxy" ? (
                <YStack gap={10}>
                  <Text fontSize={12} color="color" opacity={0.75}>
                    {tr(
                      "当浏览器直连上游 API 触发 CORS 拦截时，可通过您受信的 AIQMeter CORS Proxy v1（POST /v1/stream/:routeId）转发流式请求。",
                      "When browser direct requests hit CORS restrictions, route streaming calls through your trusted AIQMeter CORS Proxy v1 (POST /v1/stream/:routeId).",
                    )}
                  </Text>

                  <YStack gap={4}>
                    <Text fontSize={12} color="color" opacity={0.8}>
                      {tr("Proxy Base URL（HTTPS 或本地回环）", "Proxy Base URL (HTTPS or localhost)")}
                    </Text>
                    <Input
                      value={form.proxyBaseUrl}
                      onChangeText={(text) =>
                        setForm((prev) => ({ ...prev, proxyBaseUrl: text }))
                      }
                      placeholder={DEFAULT_PUBLIC_CORS_PROXY_URL}
                      placeholderTextColor="placeholderColor"
                      autoCapitalize="none"
                      autoCorrect={false}
                      backgroundColor="backgroundHover"
                      borderColor="borderColor"
                      color="color"
                    />
                  </YStack>

                  <XStack gap={8} flexDirection={isWide ? "row" : "column"}>
                    <YStack flex={isWide ? 1 : undefined} width={isWide ? undefined : "100%"} gap={4}>
                      <Text fontSize={12} color="color" opacity={0.8}>
                        Route ID
                      </Text>
                      <Input
                        value={form.proxyRouteId}
                        onChangeText={(text) =>
                          setForm((prev) => ({ ...prev, proxyRouteId: text }))
                        }
                        placeholder={activePreset.defaultProxyRouteId ?? "openai-chat"}
                        placeholderTextColor="placeholderColor"
                        autoCapitalize="none"
                        autoCorrect={false}
                        backgroundColor="backgroundHover"
                        borderColor="borderColor"
                        color="color"
                      />
                    </YStack>

                    <YStack flex={isWide ? 1 : undefined} width={isWide ? undefined : "100%"} gap={4}>
                      <Text fontSize={12} color="color" opacity={0.8}>
                        {tr("Target Origin（上游 Origin）", "Target Origin (Upstream)")}
                      </Text>
                      <Input
                        value={form.proxyTargetOrigin}
                        onChangeText={(text) =>
                          setForm((prev) => ({
                            ...prev,
                            proxyTargetOrigin: text,
                          }))
                        }
                        placeholder={activePreset.defaultBaseUrl}
                        placeholderTextColor="placeholderColor"
                        autoCapitalize="none"
                        autoCorrect={false}
                        backgroundColor="backgroundHover"
                        borderColor="borderColor"
                        color="color"
                      />
                    </YStack>
                  </XStack>

                  <YStack gap={4}>
                    <Text fontSize={12} color="color" opacity={0.8}>
                      {tr("Proxy Token（可选", "Proxy Token (Optional")}
                      {editingSecretStatus?.hasProxyToken
                        ? tr("，当前已保存", ", saved")
                        : ""}
                      {tr("）", ")")}
                    </Text>
                    <Input
                      value={form.proxyToken}
                      onChangeText={(text) =>
                        setForm((prev) => ({
                          ...prev,
                          proxyToken: text,
                          clearProxyToken: false,
                        }))
                      }
                      placeholder="X-AIQMeter-Proxy-Token"
                      placeholderTextColor="placeholderColor"
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      backgroundColor="backgroundHover"
                      borderColor="borderColor"
                      color="color"
                    />
                  </YStack>

                  {/* Explicit Trust Acknowledgement Checkbox */}
                  <Button
                    paddingHorizontal={12} paddingVertical={8}
                    justifyContent="flex-start"
                    backgroundColor="backgroundHover"
                    borderWidth={1}
                    borderColor={
                      form.proxyTrustAcknowledged ? "#10B981" : "#F59E0B"
                    }
                    onPress={() =>
                      setForm((prev) => {
                        const nextChecked = !prev.proxyTrustAcknowledged;
                        return {
                          ...prev,
                          proxyTrustAcknowledged: nextChecked,
                          ...(nextChecked
                            ? {
                                proxyTrustAcknowledgedAt:
                                  prev.proxyTrustAcknowledgedAt ??
                                  runtime.clock.nowIso(),
                              }
                            : {}),
                        };
                      })
                    }
                  >
                    <Text fontSize={12} color="color">
                      {form.proxyTrustAcknowledged ? "[✓] " : "[ ] "}
                      {tr(
                        "我理解并信任该代理将转发上游 API Key",
                        "I understand and trust this proxy to forward my upstream API key",
                      )}
                    </Text>
                  </Button>
                </YStack>
              ) : (
                <Text fontSize={12} color="color" opacity={0.7}>
                  {tr(
                    "直连模式：请求直接发往目标模型服务商端点，无中间代理。",
                    "Direct mode: requests go straight to the provider endpoint with no intermediary.",
                  )}
                </Text>
              )}
            </YStack>
              </YStack>
            ) : null}

            {/* Validation Error / Notice */}
            {formError ? (
              <YStack
                padding={10}
                borderRadius={8}
                borderWidth={1}
                borderColor="#EF4444"
                backgroundColor="background"
              >
                <Text fontSize={12} color="#F87171">
                  {formError}
                </Text>
              </YStack>
            ) : null}

            {formNotice ? (
              <YStack
                padding={10}
                borderRadius={8}
                borderWidth={1}
                borderColor="#10B981"
                backgroundColor="background"
              >
                <Text fontSize={12} color="#34D399">
                  {formNotice}
                </Text>
              </YStack>
            ) : null}

            {/* Submit Buttons */}
            <XStack gap={10} flexWrap="wrap">
              <Button
                flex={1}
                minWidth={160}
                backgroundColor="accentBackground"
                disabled={saving}
                onPress={() => void handleSave(true)}
              >
                <Text fontSize={14} fontWeight="700" color="accentColor">
                  {saving
                    ? tr("保存中...", "Saving...")
                    : form.editingId !== undefined
                      ? tr("保存并测试连通性", "Save & Test")
                      : tr("保存并一键测试", "Save & Quick Test")}
                </Text>
              </Button>
              <Button
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
                disabled={saving}
                onPress={() => void handleSave(false)}
              >
                <Text fontSize={13} fontWeight="600" color="color">
                  {tr("仅保存", "Save Only")}
                </Text>
              </Button>
            </XStack>
          </YStack>

          {/* Right Column: Configured Providers + Local Runtime Reserved Card */}
          <YStack
            flex={isWide ? 7 : undefined}
            width={isWide ? undefined : "100%"}
            gap={14}
          >
            <XStack justifyContent="space-between" alignItems="center">
              <Text fontSize={17} fontWeight="700" color="color">
                {tr("已配置的模型接口", "Configured Providers")} ({providers.length})
              </Text>
              <Button
                paddingHorizontal={10} paddingVertical={6}
                backgroundColor="backgroundHover"
                borderWidth={1}
                borderColor="borderColor"
                onPress={() => void refreshProviders()}
              >
                <Text fontSize={12} color="color">
                  {tr("刷新列表", "Refresh")}
                </Text>
              </Button>
            </XStack>

            {loadingList ? (
              <YStack
                padding={20}
                borderRadius={14}
                borderWidth={1}
                borderColor="borderColor"
                backgroundColor="backgroundHover"
              >
                <Text fontSize={13} color="color" opacity={0.75}>
                  {tr("正在加载本地配置...", "Loading local providers...")}
                </Text>
              </YStack>
            ) : providers.length === 0 ? (
              <YStack
                padding={20}
                borderRadius={14}
                borderWidth={1}
                borderColor="borderColor"
                backgroundColor="backgroundHover"
                gap={6}
              >
                <Text fontSize={15} fontWeight="600" color="color">
                  {tr("尚未配置任何模型接口", "No Providers Configured Yet")}
                </Text>
                <Text fontSize={13} color="color" opacity={0.75}>
                  {tr(
                    "请在上方或左侧下拉选择服务商与模型，填入 API Key（sk）并保存，即可运行一键连通性测试。",
                    "Select a provider and model from the dropdowns, paste your API Key (sk), and save to run a connectivity check.",
                  )}
                </Text>
              </YStack>
            ) : (
              providers.map((provider) => {
                const secretStatus = secretStatuses[provider.id];
                const isTesting = Boolean(testingMap[provider.id]);
                const diag = diagnosticsMap[provider.id];
                const isConfirmingDelete = confirmDeleteId === provider.id;
                const endpoint = getProviderDisplayBaseUrl(provider);
                const connectionMode =
                  provider.kind === "local_runtime"
                    ? "local"
                    : provider.connection.mode;
                const catalogEntry =
                  PROVIDER_CATALOG[inferCatalogIdFromProvider(provider)];
                const vendorTag =
                  provider.kind === "local_runtime"
                    ? provider.runtime
                    : isEn
                      ? catalogEntry.shortLabelEn
                      : catalogEntry.shortLabel;

                return (
                  <YStack
                    key={provider.id}
                    padding={16}
                    borderRadius={14}
                    borderWidth={1}
                    borderColor="borderColor"
                    backgroundColor="backgroundHover"
                    gap={12}
                  >
                    {/* Card Header */}
                    <XStack
                      justifyContent="space-between"
                      alignItems="flex-start"
                      gap={8}
                      flexWrap="wrap"
                    >
                      <YStack gap={4} flex={1}>
                        <XStack gap={8} alignItems="center" flexWrap="wrap">
                          <Text fontSize={16} fontWeight="700" color="color">
                            {provider.displayName}
                          </Text>
                          <YStack
                            paddingHorizontal={8}
                            paddingVertical={2}
                            borderRadius={6}
                            backgroundColor="background"
                            borderWidth={1}
                            borderColor="borderColor"
                          >
                            <Text fontSize={11} fontWeight="600" color="color">
                              {vendorTag}
                            </Text>
                          </YStack>
                          <YStack
                            paddingHorizontal={8}
                            paddingVertical={2}
                            borderRadius={6}
                            backgroundColor="background"
                            borderWidth={1}
                            borderColor="borderColor"
                          >
                            <Text
                              fontSize={11}
                              color="color"
                              opacity={0.85}
                            >
                              {formatConnectionModeLabel(connectionMode, locale)}
                            </Text>
                          </YStack>
                        </XStack>

                        <Text fontSize={13} color="color" opacity={0.85}>
                          Model: {provider.model}
                        </Text>
                        <Text fontSize={12} color="color" opacity={0.65}>
                          Endpoint: {endpoint}
                        </Text>
                        {provider.kind !== "local_runtime" &&
                        provider.connection.mode === "cors_proxy" ? (
                          <Text fontSize={12} color="color" opacity={0.65}>
                            Proxy: {provider.connection.proxyBaseUrl} (route:{" "}
                            {provider.connection.routeId})
                          </Text>
                        ) : null}
                      </YStack>

                      {/* Secret Status Pill */}
                      <YStack
                        paddingHorizontal={10}
                        paddingVertical={4}
                        borderRadius={8}
                        borderWidth={1}
                        borderColor={
                          secretStatus?.hasApiKey ? "#10B981" : "#F59E0B"
                        }
                        backgroundColor="background"
                      >
                        <Text
                          fontSize={11}
                          fontWeight="600"
                          color={
                            secretStatus?.hasApiKey ? "#34D399" : "#FBBF24"
                          }
                        >
                          {secretStatus?.hasApiKey
                            ? isWeb
                              ? tr("内存密钥就绪", "Memory Key Ready")
                              : tr("SecureStore 就绪", "SecureStore Ready")
                            : isWeb
                              ? tr("未填密钥（刷新已清空）", "No Key (Cleared on Refresh)")
                              : tr("缺少 API Key", "Missing API Key")}
                        </Text>
                      </YStack>
                    </XStack>

                    {/* Action Row */}
                    <XStack gap={8} flexWrap="wrap">
                      <Button
                        paddingHorizontal={12} paddingVertical={8}
                        backgroundColor="accentBackground"
                        disabled={isTesting}
                        onPress={() => void handleTestConnectivity(provider.id)}
                      >
                        <Text
                          fontSize={12}
                          fontWeight="700"
                          color="accentColor"
                        >
                          {isTesting
                            ? tr("连通性测试中...", "Testing...")
                            : tr("一键连通性测试", "Test Connectivity")}
                        </Text>
                      </Button>

                      <Button
                        paddingHorizontal={12} paddingVertical={8}
                        backgroundColor="background"
                        borderWidth={1}
                        borderColor={
                          !secretStatus?.hasApiKey ? "#F59E0B" : "borderColor"
                        }
                        onPress={() =>
                          handleEditProvider(provider, {
                            focusApiKey: !secretStatus?.hasApiKey,
                          })
                        }
                      >
                        <Text
                          fontSize={12}
                          fontWeight={!secretStatus?.hasApiKey ? "700" : "400"}
                          color={!secretStatus?.hasApiKey ? "#FBBF24" : "color"}
                        >
                          {!secretStatus?.hasApiKey
                            ? tr("补填 API Key", "Re-enter API Key")
                            : tr("编辑", "Edit")}
                        </Text>
                      </Button>

                      <Button
                        paddingHorizontal={12} paddingVertical={8}
                        backgroundColor="background"
                        borderWidth={1}
                        borderColor={
                          isConfirmingDelete ? "#EF4444" : "borderColor"
                        }
                        onPress={() => void handleDeleteProvider(provider.id)}
                      >
                        <Text
                          fontSize={12}
                          color={isConfirmingDelete ? "#F87171" : "color"}
                        >
                          {isConfirmingDelete
                            ? tr("确认删除？", "Confirm Delete?")
                            : tr("删除", "Delete")}
                        </Text>
                      </Button>
                    </XStack>

                    {/* Structured Connectivity Result */}
                    {diag ? (
                      <YStack
                        padding={12}
                        borderRadius={10}
                        borderWidth={1}
                        borderColor={diag.ok ? "#10B981" : "#EF4444"}
                        backgroundColor="background"
                        gap={6}
                      >
                        <XStack
                          justifyContent="space-between"
                          alignItems="center"
                          flexWrap="wrap"
                          gap={6}
                        >
                          <Text
                            fontSize={13}
                            fontWeight="700"
                            color={diag.ok ? "#34D399" : "#F87171"}
                          >
                            {diag.headline}
                          </Text>
                          <Text fontSize={11} color="color" opacity={0.7}>
                            {formatConnectionModeLabel(diag.connectionMode, locale)}
                          </Text>
                        </XStack>

                        {diag.ok ? (
                          <XStack gap={12} flexWrap="wrap">
                            <Text fontSize={12} color="color">
                              TTFT:{" "}
                              {diag.timeToFirstTokenMs !== undefined
                                ? `${Math.round(diag.timeToFirstTokenMs)} ms`
                                : "N/A"}
                            </Text>
                            <Text fontSize={12} color="color">
                              {tr("总延迟", "Total Latency")}: {Math.round(diag.totalLatencyMs)} ms
                            </Text>
                            {diag.httpStatus !== undefined ? (
                              <Text fontSize={12} color="color">
                                HTTP: {diag.httpStatus}
                              </Text>
                            ) : null}
                            {diag.tokenCountSource !== undefined ? (
                              <Text fontSize={12} color="color">
                                Token:{" "}
                                {formatTokenSourceLabel(diag.tokenCountSource, locale)}
                              </Text>
                            ) : null}
                          </XStack>
                        ) : (
                          <YStack gap={4}>
                            <Text fontSize={12} color="color" opacity={0.9}>
                              {diag.details}
                            </Text>
                            {diag.troubleshootingHint ? (
                              <Text fontSize={12} color="#FBBF24">
                                {tr("排障建议：", "Hint: ")}
                                {diag.troubleshootingHint}
                              </Text>
                            ) : null}
                          </YStack>
                        )}
                      </YStack>
                    ) : null}
                  </YStack>
                );
              })
            )}
          </YStack>
        </XStack>
      </YStack>
    </ScrollView>
  );
}
