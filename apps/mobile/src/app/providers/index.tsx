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
  listProviders,
  PROVIDER_PRESET_LIST,
  PROVIDER_PRESETS,
  saveProvider,
  testProviderConnectivity,
  useCoreRuntime,
  type ConfigurableProviderKind,
  type ConnectivityDiagnostics,
  type ProviderSecretStatus,
} from "@/services";

interface ProviderFormState {
  readonly editingId?: ProviderId;
  readonly presetKind: ConfigurableProviderKind;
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

function createInitialFormState(
  presetKind: ConfigurableProviderKind = "openai",
  defaultProxy?: { readonly proxyBaseUrl: string; readonly routeId: string },
): ProviderFormState {
  const meta = PROVIDER_PRESETS[presetKind];
  return {
    presetKind,
    displayName: `${meta.shortLabel} (${meta.defaultModels[0] ?? "default"})`,
    model: meta.defaultModels[0] ?? "",
    baseUrl: meta.requiresCustomBaseUrl ? "" : "",
    organization: "",
    requestTimeoutMs: "30000",
    apiKey: "",
    connectionMode: "direct",
    proxyBaseUrl: defaultProxy?.proxyBaseUrl ?? "",
    proxyRouteId: defaultProxy?.routeId ?? "",
    proxyTargetOrigin: meta.defaultBaseUrl,
    proxyToken: "",
    clearProxyToken: false,
    proxyTrustAcknowledged: false,
  };
}

function providerToFormState(provider: Provider): ProviderFormState {
  if (provider.kind === "local_runtime") {
    return createInitialFormState("openai");
  }
  const presetKind: ConfigurableProviderKind =
    provider.kind === "openai_compatible" ? "openai_compatible" : provider.vendor;
  const baseUrl =
    provider.kind === "openai_compatible"
      ? provider.baseUrl
      : (provider.baseUrl ?? "");
  const organization =
    provider.kind === "openai_compatible"
      ? (provider.organization ??
        provider.nonSecretHeaders?.["OpenAI-Organization"] ??
        "")
      : (provider.nonSecretHeaders?.["OpenAI-Organization"] ?? "");

  const isProxy = provider.connection.mode === "cors_proxy";

  return {
    editingId: provider.id,
    presetKind,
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

  const activePreset = PROVIDER_PRESETS[form.presetKind];

  const handleSelectPreset = (kind: ConfigurableProviderKind) => {
    const meta = PROVIDER_PRESETS[kind];
    setFormError(null);
    setFormNotice(null);
    setForm((prev) => ({
      ...prev,
      presetKind: kind,
      displayName:
        prev.editingId !== undefined
          ? prev.displayName
          : `${meta.shortLabel} (${meta.defaultModels[0] ?? "default"})`,
      model: meta.defaultModels[0] ?? "",
      baseUrl: meta.requiresCustomBaseUrl ? prev.baseUrl : "",
      proxyTargetOrigin: meta.defaultBaseUrl,
    }));
  };

  const handleResetForm = async () => {
    setFormError(null);
    setFormNotice(null);
    const defaultProxy = await runtime.prefs.getDefaultCorsProxy();
    setForm(createInitialFormState("openai", defaultProxy));
  };

  const handleEditProvider = (provider: Provider) => {
    setFormError(null);
    setFormNotice(null);
    setConfirmDeleteId(null);
    setForm(providerToFormState(provider));
  };

  const handleSave = async () => {
    setFormError(null);
    setFormNotice(null);
    setSaving(true);

    try {
      const parsedTimeout = Number(form.requestTimeoutMs.trim());
      const trustAt: IsoDateTime | undefined =
        form.connectionMode === "cors_proxy" && form.proxyTrustAcknowledged
          ? (form.proxyTrustAcknowledgedAt ?? runtime.clock.nowIso())
          : undefined;

      const result = await saveProvider(runtime, {
        ...(form.editingId !== undefined ? { existingId: form.editingId } : {}),
        presetKind: form.presetKind,
        displayName: form.displayName,
        model: form.model,
        ...(form.baseUrl.trim().length > 0 ? { baseUrl: form.baseUrl } : {}),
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
        form.editingId !== undefined
          ? `已更新配置「${result.provider.displayName}」。`
          : `已新增配置「${result.provider.displayName}」，可点击卡片中的“一键连通性测试”验证。`,
      );
      const defaultProxy = await runtime.prefs.getDefaultCorsProxy();
      setForm(createInitialFormState(form.presetKind, defaultProxy));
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
            管理 OpenAI、Anthropic Claude、Google Gemini、DeepSeek 及自定义
            OpenAI-Compatible 接口，并执行低成本 8-token 流式一键连通性验证。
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

            {/* Vendor Preset Selector */}
            <YStack gap={8}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                服务商协议类型
              </Text>
              <XStack gap={8} flexWrap="wrap">
                {PROVIDER_PRESET_LIST.map((preset) => {
                  const selected = form.presetKind === preset.id;
                  return (
                    <Button
                      key={preset.id}
                      paddingHorizontal={12} paddingVertical={8}
                      backgroundColor={
                        selected ? "accentBackground" : "background"
                      }
                      borderWidth={1}
                      borderColor={selected ? "accentBackground" : "borderColor"}
                      onPress={() => handleSelectPreset(preset.id)}
                    >
                      <Text
                        fontSize={12}
                        fontWeight="600"
                        color={selected ? "accentColor" : "color"}
                      >
                        {preset.label}
                      </Text>
                    </Button>
                  );
                })}
              </XStack>
            </YStack>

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
                placeholder="例如：OpenAI Production"
                backgroundColor="background"
                borderColor="borderColor"
                color="color"
              />
            </YStack>

            {/* Model Name + Quick Presets */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                Model Name（支持自由输入或点击下方预设）
              </Text>
              <Input
                value={form.model}
                onChangeText={(text) =>
                  setForm((prev) => ({ ...prev, model: text }))
                }
                placeholder={activePreset.defaultModels[0] ?? "model-id"}
                autoCapitalize="none"
                autoCorrect={false}
                backgroundColor="background"
                borderColor="borderColor"
                color="color"
              />
              <XStack gap={6} flexWrap="wrap">
                {activePreset.defaultModels.map((modelId) => (
                  <Button
                    key={modelId}
                    paddingHorizontal={10} paddingVertical={6}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor={
                      form.model === modelId ? "accentBackground" : "borderColor"
                    }
                    onPress={() =>
                      setForm((prev) => ({
                        ...prev,
                        model: modelId,
                        displayName:
                          prev.editingId !== undefined
                            ? prev.displayName
                            : `${activePreset.shortLabel} (${modelId})`,
                      }))
                    }
                  >
                    <Text fontSize={11} color="color">
                      {modelId}
                    </Text>
                  </Button>
                ))}
              </XStack>
            </YStack>

            {/* Base URL */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                {activePreset.requiresCustomBaseUrl
                  ? "Base URL（必填，HTTPS 或本地回环地址）"
                  : `自定义 Base URL（可选，默认 ${activePreset.defaultBaseUrl}）`}
              </Text>
              <Input
                value={form.baseUrl}
                onChangeText={(text) =>
                  setForm((prev) => ({ ...prev, baseUrl: text }))
                }
                placeholder={activePreset.defaultBaseUrl}
                autoCapitalize="none"
                autoCorrect={false}
                backgroundColor="background"
                borderColor="borderColor"
                color="color"
              />
            </YStack>

            {/* API Key */}
            <YStack gap={6}>
              <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
                API Key
                {editingSecretStatus?.hasApiKey
                  ? "（当前已保存，留空则保持不变）"
                  : "（必填）"}
              </Text>
              <Input
                value={form.apiKey}
                onChangeText={(text) =>
                  setForm((prev) => ({ ...prev, apiKey: text }))
                }
                placeholder={
                  editingSecretStatus?.hasApiKey
                    ? "••••••••（输入新密钥可覆盖）"
                    : "sk-..."
                }
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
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

            {/* Submit Button */}
            <XStack gap={10}>
              <Button
                flex={1}
                backgroundColor="accentBackground"
                disabled={saving}
                onPress={() => void handleSave()}
              >
                <Text fontSize={14} fontWeight="700" color="accentColor">
                  {saving
                    ? "保存中..."
                    : form.editingId !== undefined
                      ? "保存修改"
                      : "添加模型配置"}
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
                  provider.kind === "cloud"
                    ? PROVIDER_PRESETS[provider.vendor].shortLabel
                    : provider.kind === "openai_compatible"
                      ? "OpenAI-Compatible"
                      : provider.runtime;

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

            {/* Reserved Card: On-Device Local Runtime (llama.rn / ExecuTorch) */}
            <YStack
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="backgroundHover"
              opacity={0.82}
              gap={8}
            >
              <XStack
                justifyContent="space-between"
                alignItems="center"
                flexWrap="wrap"
                gap={8}
              >
                <Text fontSize={15} fontWeight="700" color="color">
                  端侧本地模型运行时（llama.rn / ExecuTorch）
                </Text>
                <YStack
                  paddingHorizontal={8}
                  paddingVertical={3}
                  borderRadius={6}
                  backgroundColor="background"
                  borderWidth={1}
                  borderColor="borderColor"
                >
                  <Text fontSize={11} fontWeight="600" color="color">
                    架构接口已就绪，MVP 后续版本开放
                  </Text>
                </YStack>
              </XStack>
              <Text fontSize={12} color="color" opacity={0.75}>
                @aiqmeter/core 已预留 LocalRuntimeProvider 与 LocalRuntimePort
                流式契约，后续版本将支持在 iOS / Android 端侧直接加载 GGUF /
                ExecuTorch 模型并进行离线 AIQ 与速度评测。
              </Text>
            </YStack>
          </YStack>
        </XStack>
      </YStack>
    </ScrollView>
  );
}
