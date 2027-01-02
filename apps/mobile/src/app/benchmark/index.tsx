import { useCallback } from "react";
import { Link, useFocusEffect, useRouter } from "expo-router";
import { Button, ScrollView, Text, XStack, YStack, useMedia } from "tamagui";
import type { Provider, RunStatus } from "@aiqmeter/core";
import { getDimensionLabel, useI18n, type AppLocale } from "@/i18n";
import {
  type BenchmarkPhase,
  type BenchmarkSuiteMode,
  type BenchmarkTimelineEntry,
  type RoundPreset,
} from "@/features/benchmark";
import { formatConnectionModeLabel } from "@/services";
import { useBenchmarkWorkbench } from "@/state";

const SUITE_OPTIONS: readonly {
  readonly id: BenchmarkSuiteMode;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly subZh: string;
  readonly subEn: string;
}[] = [
  {
    id: "performance",
    labelZh: "性能跑分",
    labelEn: "Speed",
    subZh: "Warmup + 吞吐延迟",
    subEn: "Warmup + TTFT/TPS",
  },
  {
    id: "aiq",
    labelZh: "AI 智商评测",
    labelEn: "AIQ Eval",
    subZh: "5 维度 15 题",
    subEn: "5D · 15 Cases",
  },
  {
    id: "full",
    labelZh: "综合跑分",
    labelEn: "Full Suite",
    subZh: "性能 + 5 维 AIQ",
    subEn: "Speed + 5D AIQ",
  },
];

const ROUND_OPTIONS: readonly {
  readonly preset: RoundPreset;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly subZh: string;
  readonly subEn: string;
}[] = [
  { preset: 1, labelZh: "快速单轮 1x", labelEn: "Quick 1x", subZh: "单次速测", subEn: "Single pass" },
  { preset: 3, labelZh: "多轮均衡 3x", labelEn: "Balanced 3x", subZh: "均值 + P95", subEn: "Mean + P95" },
  { preset: 5, labelZh: "多轮深度 5x", labelEn: "Deep 5x", subZh: "稳健 P95", subEn: "Robust P95" },
];

function formatNumber(
  value: number | null | undefined,
  decimals = 1,
  unit = "",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  const formatted =
    decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals);
  return unit.length > 0 ? `${formatted} ${unit}` : formatted;
}

function formatSuccessRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return "--";
  }
  return `${(rate * 100).toFixed(1)}%`;
}

function formatShortTime(iso: string): string {
  const idx = iso.indexOf("T");
  if (idx < 0) return iso;
  return iso.slice(idx + 1, idx + 9);
}

function formatProviderSubtitle(provider: Provider, locale: AppLocale): string {
  if (provider.kind === "local_runtime") {
    return `${provider.model} · ${locale === "en" ? "Local Runtime" : "本地端侧"}`;
  }
  const vendor =
    provider.kind === "cloud" ? provider.vendor : "openai_compatible";
  return `${provider.model} · ${vendor} · ${formatConnectionModeLabel(provider.connection.mode, locale)}`;
}

function getPhaseBadge(phase: BenchmarkPhase): {
  readonly label: string;
  readonly color: `#${string}`;
} {
  switch (phase) {
    case "idle":
      return { label: "READY", color: "#64748B" };
    case "running_cases":
      return { label: "RUNNING", color: "#3B82F6" };
    case "grading":
      return { label: "GRADING", color: "#8B5CF6" };
    case "regrading":
      return { label: "REGRADING", color: "#8B5CF6" };
    case "completed":
      return { label: "COMPLETED", color: "#10B981" };
    case "completed_with_failures":
      return { label: "PARTIAL", color: "#F59E0B" };
    case "cancelled":
      return { label: "PAUSED / SAVED", color: "#F59E0B" };
    case "failed":
      return { label: "FAILED", color: "#EF4444" };
  }
}

function getRunStatusLabel(
  status: RunStatus,
  locale: AppLocale,
): {
  readonly text: string;
  readonly color: `#${string}`;
} {
  switch (status) {
    case "completed":
      return { text: locale === "en" ? "Completed" : "已完成", color: "#10B981" };
    case "completed_with_failures":
      return { text: locale === "en" ? "Partial" : "部分完成", color: "#F59E0B" };
    case "cancelled":
      return {
        text: locale === "en" ? "Stopped (Checkpoint)" : "已停止（有断点）",
        color: "#F59E0B",
      };
    case "paused":
      return {
        text: locale === "en" ? "Paused (Checkpoint)" : "已暂停（有断点）",
        color: "#F59E0B",
      };
    case "failed":
      return { text: locale === "en" ? "Failed" : "异常中断", color: "#EF4444" };
    case "running":
      return { text: locale === "en" ? "Interrupted" : "未正常结束", color: "#F59E0B" };
    case "planned":
      return { text: locale === "en" ? "Planned" : "待执行", color: "#64748B" };
  }
}

function getTimelineTag(kind: BenchmarkTimelineEntry["kind"]): {
  readonly tag: string;
  readonly color: `#${string}`;
} {
  switch (kind) {
    case "run_started":
      return { tag: "START", color: "#3B82F6" };
    case "unit_started":
      return { tag: "UNIT", color: "#60A5FA" };
    case "ttft":
      return { tag: "TTFT", color: "#06B6D4" };
    case "unit_completed":
      return { tag: "DONE", color: "#10B981" };
    case "retry_scheduled":
      return { tag: "RETRY", color: "#F59E0B" };
    case "checkpoint_saved":
      return { tag: "CKPT", color: "#A855F7" };
    case "grading_started":
      return { tag: "GRADE", color: "#8B5CF6" };
    case "grading_unit":
      return { tag: "SCORE", color: "#8B5CF6" };
    case "run_finished":
      return { tag: "END", color: "#10B981" };
    case "error":
      return { tag: "ERR", color: "#EF4444" };
  }
}

export default function BenchmarkWorkbenchScreen() {
  const wb = useBenchmarkWorkbench();
  const router = useRouter();
  const { locale, isEn, tr } = useI18n();
  const media = useMedia();
  const isWide = media.md || media.lg;

  const openReport = useCallback(
    (runId: string) => {
      router.push({ pathname: "/reports", params: { runId } });
    },
    [router],
  );

  const openProvidersForEdit = useCallback(
    (providerId?: string | null) => {
      if (providerId) {
        router.push({
          pathname: "/providers",
          params: { editProviderId: providerId },
        });
      } else {
        router.push("/providers");
      }
    },
    [router],
  );

  useFocusEffect(
    useCallback(() => {
      if (!wb.isRunning) {
        void wb.refreshWorkbench();
      }
    }, [wb.isRunning, wb.refreshWorkbench]),
  );

  const phaseBadge = getPhaseBadge(wb.liveSnapshot.phase);
  const perf = wb.liveSnapshot.performance;
  const includesAiq = wb.suiteMode === "aiq" || wb.suiteMode === "full";

  const ttftDisplay =
    wb.isRunning && wb.liveSnapshot.liveTtftMs !== null
      ? `${wb.liveSnapshot.liveTtftMs} ms`
      : formatNumber(perf?.ttftMs.mean, 0, "ms");
  const ttftSub =
    perf?.ttftMs.p95 !== null && perf?.ttftMs.p95 !== undefined
      ? `P95 ${formatNumber(perf.ttftMs.p95, 0, "ms")} · n=${perf.ttftMs.sampleCount}`
      : wb.isRunning && wb.liveSnapshot.liveTtftMs !== null
        ? tr("当前题目实时首字延迟", "Live first-token latency")
        : tr("等待样本", "Awaiting samples");

  const throughputDisplay = formatNumber(
    perf?.throughputTokensPerSecond.mean,
    1,
    "tok/s",
  );
  const throughputSub =
    perf?.throughputTokensPerSecond.p95 !== null &&
    perf?.throughputTokensPerSecond.p95 !== undefined
      ? `P95 ${formatNumber(perf.throughputTokensPerSecond.p95, 1, "tok/s")} · n=${perf.throughputTokensPerSecond.sampleCount}`
      : tr("仅计入可信可见输出 Token", "Visible output tokens only");

  const latencyDisplay =
    perf?.totalLatencyMs.mean !== null && perf?.totalLatencyMs.mean !== undefined
      ? formatNumber(perf.totalLatencyMs.mean, 0, "ms")
      : wb.isRunning && wb.liveSnapshot.liveElapsedMs !== null
        ? `${wb.liveSnapshot.liveElapsedMs} ms`
        : "--";
  const latencySub =
    perf?.totalLatencyMs.p95 !== null && perf?.totalLatencyMs.p95 !== undefined
      ? `P95 ${formatNumber(perf.totalLatencyMs.p95, 0, "ms")} · n=${perf.totalLatencyMs.sampleCount}`
      : wb.isRunning
        ? tr("当前题目实时耗时", "Live case elapsed time")
        : tr("等待样本", "Awaiting samples");

  const successDisplay = formatSuccessRate(perf?.successRate);
  const successSub =
    perf !== null
      ? tr(
          `${perf.successfulUnitCount}/${perf.eligibleTerminalUnitCount} 成功（排除 ${perf.excludedWarmupUnitCount} Warmup）`,
          `${perf.successfulUnitCount}/${perf.eligibleTerminalUnitCount} ok (${perf.excludedWarmupUnitCount} warmup excl.)`,
        )
      : tr("终态逻辑单元成功率", "Terminal logical unit success rate");

  const streamDisplay = `${wb.liveSnapshot.visibleCharacterCount} chars`;
  const streamSub = tr(
    `${wb.liveSnapshot.receivedBytes} bytes 已接收`,
    `${wb.liveSnapshot.receivedBytes} bytes received`,
  );

  const currentStageText = (() => {
    const snap = wb.liveSnapshot;
    if (snap.phase === "idle") {
      return tr(
        `就绪 · 计划执行 ${wb.plannedLogicalUnits} 个逻辑单元（${wb.plannedCaseCount} 题 × ${wb.roundPreset} 轮）`,
        `Ready · ${wb.plannedLogicalUnits} logical units planned (${wb.plannedCaseCount} cases × ${wb.roundPreset} rounds)`,
      );
    }
    if (snap.phase === "grading") {
      return tr(
        `AIQ 双轨判分中 · ${snap.gradingCompletedCount}/${Math.max(1, snap.gradingTotalCount)} 题`,
        `AIQ Dual-Track Grading · ${snap.gradingCompletedCount}/${Math.max(1, snap.gradingTotalCount)} cases`,
      );
    }
    if (snap.phase === "regrading") {
      return tr(
        "正在执行仅重新判分（regrade_only · SHA-256 校验）...",
        "Running offline regrade_only (SHA-256 verified)...",
      );
    }
    if (snap.currentCaseTitle) {
      const dimTag = snap.currentDimension
        ? ` · ${getDimensionLabel(snap.currentDimension, locale, true)}`
        : snap.currentCaseKind === "performance"
          ? tr(" · 性能基准", " · Speed")
          : "";
      return tr(
        `第 ${snap.currentLogicalRound}/${snap.totalLogicalRounds} 轮 · ${snap.currentCaseTitle}${dimTag}`,
        `Round ${snap.currentLogicalRound}/${snap.totalLogicalRounds} · ${snap.currentCaseTitle}${dimTag}`,
      );
    }
    return `${tr("状态：", "Status: ")}${phaseBadge.label}`;
  })();

  const selectedSecretStatus =
    wb.selectedProviderId !== null
      ? wb.secretStatuses[wb.selectedProviderId]
      : undefined;

  const judgeSecretStatus =
    wb.judgeProviderId !== null
      ? wb.secretStatuses[wb.judgeProviderId]
      : undefined;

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
        {/* Top Header */}
        <XStack
          justifyContent="space-between"
          alignItems={isWide ? "center" : "flex-start"}
          flexDirection={isWide ? "row" : "column"}
          gap={12}
        >
          <YStack gap={4}>
            <Text fontSize={26} fontWeight="700" color="color">
              {tr("性能跑分 & AIQ 评测工作台", "Speed & AIQ Benchmark")}
            </Text>
            <Text fontSize={13} color="color" opacity={0.75}>
              {tr(
                `题库 ${wb.datasetSummary.datasetId} v${wb.datasetSummary.version} · ${wb.datasetSummary.performanceCaseCount} 性能题（含 ${wb.datasetSummary.warmupCaseCount} Warmup）+ ${wb.datasetSummary.aiqCaseCount} 道 5 维 AIQ 题（${wb.datasetSummary.objectiveCaseCount} 客观 + ${wb.datasetSummary.judgeCaseCount} 开放裁判）`,
                `Suite ${wb.datasetSummary.datasetId} v${wb.datasetSummary.version} · ${wb.datasetSummary.performanceCaseCount} speed (${wb.datasetSummary.warmupCaseCount} warmup) + ${wb.datasetSummary.aiqCaseCount} 5D AIQ cases (${wb.datasetSummary.objectiveCaseCount} objective + ${wb.datasetSummary.judgeCaseCount} judge)`,
              )}
            </Text>
          </YStack>
          <XStack gap={8} flexWrap="wrap">
            <Link href="/providers" asChild>
              <Button paddingVertical={8} paddingHorizontal={12} height="auto" backgroundColor="backgroundHover" borderWidth={1} borderColor="borderColor">
                <Text color="color" fontSize={13} fontWeight="600">
                  {tr("模型配置", "Providers")}
                </Text>
              </Button>
            </Link>
            <Link href="/reports" asChild>
              <Button paddingVertical={8} paddingHorizontal={12} height="auto" backgroundColor="backgroundHover" borderWidth={1} borderColor="borderColor">
                <Text color="color" fontSize={13} fontWeight="600">
                  {tr("评测报告", "Reports")}
                </Text>
              </Button>
            </Link>
          </XStack>
        </XStack>

        {/* Notice banner */}
        {wb.notice !== null && (
          <XStack
            padding={12}
            borderRadius={10}
            borderWidth={1}
            borderColor="#3B82F6"
            backgroundColor="backgroundHover"
            justifyContent="space-between"
            alignItems="center"
            gap={12}
          >
            <Text fontSize={13} color="color" flex={1}>
              {wb.notice}
            </Text>
            <Button paddingVertical={6} paddingHorizontal={10} height="auto" onPress={wb.clearNotice}>
              <Text fontSize={12} color="color">
                {tr("关闭", "Dismiss")}
              </Text>
            </Button>
          </XStack>
        )}

        {/* Main 2-column responsive layout */}
        <XStack
          flexDirection={isWide ? "row" : "column"}
          gap={16}
          alignItems="flex-start"
        >
          {/* LEFT COLUMN: Configuration + Judge Consent + Recoverable Runs */}
          <YStack flex={isWide ? 5 : undefined} width="100%" gap={16}>
            {/* 1. Target Model & Suite Config Card */}
            <YStack
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="backgroundHover"
              gap={14}
            >
              <Text fontSize={16} fontWeight="700" color="color">
                {tr("1. 跑分配置", "1. Benchmark Configuration")}
              </Text>

              {/* Target Provider Selector */}
              <YStack gap={8}>
                <XStack justifyContent="space-between" alignItems="center">
                  <Text fontSize={13} fontWeight="600" color="color" opacity={0.85}>
                    {tr("被测模型 (Target Provider)", "Target Provider")}
                  </Text>
                  <Button
                    paddingVertical={6}
                    paddingHorizontal={10}
                    height="auto"
                    disabled={wb.isRunning}
                    onPress={() => {
                      void wb.refreshWorkbench();
                    }}
                  >
                    <Text fontSize={12} color="color">
                      {tr("刷新列表", "Refresh")}
                    </Text>
                  </Button>
                </XStack>

                {wb.loading ? (
                  <Text fontSize={13} color="color" opacity={0.7}>
                    {tr("正在加载已配置模型...", "Loading configured providers...")}
                  </Text>
                ) : wb.providers.length === 0 ? (
                  <YStack
                    padding={14}
                    borderRadius={10}
                    borderWidth={1}
                    borderColor="#F59E0B"
                    backgroundColor="background"
                    gap={10}
                  >
                    <Text fontSize={13} fontWeight="600" color="#F59E0B">
                      {tr("尚未配置任何模型接口", "No Model Providers Configured")}
                    </Text>
                    <Text fontSize={12} color="color" opacity={0.8}>
                      {tr(
                        "请先前往模型配置页选择服务商与模型，并填入 API Key。",
                        "Open Models & Providers to choose a provider & model and enter your API Key.",
                      )}
                    </Text>
                    <Link href="/providers" asChild>
                      <Button
                        alignSelf="flex-start"
                        backgroundColor="accentBackground"
                      >
                        <Text color="accentColor" fontWeight="600" fontSize={13}>
                          {tr("前往模型配置页 →", "Configure Models →")}
                        </Text>
                      </Button>
                    </Link>
                  </YStack>
                ) : (
                  <YStack gap={8}>
                    {wb.providers.map((provider) => {
                      const active = provider.id === wb.selectedProviderId;
                      const sec = wb.secretStatuses[provider.id];
                      const missingKey = sec !== undefined && !sec.hasApiKey;
                      return (
                        <Button
                          key={provider.id}
                          disabled={wb.isRunning}
                          onPress={() => wb.setSelectedProviderId(provider.id)}
                          justifyContent="flex-start"
                          height="auto"
                          padding={12}
                          borderRadius={10}
                          borderWidth={active ? 2 : 1}
                          borderColor={
                            active ? "accentBackground" : "borderColor"
                          }
                          backgroundColor={
                            active ? "backgroundPress" : "background"
                          }
                        >
                          <YStack flex={1} gap={2} alignItems="flex-start">
                            <XStack
                              width="100%"
                              justifyContent="space-between"
                              alignItems="center"
                              gap={8}
                            >
                              <Text fontSize={14} fontWeight="700" color="color">
                                {provider.displayName}
                              </Text>
                              <Text
                                fontSize={11}
                                fontWeight="700"
                                color={missingKey ? "#EF4444" : "#10B981"}
                              >
                                {missingKey
                                  ? tr("缺少 Key", "No Key")
                                  : tr("Key 就绪", "Key Ready")}
                              </Text>
                            </XStack>
                            <Text fontSize={12} color="color" opacity={0.75}>
                              {formatProviderSubtitle(provider, locale)}
                            </Text>
                          </YStack>
                        </Button>
                      );
                    })}
                    {selectedSecretStatus && !selectedSecretStatus.hasApiKey && (
                      <XStack
                        padding={10}
                        borderRadius={8}
                        borderWidth={1}
                        borderColor="#F59E0B"
                        backgroundColor="background"
                        justifyContent="space-between"
                        alignItems="center"
                        gap={8}
                      >
                        <Text fontSize={12} color="#F59E0B" flex={1}>
                          {tr(
                            "当前所选模型未检测到 API Key（Web 端刷新会清空内存密钥）。",
                            "No API Key found for selected provider (Web keys clear on reload).",
                          )}
                        </Text>
                        <Button
                          paddingVertical={6}
                          paddingHorizontal={10}
                          height="auto"
                          backgroundColor="accentBackground"
                          onPress={() => openProvidersForEdit(wb.selectedProviderId)}
                        >
                          <Text fontSize={12} color="accentColor" fontWeight="600">
                            {tr("去重填", "Re-enter")}
                          </Text>
                        </Button>
                      </XStack>
                    )}
                  </YStack>
                )}
              </YStack>

              {/* Suite Mode Selector */}
              <YStack gap={8}>
                <Text fontSize={13} fontWeight="600" color="color" opacity={0.85}>
                  {tr("评测模式 (Suite Mode)", "Suite Mode")}
                </Text>
                <XStack gap={8} flexWrap="wrap">
                  {SUITE_OPTIONS.map((opt) => {
                    const active = wb.suiteMode === opt.id;
                    return (
                      <Button
                        key={opt.id}
                        flex={1}
                        minWidth={110}
                        height="auto"
                        paddingVertical={10}
                        paddingHorizontal={10}
                        disabled={wb.isRunning}
                        onPress={() => wb.setSuiteMode(opt.id)}
                        borderRadius={10}
                        borderWidth={active ? 2 : 1}
                        borderColor={active ? "accentBackground" : "borderColor"}
                        backgroundColor={
                          active ? "backgroundPress" : "background"
                        }
                      >
                        <YStack alignItems="center" gap={2}>
                          <Text fontSize={13} fontWeight="700" color="color">
                            {isEn ? opt.labelEn : opt.labelZh}
                          </Text>
                          <Text fontSize={11} color="color" opacity={0.7}>
                            {isEn ? opt.subEn : opt.subZh}
                          </Text>
                        </YStack>
                      </Button>
                    );
                  })}
                </XStack>
              </YStack>

              {/* Round Mode Selector */}
              <YStack gap={8}>
                <Text fontSize={13} fontWeight="600" color="color" opacity={0.85}>
                  {tr("轮次模式 (Rounds & P95)", "Rounds & P95")}
                </Text>
                <XStack gap={8} flexWrap="wrap">
                  {ROUND_OPTIONS.map((opt) => {
                    const active = wb.roundPreset === opt.preset;
                    return (
                      <Button
                        key={opt.preset}
                        flex={1}
                        minWidth={100}
                        height="auto"
                        paddingVertical={10}
                        paddingHorizontal={8}
                        disabled={wb.isRunning}
                        onPress={() => wb.setRoundPreset(opt.preset)}
                        borderRadius={10}
                        borderWidth={active ? 2 : 1}
                        borderColor={active ? "accentBackground" : "borderColor"}
                        backgroundColor={
                          active ? "backgroundPress" : "background"
                        }
                      >
                        <YStack alignItems="center" gap={2}>
                          <Text fontSize={13} fontWeight="700" color="color">
                            {isEn ? opt.labelEn : opt.labelZh}
                          </Text>
                          <Text fontSize={11} color="color" opacity={0.7}>
                            {isEn ? opt.subEn : opt.subZh}
                          </Text>
                        </YStack>
                      </Button>
                    );
                  })}
                </XStack>
                <Text fontSize={12} color="color" opacity={0.7}>
                  {tr(
                    `本次计划：${wb.plannedCaseCount} 道题 × ${wb.roundPreset} 轮 = ${wb.plannedLogicalUnits} 个逻辑单元（Warmup 题自动排除 P95 聚合）`,
                    `Planned: ${wb.plannedCaseCount} cases × ${wb.roundPreset} rounds = ${wb.plannedLogicalUnits} logical units (warmup excluded from P95)`,
                  )}
                </Text>
              </YStack>
            </YStack>

            {/* 2. LLM-as-a-Judge Configuration & Explicit Consent Card */}
            <YStack
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor={wb.effectiveJudgeConsent ? "#10B981" : "borderColor"}
              backgroundColor="backgroundHover"
              gap={12}
            >
              <XStack justifyContent="space-between" alignItems="center" gap={8}>
                <Text fontSize={16} fontWeight="700" color="color">
                  {tr(
                    "2. LLM-as-a-Judge 裁判与显式授权",
                    "2. LLM-as-a-Judge & Consent",
                  )}
                </Text>
                <Text
                  fontSize={11}
                  fontWeight="700"
                  color={
                    wb.effectiveJudgeConsent
                      ? "#10B981"
                      : wb.skipJudgeOpenCases
                        ? "#64748B"
                        : "#F59E0B"
                  }
                >
                  {wb.effectiveJudgeConsent
                    ? tr("已显式授权", "Consent Granted")
                    : wb.skipJudgeOpenCases
                      ? tr("仅客观题", "Objective Only")
                      : tr("未授权（开放题将跳过）", "Pending Consent")}
                </Text>
              </XStack>

              <XStack gap={8} flexWrap="wrap">
                <Button
                  flex={1}
                  minWidth={130}
                  disabled={wb.isRunning}
                  onPress={() => wb.setSkipJudgeOpenCases(false)}
                  borderRadius={10}
                  borderWidth={!wb.skipJudgeOpenCases ? 2 : 1}
                  borderColor={
                    !wb.skipJudgeOpenCases ? "accentBackground" : "borderColor"
                  }
                  backgroundColor={
                    !wb.skipJudgeOpenCases ? "backgroundPress" : "background"
                  }
                >
                  <Text fontSize={12} fontWeight="600" color="color">
                    {tr("启用裁判模型打分", "Enable Judge Grading")}
                  </Text>
                </Button>
                <Button
                  flex={1}
                  minWidth={130}
                  disabled={wb.isRunning}
                  onPress={() => wb.setSkipJudgeOpenCases(true)}
                  borderRadius={10}
                  borderWidth={wb.skipJudgeOpenCases ? 2 : 1}
                  borderColor={
                    wb.skipJudgeOpenCases ? "accentBackground" : "borderColor"
                  }
                  backgroundColor={
                    wb.skipJudgeOpenCases ? "backgroundPress" : "background"
                  }
                >
                  <Text fontSize={12} fontWeight="600" color="color">
                    {tr("跳过开放题裁判（仅跑客观题）", "Skip Judge (Objective Only)")}
                  </Text>
                </Button>
              </XStack>

              {!wb.skipJudgeOpenCases ? (
                <YStack gap={10}>
                  <Text fontSize={12} fontWeight="600" color="color" opacity={0.85}>
                    {tr("选择裁判模型 (Judge Provider)", "Judge Provider")}
                  </Text>
                  {wb.providers.length === 0 ? (
                    <Text fontSize={12} color="color" opacity={0.7}>
                      {tr(
                        "请先添加至少一个模型配置作为裁判模型。",
                        "Add at least one model provider to serve as Judge.",
                      )}
                    </Text>
                  ) : (
                    <XStack gap={8} flexWrap="wrap">
                      {wb.providers.map((p) => {
                        const active = p.id === wb.judgeProviderId;
                        const judgeSec = wb.secretStatuses[p.id];
                        const judgeMissingKey =
                          judgeSec !== undefined && !judgeSec.hasApiKey;
                        return (
                          <Button
                            key={p.id}
                            paddingVertical={8}
                            paddingHorizontal={12}
                            height="auto"
                            disabled={wb.isRunning}
                            onPress={() => wb.setJudgeProviderId(p.id)}
                            borderRadius={8}
                            borderWidth={active ? 2 : 1}
                            borderColor={
                              active ? "accentBackground" : "borderColor"
                            }
                            backgroundColor={
                              active ? "backgroundPress" : "background"
                            }
                          >
                            <XStack gap={6} alignItems="center">
                              <Text fontSize={12} fontWeight="600" color="color">
                                {p.displayName}
                              </Text>
                              <Text
                                fontSize={10}
                                fontWeight="700"
                                color={judgeMissingKey ? "#EF4444" : "#10B981"}
                              >
                                {judgeMissingKey
                                  ? tr("缺 Key", "No Key")
                                  : tr("就绪", "Ready")}
                              </Text>
                            </XStack>
                          </Button>
                        );
                      })}
                    </XStack>
                  )}

                  {judgeSecretStatus && !judgeSecretStatus.hasApiKey && (
                    <XStack
                      padding={10}
                      borderRadius={8}
                      borderWidth={1}
                      borderColor="#EF4444"
                      backgroundColor="background"
                      justifyContent="space-between"
                      alignItems="center"
                      gap={8}
                    >
                      <Text fontSize={12} color="#FCA5A5" flex={1}>
                        {tr(
                          "当前所选裁判模型缺少 API Key（Web 刷新后需重填），请切换已就绪的裁判模型或前往补填 Key。",
                          "Selected Judge model has no API Key in memory (Web keys clear on reload). Switch to a Ready Judge or re-enter its key.",
                        )}
                      </Text>
                      <Button
                        paddingVertical={6}
                        paddingHorizontal={10}
                        height="auto"
                        backgroundColor="accentBackground"
                        onPress={() => openProvidersForEdit(wb.judgeProviderId)}
                      >
                        <Text fontSize={12} color="accentColor" fontWeight="600">
                          {tr("去补填", "Re-enter")}
                        </Text>
                      </Button>
                    </XStack>
                  )}

                  {/* Disclosure & Explicit Consent Checkbox */}
                  <YStack
                    padding={12}
                    borderRadius={10}
                    borderWidth={1}
                    borderColor={
                      wb.effectiveJudgeConsent ? "#10B981" : "#F59E0B"
                    }
                    backgroundColor="background"
                    gap={10}
                  >
                    <Text fontSize={12} color="color" lineHeight="18px">
                      {tr(
                        `数据披露：启用裁判后，将把开放题题目与被测模型回答发送至所选裁判 Provider（${wb.judgeProvider ? wb.judgeProvider.displayName : "未选择"}），固定 temperature=0 按评分细则打分；绝不传输任何 API Key。`,
                        `Disclosure: Open-ended prompts and model answers will be sent to the selected Judge (${wb.judgeProvider ? wb.judgeProvider.displayName : "None"}) at temperature=0 for rubric grading. API keys are never transmitted.`,
                      )}
                    </Text>
                    <Button
                      disabled={wb.isRunning || wb.judgeProvider === null}
                      onPress={() =>
                        wb.setJudgeConsentGranted(!wb.judgeConsentGranted)
                      }
                      justifyContent="flex-start"
                      height="auto"
                      padding={10}
                      borderRadius={8}
                      borderWidth={1}
                      borderColor={
                        wb.judgeConsentGranted ? "#10B981" : "borderColor"
                      }
                      backgroundColor={
                        wb.judgeConsentGranted
                          ? "backgroundPress"
                          : "backgroundHover"
                      }
                    >
                      <XStack gap={10} alignItems="center" flex={1}>
                        <YStack
                          width={20}
                          height={20}
                          borderRadius={4}
                          borderWidth={2}
                          borderColor={
                            wb.judgeConsentGranted ? "#10B981" : "borderColor"
                          }
                          backgroundColor={
                            wb.judgeConsentGranted ? "#10B981" : "transparent"
                          }
                          alignItems="center"
                          justifyContent="center"
                        >
                          <Text
                            fontSize={12}
                            fontWeight="700"
                            color="#FFFFFF"
                          >
                            {wb.judgeConsentGranted ? "✓" : ""}
                          </Text>
                        </YStack>
                        <Text
                          fontSize={12}
                          fontWeight="600"
                          color="color"
                          flex={1}
                        >
                          {tr(
                            "我已知悉并明确同意将题目与模型回答发送至所选裁判模型打分",
                            "I acknowledge and consent to sending prompts & answers to the Judge model",
                          )}
                        </Text>
                      </XStack>
                    </Button>
                    {!wb.judgeConsentGranted && includesAiq && (
                      <Text fontSize={11} color="#F59E0B">
                        {tr(
                          "未勾选授权时，开放题将自动标记为 skipped / judge_consent_missing，AIQ 总分暂不出分；后续可随时使用“仅重新判分”补充裁判。",
                          "Without consent, open cases are marked skipped / judge_consent_missing and total AIQ is deferred; you can run Regrade Only later.",
                        )}
                      </Text>
                    )}
                  </YStack>
                </YStack>
              ) : (
                <Text fontSize={12} color="color" opacity={0.75}>
                  {tr(
                    "已选择跳过开放题裁判：本次评测不会向任何 Judge Provider 发送请求，开放题将走 Core 的 skipped / judge_consent_missing。",
                    "Judge skipped: no requests will be sent to any Judge provider; open cases will be recorded as skipped / judge_consent_missing.",
                  )}
                </Text>
              )}

              {/* Primary Launch / Stop Controls */}
              <XStack gap={10} paddingTop={4}>
                <Button
                  flex={1}
                  paddingVertical={12}
                  paddingHorizontal={16}
                  height="auto"
                  disabled={wb.isRunning || wb.selectedProvider === null}
                  onPress={() => {
                    void wb.startBenchmark();
                  }}
                  backgroundColor="accentBackground"
                  opacity={
                    wb.isRunning || wb.selectedProvider === null ? 0.5 : 1
                  }
                >
                  <Text fontSize={15} fontWeight="700" color="accentColor">
                    {wb.isRunning
                      ? tr("跑分执行中...", "Running...")
                      : tr("开始跑分", "Start Benchmark")}
                  </Text>
                </Button>
                {wb.isRunning && (
                  <Button
                    paddingVertical={12}
                    paddingHorizontal={14}
                    height="auto"
                    onPress={wb.stopAndSaveCheckpoint}
                    backgroundColor="#EF4444"
                  >
                    <Text fontSize={14} fontWeight="700" color="#FFFFFF">
                      {tr("停止并保存断点", "Stop & Checkpoint")}
                    </Text>
                  </Button>
                )}
              </XStack>
            </YStack>

            {/* 3. Recoverable Checkpoints & Regrade-Only Panel */}
            <YStack
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="backgroundHover"
              gap={12}
            >
              <XStack justifyContent="space-between" alignItems="center">
                <Text fontSize={16} fontWeight="700" color="color">
                  {tr("3. 断点续测与仅重新判分", "3. Checkpoints & Regrade Only")}
                </Text>
                <Text fontSize={12} color="color" opacity={0.7}>
                  {tr(
                    `${wb.recoverableRuns.length} 条可恢复记录`,
                    `${wb.recoverableRuns.length} recoverable`,
                  )}
                </Text>
              </XStack>

              {wb.recoverableRuns.length === 0 ? (
                <Text fontSize={12} color="color" opacity={0.7}>
                  {tr(
                    "暂无未完成断点或待重判的本地记录。运行中点击“停止并保存断点”，或未授权裁判完成 AIQ 评测后，对应记录会自动出现在此处。",
                    "No checkpoints or ungraded runs yet. Stop a run mid-flight or finish an AIQ run without Judge consent to manage recovery here.",
                  )}
                </Text>
              ) : (
                <YStack gap={10}>
                  {wb.recoverableRuns.map((item) => {
                    const statusMeta = getRunStatusLabel(item.run.status, locale);
                    return (
                      <YStack
                        key={item.run.runId}
                        padding={12}
                        borderRadius={10}
                        borderWidth={1}
                        borderColor="borderColor"
                        backgroundColor="background"
                        gap={8}
                      >
                        <XStack
                          justifyContent="space-between"
                          alignItems="center"
                          gap={8}
                        >
                          <Text
                            fontSize={13}
                            fontWeight="700"
                            color="color"
                            flex={1}
                          >
                            {item.run.plan.provider.displayName} (
                            {item.run.plan.provider.model})
                          </Text>
                          <Text
                            fontSize={11}
                            fontWeight="700"
                            color={statusMeta.color}
                          >
                            {statusMeta.text}
                          </Text>
                        </XStack>
                        <Text fontSize={12} color="color" opacity={0.8}>
                          {item.reasonSummary}
                        </Text>
                        <Text fontSize={11} color="color" opacity={0.6}>
                          Run ID: {item.run.runId} · {tr("进度", "Progress")}{" "}
                          {item.completedUnits}/{item.totalUnits} ·{" "}
                          {tr("开始于", "Started")}{" "}
                          {formatShortTime(item.run.startedAt)}
                        </Text>

                        <XStack gap={8} flexWrap="wrap" paddingTop={2}>
                          {item.canContinuePending && (
                            <Button
                              paddingVertical={8}
                              paddingHorizontal={12}
                              height="auto"
                              disabled={wb.isRunning}
                              onPress={() => {
                                void wb.continueFromCheckpoint(item.run.runId);
                              }}
                              backgroundColor="accentBackground"
                            >
                              <Text
                                fontSize={12}
                                fontWeight="700"
                                color="accentColor"
                              >
                                {tr("从断点续测 (continue_pending)", "Resume (continue_pending)")}
                              </Text>
                            </Button>
                          )}
                          {item.canRegradeOnly && (
                            <Button
                              paddingVertical={8}
                              paddingHorizontal={12}
                              height="auto"
                              disabled={wb.isRunning}
                              onPress={() => {
                                void wb.regradeRun(item.run.runId);
                              }}
                              backgroundColor="#7C3AED"
                            >
                              <Text
                                fontSize={12}
                                fontWeight="700"
                                color="#FFFFFF"
                              >
                                {tr("仅重新判分 (regrade_only)", "Regrade Only")}
                              </Text>
                            </Button>
                          )}
                          <Button
                            paddingVertical={8}
                            paddingHorizontal={12}
                            height="auto"
                            backgroundColor="backgroundHover"
                            borderWidth={1}
                            borderColor="borderColor"
                            onPress={() => openReport(item.run.runId)}
                          >
                            <Text fontSize={12} color="color" fontWeight="600">
                              {tr("查看报告", "Open Report")}
                            </Text>
                          </Button>
                          <Button
                            paddingVertical={8}
                            paddingHorizontal={12}
                            height="auto"
                            disabled={wb.isRunning}
                            onPress={() => {
                              void wb.discardRun(item.run.runId);
                            }}
                            backgroundColor="backgroundHover"
                            borderWidth={1}
                            borderColor="#EF4444"
                          >
                            <Text fontSize={12} color="#EF4444" fontWeight="600">
                              {tr("丢弃断点", "Discard")}
                            </Text>
                          </Button>
                        </XStack>
                      </YStack>
                    );
                  })}
                </YStack>
              )}
            </YStack>
          </YStack>

          {/* RIGHT COLUMN: Live Hardware-Style Telemetry Dashboard + Timeline + Completion Summary */}
          <YStack flex={isWide ? 7 : undefined} width="100%" gap={16}>
            {/* Live Telemetry Header & Progress Bar */}
            <YStack
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="backgroundHover"
              gap={14}
            >
              <XStack justifyContent="space-between" alignItems="center" gap={8}>
                <YStack gap={2} flex={1}>
                  <Text fontSize={16} fontWeight="700" color="color">
                    {tr("实时跑分遥测仪表盘", "Live Telemetry Dashboard")}
                  </Text>
                  <Text fontSize={12} color="color" opacity={0.8}>
                    {currentStageText}
                  </Text>
                </YStack>
                <YStack
                  paddingHorizontal={10}
                  paddingVertical={4}
                  borderRadius={999}
                  backgroundColor={phaseBadge.color}
                >
                  <Text fontSize={11} fontWeight="700" color="#FFFFFF">
                    {phaseBadge.label}
                  </Text>
                </YStack>
              </XStack>

              {/* Progress Bar */}
              <YStack gap={6}>
                <XStack justifyContent="space-between" alignItems="center">
                  <Text fontSize={12} fontWeight="600" color="color" opacity={0.85}>
                    {tr("完成进度：", "Progress: ")}
                    {wb.liveSnapshot.completedLogicalUnits} /{" "}
                    {wb.liveSnapshot.totalLogicalUnits > 0
                      ? wb.liveSnapshot.totalLogicalUnits
                      : wb.plannedLogicalUnits}{" "}
                    {tr("逻辑单元", "units")}
                  </Text>
                  <Text fontSize={14} fontWeight="700" color="color">
                    {wb.liveSnapshot.percentComplete}%
                  </Text>
                </XStack>
                <YStack
                  width="100%"
                  height={12}
                  borderRadius={999}
                  backgroundColor="background"
                  borderWidth={1}
                  borderColor="borderColor"
                  overflow="hidden"
                >
                  <YStack
                    height="100%"
                    width={`${Math.max(0, Math.min(100, wb.liveSnapshot.percentComplete))}%`}
                    backgroundColor={phaseBadge.color}
                    borderRadius={999}
                  />
                </YStack>
              </YStack>

              {/* 5 Live Performance Cards */}
              <XStack gap={10} flexWrap="wrap">
                <YStack
                  flex={1}
                  minWidth={150}
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="borderColor"
                  backgroundColor="background"
                  gap={4}
                >
                  <Text fontSize={11} fontWeight="600" color="color" opacity={0.7}>
                    {tr("TTFT (首字延迟)", "TTFT (First Token)")}
                  </Text>
                  <Text fontSize={20} fontWeight="700" color="color">
                    {ttftDisplay}
                  </Text>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {ttftSub}
                  </Text>
                </YStack>

                <YStack
                  flex={1}
                  minWidth={150}
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="borderColor"
                  backgroundColor="background"
                  gap={4}
                >
                  <Text fontSize={11} fontWeight="600" color="color" opacity={0.7}>
                    {tr("Throughput (吞吐速率)", "Throughput")}
                  </Text>
                  <Text fontSize={20} fontWeight="700" color="color">
                    {throughputDisplay}
                  </Text>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {throughputSub}
                  </Text>
                </YStack>

                <YStack
                  flex={1}
                  minWidth={150}
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="borderColor"
                  backgroundColor="background"
                  gap={4}
                >
                  <Text fontSize={11} fontWeight="600" color="color" opacity={0.7}>
                    {tr("Total Latency (总耗时)", "Total Latency")}
                  </Text>
                  <Text fontSize={20} fontWeight="700" color="color">
                    {latencyDisplay}
                  </Text>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {latencySub}
                  </Text>
                </YStack>

                <YStack
                  flex={1}
                  minWidth={150}
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="borderColor"
                  backgroundColor="background"
                  gap={4}
                >
                  <Text fontSize={11} fontWeight="600" color="color" opacity={0.7}>
                    {tr("Success Rate (成功率)", "Success Rate")}
                  </Text>
                  <Text fontSize={20} fontWeight="700" color="color">
                    {successDisplay}
                  </Text>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {successSub}
                  </Text>
                </YStack>

                <YStack
                  flex={1}
                  minWidth={150}
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="borderColor"
                  backgroundColor="background"
                  gap={4}
                >
                  <Text fontSize={11} fontWeight="600" color="color" opacity={0.7}>
                    {tr("实时流式接收", "Live Stream Buffer")}
                  </Text>
                  <Text fontSize={20} fontWeight="700" color="color">
                    {streamDisplay}
                  </Text>
                  <Text fontSize={11} color="color" opacity={0.65}>
                    {streamSub}
                  </Text>
                </YStack>
              </XStack>

              {/* 429 / Retry Backoff Banner */}
              {wb.liveSnapshot.retryNotice !== null && (
                <YStack
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="#F59E0B"
                  backgroundColor="background"
                  gap={4}
                >
                  <Text fontSize={13} fontWeight="700" color="#F59E0B">
                    {tr("限流 / 异常退避等待中", "Rate Limit / Retry Backoff")} (
                    {wb.liveSnapshot.retryNotice.errorCode})
                  </Text>
                  <Text fontSize={12} color="color" opacity={0.85}>
                    {tr(
                      `题目「${wb.liveSnapshot.retryNotice.caseTitle}」将在约 ${Math.max(1, Math.ceil(wb.liveSnapshot.retryNotice.delayMs / 1000))} 秒后自动发起第 #${wb.liveSnapshot.retryNotice.nextAttempt} 次尝试。`,
                      `Case "${wb.liveSnapshot.retryNotice.caseTitle}" will retry (attempt #${wb.liveSnapshot.retryNotice.nextAttempt}) in ~${Math.max(1, Math.ceil(wb.liveSnapshot.retryNotice.delayMs / 1000))}s.`,
                    )}
                  </Text>
                </YStack>
              )}

              {/* Structured Error Diagnostic Banner */}
              {wb.activeError !== null && (
                <YStack
                  padding={12}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor="#EF4444"
                  backgroundColor="background"
                  gap={6}
                >
                  <XStack
                    justifyContent="space-between"
                    alignItems="center"
                    gap={8}
                  >
                    <Text fontSize={13} fontWeight="700" color="#EF4444" flex={1}>
                      {wb.activeError.headline}
                    </Text>
                    {wb.activeError.suggestedRoute === "/providers" && (
                      <Button
                        paddingVertical={6}
                        paddingHorizontal={10}
                        height="auto"
                        backgroundColor="accentBackground"
                        onPress={() =>
                          openProvidersForEdit(
                            wb.activeError?.code === "judge_failed"
                              ? wb.judgeProviderId
                              : wb.selectedProviderId,
                          )
                        }
                      >
                        <Text fontSize={11} fontWeight="700" color="accentColor">
                          {tr("前往模型配置页", "Open Providers")}
                        </Text>
                      </Button>
                    )}
                  </XStack>
                  <Text fontSize={12} color="color" opacity={0.85}>
                    {wb.activeError.detail}
                  </Text>
                  <Text fontSize={12} color="#F59E0B">
                    {tr("处理建议：", "Hint: ")}
                    {wb.activeError.actionHint}
                  </Text>
                </YStack>
              )}
            </YStack>

            {/* Completion Summary Card */}
            {wb.lastCompletedRun !== null && !wb.isRunning && (
              <YStack
                padding={16}
                borderRadius={14}
                borderWidth={2}
                borderColor={
                  wb.lastCompletedRun.status === "completed"
                    ? "#10B981"
                    : "#F59E0B"
                }
                backgroundColor="backgroundHover"
                gap={12}
              >
                <XStack
                  justifyContent="space-between"
                  alignItems="center"
                  flexWrap="wrap"
                  gap={8}
                >
                  <YStack gap={2}>
                    <Text fontSize={16} fontWeight="700" color="color">
                      {tr("最近跑分摘要", "Latest Run Summary")} ·{" "}
                      {wb.lastCompletedRun.plan.provider.displayName}
                    </Text>
                    <Text fontSize={12} color="color" opacity={0.75}>
                      Run ID: {wb.lastCompletedRun.runId} ·{" "}
                      {tr("状态：", "Status: ")}
                      {getRunStatusLabel(wb.lastCompletedRun.status, locale).text}
                    </Text>
                  </YStack>
                  {wb.lastCompletedRun !== null && (
                    <Button
                      backgroundColor="accentBackground"
                      onPress={() => openReport(wb.lastCompletedRun!.runId)}
                    >
                      <Text fontSize={13} fontWeight="700" color="accentColor">
                        {tr("查看详细评测报告 →", "Open Full Report →")}
                      </Text>
                    </Button>
                  )}
                </XStack>

                <XStack gap={10} flexWrap="wrap">
                  <YStack
                    flex={1}
                    minWidth={140}
                    padding={10}
                    borderRadius={10}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor="borderColor"
                    gap={2}
                  >
                    <Text fontSize={11} color="color" opacity={0.7}>
                      TTFT Mean / P95
                    </Text>
                    <Text fontSize={15} fontWeight="700" color="color">
                      {formatNumber(
                        wb.lastCompletedRun.performance.ttftMs.mean,
                        0,
                        "ms",
                      )}{" "}
                      /{" "}
                      {formatNumber(
                        wb.lastCompletedRun.performance.ttftMs.p95,
                        0,
                        "ms",
                      )}
                    </Text>
                  </YStack>

                  <YStack
                    flex={1}
                    minWidth={140}
                    padding={10}
                    borderRadius={10}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor="borderColor"
                    gap={2}
                  >
                    <Text fontSize={11} color="color" opacity={0.7}>
                      Throughput Mean / P95
                    </Text>
                    <Text fontSize={15} fontWeight="700" color="color">
                      {formatNumber(
                        wb.lastCompletedRun.performance
                          .throughputTokensPerSecond.mean,
                        1,
                        "tok/s",
                      )}{" "}
                      /{" "}
                      {formatNumber(
                        wb.lastCompletedRun.performance
                          .throughputTokensPerSecond.p95,
                        1,
                        "tok/s",
                      )}
                    </Text>
                  </YStack>

                  {wb.lastCompletedRun.aiqScore !== undefined && (
                    <YStack
                      flex={1}
                      minWidth={160}
                      padding={10}
                      borderRadius={10}
                      backgroundColor="background"
                      borderWidth={1}
                      borderColor="borderColor"
                      gap={2}
                    >
                      <Text fontSize={11} color="color" opacity={0.7}>
                        {tr("AIQ 总分", "Total AIQ")} ({wb.lastCompletedRun.aiqScore.algorithmVersion})
                      </Text>
                      <Text
                        fontSize={18}
                        fontWeight="700"
                        color={
                          wb.lastCompletedRun.aiqScore.eligible
                            ? "#10B981"
                            : "#F59E0B"
                        }
                      >
                        {wb.lastCompletedRun.aiqScore.eligible &&
                        wb.lastCompletedRun.aiqScore.totalAIQ !== null
                          ? `${wb.lastCompletedRun.aiqScore.totalAIQ} / 100`
                          : tr("暂不出总分 (Ineligible)", "Ineligible (Incomplete)")}
                      </Text>
                      {!wb.lastCompletedRun.aiqScore.eligible && (
                        <Text fontSize={11} color="#F59E0B">
                          {tr("缺失维度：", "Missing: ")}
                          {wb.lastCompletedRun.aiqScore.missingDimensions
                            .map((d) => getDimensionLabel(d, locale, true))
                            .join(isEn ? ", " : "、")}
                        </Text>
                      )}
                    </YStack>
                  )}
                </XStack>
              </YStack>
            )}

            {/* Live Structured Event Timeline (last 8 events) */}
            <YStack
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="backgroundHover"
              gap={10}
            >
              <XStack justifyContent="space-between" alignItems="center">
                <Text fontSize={16} fontWeight="700" color="color">
                  {tr("实时结构化事件时间线", "Live Event Timeline")}
                </Text>
                <Text fontSize={11} color="color" opacity={0.65}>
                  {tr("最近 8 条 · 不含密钥与原文片段", "Last 8 events · Zero secrets")}
                </Text>
              </XStack>

              {wb.liveSnapshot.timeline.length === 0 ? (
                <Text fontSize={12} color="color" opacity={0.65}>
                  {tr(
                    "点击“开始跑分”后，此处将实时记录启动、首字响应 (TTFT)、单题完成、429 退避计划、Checkpoint 落盘与判分事件。",
                    "Tap Start Benchmark to stream real-time start, TTFT, case completion, 429 retry backoff, checkpoint, and grading events here.",
                  )}
                </Text>
              ) : (
                <YStack gap={6}>
                  {wb.liveSnapshot.timeline.map((ev) => {
                    const tag = getTimelineTag(ev.kind);
                    return (
                      <XStack
                        key={ev.id}
                        paddingVertical={8}
                        paddingHorizontal={10}
                        borderRadius={8}
                        backgroundColor="background"
                        borderWidth={1}
                        borderColor="borderColor"
                        alignItems="center"
                        gap={8}
                      >
                        <Text
                          fontSize={11}
                          color="color"
                          opacity={0.55}
                          width={58}
                        >
                          {formatShortTime(ev.at)}
                        </Text>
                        <YStack
                          paddingHorizontal={6}
                          paddingVertical={2}
                          borderRadius={4}
                          backgroundColor={tag.color}
                          minWidth={48}
                          alignItems="center"
                        >
                          <Text fontSize={10} fontWeight="700" color="#FFFFFF">
                            {tag.tag}
                          </Text>
                        </YStack>
                        <YStack flex={1} gap={1}>
                          <Text fontSize={12} fontWeight="700" color="color">
                            {ev.label}
                          </Text>
                          <Text fontSize={11} color="color" opacity={0.8}>
                            {ev.detail}
                          </Text>
                        </YStack>
                      </XStack>
                    );
                  })}
                </YStack>
              )}
            </YStack>
          </YStack>
        </XStack>
      </YStack>
    </ScrollView>
  );
}
