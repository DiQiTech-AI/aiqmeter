import { useCallback, useMemo, useState } from "react";
import { Linking } from "react-native";
import { Link, useFocusEffect, useRouter } from "expo-router";
import { Button, ScrollView, Text, XStack, YStack, useMedia } from "tamagui";
import type { RunResult } from "@aiqmeter/core";
import { getRunStatusMeta, useI18n } from "@/i18n";
import {
  clearDemoBenchmarkRuns,
  isDemoRunId,
  listProviders,
  loadDemoBenchmarkRuns,
  useCoreRuntime,
} from "@/services";
import { useThemeMode } from "./_layout";

const PRIVACY_POLICY_URL = "https://diqitech.ai/aiqmeter/privacy.html";

interface NavCardSpec {
  readonly href: "/providers" | "/benchmark" | "/reports" | "/compare";
  readonly badge: string;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly descZh: string;
  readonly descEn: string;
  readonly accent: string;
  readonly ctaZh: string;
  readonly ctaEn: string;
}

const NAV_CARDS: readonly NavCardSpec[] = [
  {
    href: "/providers",
    badge: "01 · CONFIG",
    titleZh: "模型与接口配置",
    titleEn: "Models & Providers",
    descZh:
      "内置国内外 12 家热门服务商官方 API 与最新模型下拉列表，本地密钥隔离与一键流式连通性诊断。",
    descEn:
      "12 built-in domestic & global providers with latest model dropdowns, local key isolation, and one-tap streaming diagnostics.",
    accent: "#38BDF8",
    ctaZh: "管理模型",
    ctaEn: "Manage Models",
  },
  {
    href: "/benchmark",
    badge: "02 · RUNNER",
    titleZh: "开始性能与智商跑分",
    titleEn: "Speed & AIQ Benchmark",
    descZh:
      "执行 TTFT / 吞吐 / 延迟基准与 5 维 AIQ 智商评测，实时流式测速并支持断点续跑与仅重判分。",
    descEn:
      "Run streaming TTFT / throughput / latency benchmarks and 5-dimension AIQ tests with checkpoint resume & offline regrading.",
    accent: "#10B981",
    ctaZh: "启动评测",
    ctaEn: "Launch Benchmark",
  },
  {
    href: "/reports",
    badge: "03 · REPORTS",
    titleZh: "评测报告与历史记录",
    titleEn: "Reports & History",
    descZh:
      "查看 AIQ 综合仪表盘、5 维能力雷达、性能指标卡以及逐题脱敏输出与判分依据复查。",
    descEn:
      "Inspect AIQ gauges, 5-dimension radar charts, performance KPIs, and per-case redacted transcripts & grading evidence.",
    accent: "#A855F7",
    ctaZh: "查看报告",
    ctaEn: "View Reports",
  },
  {
    href: "/compare",
    badge: "04 · COMPARE",
    titleZh: "多模型横向对比",
    titleEn: "Multi-Model Compare",
    descZh:
      "勾选 2 个及以上历史记录，按 ADR-002 公平可比性规则叠加 5 维雷达与性能柱状图对比。",
    descEn:
      "Select 2+ runs to overlay 5-dimension radars and performance bar charts under ADR-002 fair comparability rules.",
    accent: "#F59E0B",
    ctaZh: "横向对比",
    ctaEn: "Compare Models",
  },
];

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

export default function HomeScreen() {
  const runtime = useCoreRuntime();
  const router = useRouter();
  const { themeName, toggleTheme } = useThemeMode();
  const { locale, toggleLocale, tr } = useI18n();
  const media = useMedia();
  const isWide = media.md || media.lg;

  const [providerCount, setProviderCount] = useState<number>(0);
  const [runs, setRuns] = useState<readonly RunResult[]>([]);
  const [loadingDemo, setLoadingDemo] = useState<boolean>(false);

  const refreshDashboard = useCallback(async () => {
    try {
      const [providers, historyRuns] = await Promise.all([
        listProviders(runtime),
        runtime.runs.listRuns(),
      ]);
      setProviderCount(providers.length);
      const sorted = [...historyRuns].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      );
      setRuns(sorted);
    } catch {
      // Non-fatal dashboard load error; keep empty stats
    }
  }, [runtime]);

  const handleLoadDemo = useCallback(async () => {
    setLoadingDemo(true);
    try {
      await loadDemoBenchmarkRuns(runtime);
      await refreshDashboard();
    } finally {
      setLoadingDemo(false);
    }
  }, [runtime, refreshDashboard]);

  const handleClearDemo = useCallback(async () => {
    setLoadingDemo(true);
    try {
      await clearDemoBenchmarkRuns(runtime);
      await refreshDashboard();
    } finally {
      setLoadingDemo(false);
    }
  }, [runtime, refreshDashboard]);

  const hasDemoData = useMemo(
    () => runs.some((r) => isDemoRunId(r.runId)),
    [runs],
  );

  useFocusEffect(
    useCallback(() => {
      void refreshDashboard();
    }, [refreshDashboard]),
  );

  const dashboardStats = useMemo(() => {
    let bestAiq: number | null = null;
    let bestAiqModel: string | null = null;
    let fastestTtft: number | null = null;
    let fastestTtftModel: string | null = null;

    for (const run of runs) {
      if (run.aiqScore?.eligible && run.aiqScore.totalAIQ !== null) {
        if (bestAiq === null || run.aiqScore.totalAIQ > bestAiq) {
          bestAiq = run.aiqScore.totalAIQ;
          bestAiqModel = run.plan.provider.displayName;
        }
      }
      const ttft = run.performance.ttftMs.mean;
      if (ttft !== null && Number.isFinite(ttft)) {
        if (fastestTtft === null || ttft < fastestTtft) {
          fastestTtft = ttft;
          fastestTtftModel = run.plan.provider.displayName;
        }
      }
    }

    return {
      bestAiq,
      bestAiqModel,
      fastestTtft,
      fastestTtftModel,
      recentRuns: runs.slice(0, 3),
    };
  }, [runs]);

  return (
    <ScrollView
      flex={1}
      backgroundColor="background"
      contentContainerStyle={{
        padding: 16,
        alignItems: "center",
      }}
    >
      <YStack width="100%" maxWidth={1180} gap={18}>
        {/* Brand Hero */}
        <YStack
          padding={20}
          borderRadius={16}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="backgroundHover"
          gap={12}
        >
          <XStack
            justifyContent="space-between"
            alignItems="flex-start"
            flexWrap="wrap"
            gap={12}
          >
            <YStack gap={6} flex={1} minWidth={240}>
              <XStack alignItems="center" gap={8} flexWrap="wrap">
                <XStack
                  paddingHorizontal={8}
                  paddingVertical={3}
                  borderRadius={6}
                  backgroundColor="accentBackground"
                >
                  <Text fontSize={11} fontWeight="700" color="accentColor">
                    AIQ-v1.0.0
                  </Text>
                </XStack>
                <Text fontSize={12} color="color" opacity={0.7}>
                  {tr(
                    "iOS · Android · Web 跨端大模型评测仪",
                    "iOS · Android · Web Cross-Platform AI Benchmark",
                  )}
                </Text>
              </XStack>
              <Text fontSize={30} fontWeight="800" color="color">
                AIQMeter
              </Text>
              <Text fontSize={15} color="color" opacity={0.85}>
                {tr(
                  "AI 智商与性能评测仪 — 精准流式测速、5 维 AIQ 智商雷达与同口径多模型横向对比",
                  "AI Speed & IQ Benchmark Instrument — Precision streaming telemetry, 5D AIQ radar & fair multi-model comparison",
                )}
              </Text>
            </YStack>

            <XStack gap={8} alignItems="center" flexWrap="wrap">
              <Button
                size="md"
                onPress={toggleLocale}
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={12} fontWeight="700" color="#38BDF8">
                  {locale === "zh" ? "English" : "中文"}
                </Text>
              </Button>
              <Button
                size="md"
                onPress={toggleTheme}
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={12} fontWeight="600" color="color">
                  {themeName === "dark"
                    ? tr("切换为浅色主题", "Light Theme")
                    : tr("切换为深色主题", "Dark Theme")}
                </Text>
              </Button>
            </XStack>
          </XStack>

          {/* Product privacy & capability status strip */}
          <XStack
            paddingTop={10}
            borderTopWidth={1}
            borderTopColor="borderColor"
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={10}
          >
            <Text fontSize={12} color="#10B981" fontWeight="600">
              {tr(
                "● 本地加密密钥隔离 · 5 维标准化题库 · 零云端追踪",
                "● Local Key Isolation · 5D Standardized Suite · Zero Cloud Tracking",
              )}
            </Text>
            <XStack gap={12} alignItems="center">
              {hasDemoData ? (
                <Text
                  fontSize={12}
                  color="#F59E0B"
                  fontWeight="600"
                  cursor="pointer"
                  onPress={() => void handleClearDemo()}
                >
                  {tr("清除示例数据", "Clear Demo Data")}
                </Text>
              ) : null}
              <Text
                fontSize={12}
                color="#38BDF8"
                fontWeight="600"
                cursor="pointer"
                onPress={() => void Linking.openURL(PRIVACY_POLICY_URL)}
              >
                {tr("隐私政策", "Privacy Policy")}
              </Text>
            </XStack>
          </XStack>
        </YStack>

        {/* Live Local Overview Stats */}
        <XStack gap={12} flexWrap="wrap">
          <YStack
            flex={1}
            minWidth={isWide ? 220 : 150}
            padding={14}
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={4}
          >
            <Text fontSize={12} color="color" opacity={0.7}>
              {tr("已配置模型", "Configured Models")}
            </Text>
            <Text fontSize={26} fontWeight="700" color="#38BDF8">
              {providerCount}
            </Text>
            <Text fontSize={11} color="color" opacity={0.6}>
              {tr("云端 / OpenAI 兼容 / 端侧", "Cloud / OpenAI-Compatible / Local")}
            </Text>
          </YStack>

          <YStack
            flex={1}
            minWidth={isWide ? 220 : 150}
            padding={14}
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={4}
          >
            <Text fontSize={12} color="color" opacity={0.7}>
              {tr("历史跑分次数", "Saved Runs")}
            </Text>
            <Text fontSize={26} fontWeight="700" color="color">
              {runs.length}
            </Text>
            <Text fontSize={11} color="color" opacity={0.6}>
              {tr("本地持久化 RunResult", "Persisted local RunResult")}
            </Text>
          </YStack>

          <YStack
            flex={1}
            minWidth={isWide ? 220 : 150}
            padding={14}
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={4}
          >
            <Text fontSize={12} color="color" opacity={0.7}>
              {tr("最高合格 AIQ 分", "Best Eligible AIQ")}
            </Text>
            <Text fontSize={26} fontWeight="700" color="#10B981">
              {dashboardStats.bestAiq !== null
                ? dashboardStats.bestAiq.toFixed(2)
                : "N/A"}
            </Text>
            <Text fontSize={11} color="color" opacity={0.6} numberOfLines={1}>
              {dashboardStats.bestAiqModel ??
                tr("完成 5 维 AIQ 跑分后显示", "Shown after a 5D AIQ run")}
            </Text>
          </YStack>

          <YStack
            flex={1}
            minWidth={isWide ? 220 : 150}
            padding={14}
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={4}
          >
            <Text fontSize={12} color="color" opacity={0.7}>
              {tr("最快平均 TTFT", "Fastest Mean TTFT")}
            </Text>
            <Text fontSize={26} fontWeight="700" color="#F59E0B">
              {dashboardStats.fastestTtft !== null
                ? `${Math.round(dashboardStats.fastestTtft)} ms`
                : "N/A"}
            </Text>
            <Text fontSize={11} color="color" opacity={0.6} numberOfLines={1}>
              {dashboardStats.fastestTtftModel ??
                tr("完成性能基准后显示", "Shown after a speed benchmark")}
            </Text>
          </YStack>
        </XStack>

        {/* 4 Primary Navigation Cards */}
        <YStack gap={10}>
          <Text fontSize={16} fontWeight="700" color="color">
            {tr("核心工作台导航", "Workspace")}
          </Text>
          <XStack
            gap={14}
            flexDirection={isWide ? "row" : "column"}
            flexWrap={isWide ? "wrap" : "nowrap"}
          >
            {NAV_CARDS.map((card) => (
              <YStack
                key={card.href}
                width={isWide ? "48.8%" : "100%"}
                padding={18}
                borderRadius={14}
                borderWidth={1}
                borderColor="borderColor"
                backgroundColor="backgroundHover"
                justifyContent={isWide ? "space-between" : "flex-start"}
                gap={12}
              >
                <YStack gap={6}>
                  <Text
                    fontSize={11}
                    fontWeight="700"
                    color={card.accent as `#${string}`}
                  >
                    {card.badge}
                  </Text>
                  <Text fontSize={18} fontWeight="700" color="color">
                    {locale === "en" ? card.titleEn : card.titleZh}
                  </Text>
                  <Text fontSize={13} color="color" opacity={0.78} lineHeight="19px">
                    {locale === "en" ? card.descEn : card.descZh}
                  </Text>
                </YStack>

                <Link href={card.href} asChild>
                  <Button
                    alignSelf="flex-start"
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor={card.accent as `#${string}`}
                  >
                    <Text
                      fontSize={12}
                      fontWeight="700"
                      color={card.accent as `#${string}`}
                    >
                      {locale === "en" ? card.ctaEn : card.ctaZh} →
                    </Text>
                  </Button>
                </Link>
              </YStack>
            ))}
          </XStack>
        </YStack>

        {/* Recent 3 Benchmark History Shortcut Cards */}
        <YStack
          gap={12}
          padding={16}
          borderRadius={14}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="backgroundHover"
        >
          <XStack
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={8}
          >
            <YStack gap={2}>
              <Text fontSize={16} fontWeight="700" color="color">
                {tr("最近跑分记录", "Recent Benchmark Runs")}
              </Text>
              <Text fontSize={12} color="color" opacity={0.7}>
                {tr(
                  "点击任意快捷卡片直达对应评测报告详情",
                  "Tap any card to open its full benchmark report",
                )}
              </Text>
            </YStack>
            <Link href="/reports" asChild>
              <Button
                size="sm"
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={12} color="color">
                  {tr("查看全部历史 →", "View All History →")}
                </Text>
              </Button>
            </Link>
          </XStack>

          {dashboardStats.recentRuns.length === 0 ? (
            <YStack
              padding={16}
              borderRadius={10}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="background"
              gap={10}
              alignItems="flex-start"
            >
              <Text fontSize={13} color="color" opacity={0.8}>
                {tr(
                  "还没有本地跑分记录。您可以配置模型接口开始实测，或先一键载入内置示例评测数据，零门槛体验完整的 AIQ 仪表盘、5 维雷达图与双模型横向对比。",
                  "No local benchmark runs yet. Configure a model endpoint to start testing, or load built-in demo data to explore the AIQ gauge, 5D radar chart, and side-by-side comparison without an API key.",
                )}
              </Text>
              <XStack gap={10} flexWrap="wrap">
                <Link href="/benchmark" asChild>
                  <Button size="md" backgroundColor="accentBackground">
                    <Text fontSize={12} fontWeight="700" color="accentColor">
                      {tr("立即开始首次跑分", "Run First Benchmark")}
                    </Text>
                  </Button>
                </Link>
                <Button
                  size="md"
                  backgroundColor="backgroundHover"
                  borderWidth={1}
                  borderColor="#38BDF8"
                  disabled={loadingDemo}
                  onPress={() => void handleLoadDemo()}
                >
                  <Text fontSize={12} fontWeight="700" color="#38BDF8">
                    {loadingDemo
                      ? tr("载入中...", "Loading...")
                      : tr(
                          "载入示例评测数据（无需 API Key）",
                          "Load Demo Data (No API Key)",
                        )}
                  </Text>
                </Button>
              </XStack>
            </YStack>
          ) : (
            <XStack gap={12} flexWrap="wrap">
              {dashboardStats.recentRuns.map((run) => {
                const statusMeta = getRunStatusMeta(run.status, locale);
                const aiqText =
                  run.aiqScore?.eligible && run.aiqScore.totalAIQ !== null
                    ? `AIQ ${run.aiqScore.totalAIQ.toFixed(2)}`
                    : "AIQ N/A";
                const ttftText =
                  run.performance.ttftMs.mean !== null
                    ? `${Math.round(run.performance.ttftMs.mean)} ms`
                    : "N/A";
                const tpsText =
                  run.performance.throughputTokensPerSecond.mean !== null
                    ? `${run.performance.throughputTokensPerSecond.mean.toFixed(1)} tok/s`
                    : "N/A";

                return (
                  <YStack
                    key={run.runId}
                    flex={1}
                    minWidth={240}
                    padding={14}
                    borderRadius={12}
                    borderWidth={1}
                    borderColor="borderColor"
                    backgroundColor="background"
                    gap={6}
                    cursor="pointer"
                    onPress={() =>
                      router.push({
                        pathname: "/reports",
                        params: { runId: run.runId },
                      })
                    }
                  >
                      <XStack justifyContent="space-between" alignItems="center" gap={6}>
                        <Text
                          flex={1}
                          fontSize={14}
                          fontWeight="700"
                          color="color"
                          numberOfLines={1}
                        >
                          {run.plan.provider.displayName}
                        </Text>
                        <Text
                          fontSize={11}
                          fontWeight="600"
                          color={statusMeta.color as `#${string}`}
                        >
                          {statusMeta.label}
                        </Text>
                      </XStack>

                      <Text fontSize={11} color="color" opacity={0.7} numberOfLines={1}>
                        {run.plan.provider.model} · {run.plan.provider.connectionMode}
                      </Text>

                      <XStack gap={12} flexWrap="wrap" marginTop={2}>
                        <Text fontSize={12} fontWeight="700" color="#38BDF8">
                          {aiqText}
                        </Text>
                        <Text fontSize={12} color="color" opacity={0.85}>
                          TTFT {ttftText}
                        </Text>
                        <Text fontSize={12} color="color" opacity={0.85}>
                          {tpsText}
                        </Text>
                      </XStack>

                      <Text fontSize={10} color="color" opacity={0.55}>
                        {formatShortDate(run.startedAt)} · {tr("点击查看报告 →", "Open Report →")}
                      </Text>
                    </YStack>
                );
              })}
            </XStack>
          )}
        </YStack>
      </YStack>
    </ScrollView>
  );
}
