import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Button, Input, ScrollView, Text, XStack, YStack, useMedia } from "tamagui";
import type { IsoDateTime, Provider, ProviderId } from "@aiqmeter/core";
import {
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

function getRegionBadgeMeta(region: ProviderRegion): {
  readonly label: string;
  readonly color: string;
} {
  switch (region) {
    case "domestic":
      return { label: "国内", color: "#10B981" };
    case "international":
      return { label: "海外", color: "#38BDF8" };
    case "custom":
      return { label: "自定义", color: "#A855F7" };
  }
}

function createInitialFormState(
  catalogId: ProviderCatalogId = "openai",
  defaultProxy?: { readonly proxyBaseUrl: string; readonly routeId: string },
): ProviderFormState {
  const entry = PROVIDER_CATALOG[catalogId];
  const firstModel = entry.models[0]?.id ?? "";
  return {
    catalogId,
    displayName: `${entry.shortLabel} (${firstModel || "default"})`,
    model: firstModel,
    baseUrl: entry.region === "custom" ? "" : entry.defaultBaseUrl,
    organization: "",
    requestTimeoutMs: "30000",
    apiKey: "",
    connectionMode: "direct",
    proxyBaseUrl: defaultProxy?.proxyBaseUrl ?? "",
    proxyRouteId: defaultProxy?.routeId ?? "",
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
  const media = useMedia();
  const isWide = media.md || media.lg;
  const isWeb = Platform.OS === "web";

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
    setForm((prev) => ({
      ...prev,
      catalogId,
      displayName:
        prev.editingId !== undefined
          ? prev.displayName
          : `${entry.shortLabel} (${firstModel || "default"})`,
      model: firstModel,
      baseUrl: entry.region === "custom" ? "" : entry.defaultBaseUrl,
      proxyTargetOrigin: entry.defaultBaseUrl,
    }));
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

  const handleEditProvider = (provider: Provider) => {
    setFormError(null);
    setFormNotice(null);
    setConfirmDeleteId(null);
    setProviderDropdownOpen(false);
    setModelDropdownOpen(false);
    const nextForm = providerToFormState(provider);
    const entry = PROVIDER_CATALOG[nextForm.catalogId];
    const inList = entry.models.some((m) => m.id === nextForm.model);
    setCustomModelMode(!inList);
    setForm(nextForm);
  };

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

      const result = await saveProvider(runtime, {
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
            : 30000,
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
      });

      await refreshProviders();
      setFormNotice(
        autoTest
          ? `已保存「${result.provider.displayName}」，正在执行一键连通性测试...`
          : form.editingId !== undefined
            ? `已更新配置「${result.provider.displayName}」。`
            : `已新增配置「${result.provider.displayName}」，可点击卡片中的“一键连通性测试”验证。`,
      );
      const defaultProxy = await runtime.prefs.getDefaultCorsProxy();
      setForm(createInitialFormState(form.catalogId, defaultProxy));
      setCustomModelMode(form.catalogId === "openai_compatible");
      if (autoTest) {
        void handleTestConnectivity(result.provider.id);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存配置失败，请检查输入。");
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
      const diag = await testProviderConnectivity(runtime, providerId);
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
            模型与接口配置
          </Text>
          <Text fontSize={14} color="color" opacity={0.78}>
            内置国内外 12 家热门大模型提供商最新模型列表与官方 API 地址——下拉选择服务商与模型，只需填入 API Key（sk）即可一键测试与跑分。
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
              ? "Web 端密钥安全策略（仅当前页面内存）"
              : "移动端密钥安全策略（SecureStore 硬件级加密存储）"}
          </Text>
          <Text fontSize={12} color="color" opacity={0.85}>
            {isWeb
              ? "您的 API Key 与 Proxy Token 仅保存在当前浏览器页面的内存中，绝不写入 localStorage、sessionStorage、IndexedDB 或 URL；刷新页面后需重新输入。"
              : "您的 API Key 与 Proxy Token 经由 expo-secure-store（iOS Keychain / Android Keystore）加密保存，与运行历史数据库严格隔离，永不写入日志或导出报告。"}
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
                {form.editingId !== undefined ? "编辑模型配置" : "新增模型配置"}
              </Text>
              {form.editingId !== undefined ? (
                <Button paddingHorizontal={10} paddingVertical={6} onPress={() => void handleResetForm()}>
                  取消编辑
                </Button>
              ) : null}
            </XStack>

            {/* 1. Provider Dropdown Selector */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                1. 选择模型提供商（已内置官方 API 地址）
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
                    borderColor={getRegionBadgeMeta(activePreset.region).color as `#${string}`}
                  >
                    <Text
                      fontSize={10}
                      fontWeight="700"
                      color={getRegionBadgeMeta(activePreset.region).color as `#${string}`}
                    >
                      {getRegionBadgeMeta(activePreset.region).label}
                    </Text>
                  </YStack>
                  <YStack flex={1} gap={2}>
                    <Text fontSize={14} fontWeight="700" color="color" numberOfLines={1}>
                      {activePreset.label}
                    </Text>
                    <Text fontSize={11} color="color" opacity={0.65} numberOfLines={1}>
                      {activePreset.region === "custom"
                        ? "自定义兼容接口 / 本地 oMLX / Ollama"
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
                      { region: "domestic" as const, title: "国内热门大模型提供商" },
                      { region: "international" as const, title: "海外热门大模型提供商" },
                      { region: "custom" as const, title: "自定义 / 本地模型接口" },
                    ] as const
                  ).map((group) => {
                    const items = PROVIDER_CATALOG_LIST.filter(
                      (p) => p.region === group.region,
                    );
                    const badge = getRegionBadgeMeta(group.region);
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
                                  {item.label}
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
                2. 选择模型（默认最新旗舰，支持下拉切换或自定义）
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
                      {form.model.trim().length > 0 ? form.model : "请选择或输入模型"}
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
                          {selectedModelMeta.tag}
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
                          自定义
                        </Text>
                      </YStack>
                    )}
                  </XStack>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {selectedModelMeta?.label ?? "自定义 Model ID"}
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
                                {m.tag}
                              </Text>
                            ) : null}
                          </XStack>
                          <Text fontSize={11} color="color" opacity={0.65}>
                            {m.label}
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
                      ✎ 手动输入自定义 Model ID（如方舟 Endpoint ID / 本地模型）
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
                  placeholder={activePreset.models[0]?.id ?? "输入自定义 Model ID"}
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
                3. 填入 API Key（sk）
                {editingSecretStatus?.hasApiKey
                  ? "（当前已保存，留空则保持不变）"
                  : "（必填，仅存本机）"}
              </Text>
              <Input
                value={form.apiKey}
                onChangeText={(text) =>
                  setForm((prev) => ({ ...prev, apiKey: text }))
                }
                placeholder={
                  editingSecretStatus?.hasApiKey
                    ? "••••••••（输入新密钥可覆盖）"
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
                API Base URL（已自动填充官方地址，按需可修改）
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
                高级配置（名称 / 超时 / Organization / Web 代理）
              </Text>
              <Text
                fontSize={12}
                fontWeight="600"
                color="color"
                opacity={0.7}
                flexShrink={0}
              >
                {showAdvanced ? "收起 ▲" : "展开 ▼"}
              </Text>
            </XStack>

            {showAdvanced ? (
              <YStack gap={12}>
                {/* Display Name */}
                <YStack gap={6}>
                  <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                    配置名称
                  </Text>
                  <Input
                    value={form.displayName}
                    onChangeText={(text) =>
                      setForm((prev) => ({ ...prev, displayName: text }))
                    }
                    placeholder="例如：DeepSeek 主力"
                    placeholderTextColor="placeholderColor"
                    backgroundColor="background"
                    borderColor="borderColor"
                    color="color"
                  />
                </YStack>

            {/* Optional Organization + Timeout */}
            <XStack gap={10} flexDirection={isWide ? "row" : "column"}>
              {activePreset.supportsOrganization ? (
                <YStack flex={1} gap={6}>
                  <Text
                    fontSize={12}
                    fontWeight="600"
                    color="color"
                    opacity={0.75}
                  >
                    Organization（可选）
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

              <YStack flex={1} gap={6}>
                <Text
                  fontSize={12}
                  fontWeight="600"
                  color="color"
                  opacity={0.75}
                >
                  请求超时 (ms)
                </Text>
                <Input
                  value={form.requestTimeoutMs}
                  onChangeText={(text) =>
                    setForm((prev) => ({ ...prev, requestTimeoutMs: text }))
                  }
                  placeholder="30000"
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
              <XStack justifyContent="space-between" alignItems="center">
                <Text fontSize={13} fontWeight="700" color="color">
                  连接路由模式{isWeb ? "（Web CORS 代理可选）" : ""}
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
                      直连 (direct)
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
                      CORS 代理 (cors_proxy)
                    </Text>
                  </Button>
                </XStack>
              </XStack>

              {form.connectionMode === "cors_proxy" ? (
                <YStack gap={10}>
                  <Text fontSize={12} color="color" opacity={0.75}>
                    当浏览器直连上游 API 触发 CORS 拦截时，可通过您受信的
                    AIQMeter CORS Proxy v1（POST /v1/stream/:routeId）转发流式请求。
                  </Text>

                  <YStack gap={4}>
                    <Text fontSize={12} color="color" opacity={0.8}>
                      Proxy Base URL（HTTPS 或本地回环）
                    </Text>
                    <Input
                      value={form.proxyBaseUrl}
                      onChangeText={(text) =>
                        setForm((prev) => ({ ...prev, proxyBaseUrl: text }))
                      }
                      placeholder="https://proxy.example.com 或 http://localhost:8787"
                      placeholderTextColor="placeholderColor"
                      autoCapitalize="none"
                      autoCorrect={false}
                      backgroundColor="backgroundHover"
                      borderColor="borderColor"
                      color="color"
                    />
                  </YStack>

                  <XStack gap={8} flexDirection={isWide ? "row" : "column"}>
                    <YStack flex={1} gap={4}>
                      <Text fontSize={12} color="color" opacity={0.8}>
                        Route ID
                      </Text>
                      <Input
                        value={form.proxyRouteId}
                        onChangeText={(text) =>
                          setForm((prev) => ({ ...prev, proxyRouteId: text }))
                        }
                        placeholder="openai-default"
                        placeholderTextColor="placeholderColor"
                        autoCapitalize="none"
                        autoCorrect={false}
                        backgroundColor="backgroundHover"
                        borderColor="borderColor"
                        color="color"
                      />
                    </YStack>

                    <YStack flex={1} gap={4}>
                      <Text fontSize={12} color="color" opacity={0.8}>
                        Target Origin（上游 Origin）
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
                      Proxy Token（可选
                      {editingSecretStatus?.hasProxyToken
                        ? "，当前已保存"
                        : ""}
                      ）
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
                      我理解并信任该代理将转发上游 API Key
                    </Text>
                  </Button>
                </YStack>
              ) : (
                <Text fontSize={12} color="color" opacity={0.7}>
                  直连模式：请求直接发往目标模型服务商端点，无中间代理。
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
                    ? "保存中..."
                    : form.editingId !== undefined
                      ? "保存并测试连通性"
                      : "保存并一键测试"}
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
                  仅保存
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
                已配置的模型接口 ({providers.length})
              </Text>
              <Button
                paddingHorizontal={10} paddingVertical={6}
                backgroundColor="backgroundHover"
                borderWidth={1}
                borderColor="borderColor"
                onPress={() => void refreshProviders()}
              >
                <Text fontSize={12} color="color">
                  刷新列表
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
                  正在加载本地配置...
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
                  尚未配置任何模型接口
                </Text>
                <Text fontSize={13} color="color" opacity={0.75}>
                  请在左侧表单选择服务商（OpenAI / Claude / Gemini / DeepSeek /
                  OpenAI-Compatible），填写 Model Name 与 API Key 后保存，即可运行一键连通性测试。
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
                const vendorTag =
                  provider.kind === "local_runtime"
                    ? provider.runtime
                    : PROVIDER_CATALOG[inferCatalogIdFromProvider(provider)]
                        .shortLabel;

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
                              {formatConnectionModeLabel(connectionMode)}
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
                              ? "内存密钥就绪"
                              : "SecureStore 就绪"
                            : isWeb
                              ? "未填密钥（刷新已清空）"
                              : "缺少 API Key"}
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
                          {isTesting ? "连通性测试中..." : "一键连通性测试"}
                        </Text>
                      </Button>

                      <Button
                        paddingHorizontal={12} paddingVertical={8}
                        backgroundColor="background"
                        borderWidth={1}
                        borderColor="borderColor"
                        onPress={() => handleEditProvider(provider)}
                      >
                        <Text fontSize={12} color="color">
                          编辑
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
                          {isConfirmingDelete ? "确认删除？" : "删除"}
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
                            {formatConnectionModeLabel(diag.connectionMode)}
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
                              总延迟: {Math.round(diag.totalLatencyMs)} ms
                            </Text>
                            {diag.httpStatus !== undefined ? (
                              <Text fontSize={12} color="color">
                                HTTP: {diag.httpStatus}
                              </Text>
                            ) : null}
                            {diag.tokenCountSource !== undefined ? (
                              <Text fontSize={12} color="color">
                                Token:{" "}
                                {formatTokenSourceLabel(diag.tokenCountSource)}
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
                                排障建议：{diag.troubleshootingHint}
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
