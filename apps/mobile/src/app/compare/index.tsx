import { useCallback, useMemo, useState } from "react";
import { Link, useFocusEffect } from "expo-router";
import { Button, ScrollView, Text, XStack, YStack, useMedia } from "tamagui";
import type { RunResult, TokenCountSource } from "@aiqmeter/core";
import {
  AIQ_DIMENSION_META,
  AIQ_DIMENSION_ORDER,
  PerformanceBarChart,
  RadarChart,
  aiqScoreToRadarSeries,
  getSeriesStyle,
} from "@/components/charts";
import {
  formatConnectionModeLabel,
  formatTokenSourceLabel,
  loadDemoBenchmarkRuns,
  useCoreRuntime,
} from "@/services";

interface AIQComparabilityResult {
  readonly comparable: boolean;
  readonly reasons: readonly string[];
}

interface PerformanceComparabilityResult {
  readonly latencyComparable: boolean;
  readonly latencyReasons: readonly string[];
  readonly throughputComparable: boolean;
  readonly throughputReasons: readonly string[];
  readonly lowP95SampleRuns: readonly string[];
}

function formatRunShortLabel(run: RunResult): string {
  const datePart = run.startedAt.slice(0, 10);
  return `${run.plan.provider.displayName} (${datePart})`;
}

function formatMetric(
  value: number | null | undefined,
  decimals = 0,
  unit = "",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "N/A";
  }
  const formatted =
    decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals);
  return unit ? `${formatted} ${unit}` : formatted;
}

function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return "N/A";
  }
  return `${(rate * 100).toFixed(1)}%`;
}

function getSortedCaseSignature(run: RunResult): string {
  return [...run.plan.caseIds].sort().join("|");
}

function evaluateAIQComparability(
  runs: readonly RunResult[],
): AIQComparabilityResult {
  const reasons: string[] = [];
  if (runs.length < 2) {
    return { comparable: false, reasons: ["至少选择 2 条运行记录才能进行横向对比。"] };
  }

  const datasetIds = new Set(runs.map((r) => r.plan.datasetId));
  if (datasetIds.size > 1) {
    reasons.push(`题库 ID 不一致（${Array.from(datasetIds).join(" vs ")}）`);
  }

  const datasetVersions = new Set(runs.map((r) => r.plan.datasetVersion));
  if (datasetVersions.size > 1) {
    reasons.push(
      `题库版本不一致（${Array.from(datasetVersions).map((v) => `v${v}`).join(" vs ")}）`,
    );
  }

  const algoVersions = new Set(
    runs.map((r) => r.aiqScore?.algorithmVersion ?? "missing"),
  );
  if (algoVersions.has("missing")) {
    reasons.push("存在未包含 AIQ 评分的运行记录");
  } else if (algoVersions.size > 1) {
    reasons.push(`AIQ 算法版本不一致（${Array.from(algoVersions).join(" vs ")}）`);
  }

  const caseSignatures = new Set(runs.map(getSortedCaseSignature));
  if (caseSignatures.size > 1) {
    reasons.push("评测题目集合不一致（所选运行的 caseIds 不同）");
  }

  const roundCounts = new Set(runs.map((r) => r.plan.mode.logicalRounds));
  if (roundCounts.size > 1) {
    reasons.push(
      `计划逻辑轮次不一致（${Array.from(roundCounts).map((n) => `${n}x`).join(" vs ")}）`,
    );
  }

  const genParamHashes = new Set(
    runs.map((r) => r.plan.comparisonConfig.generationParametersSha256),
  );
  if (genParamHashes.size > 1) {
    reasons.push("生成参数指纹（generationParametersSha256）不一致");
  }

  const ineligibleRuns = runs.filter(
    (r) => !r.aiqScore || !r.aiqScore.eligible || r.aiqScore.totalAIQ === null,
  );
  if (ineligibleRuns.length > 0) {
    reasons.push(
      `存在未合格（eligible !== true）的运行：${ineligibleRuns
        .map((r) => r.plan.provider.displayName)
        .join("、")}`,
    );
  }

  return {
    comparable: reasons.length === 0,
    reasons,
  };
}

function collectRunTokenProfiles(run: RunResult): {
  readonly sources: readonly TokenCountSource[];
  readonly scopes: readonly string[];
  readonly eligibilities: readonly string[];
} {
  const sources = new Set<TokenCountSource>();
  const scopes = new Set<string>();
  const eligibilities = new Set<string>();

  for (const att of run.attempts) {
    if (att.status !== "succeeded" || !att.performance) continue;
    sources.add(att.performance.tokenCounts.source);
    scopes.add(att.performance.tokenCounts.scope);
    eligibilities.add(att.performance.tokenCounts.aggregateEligibility);
  }

  return {
    sources: Array.from(sources),
    scopes: Array.from(scopes),
    eligibilities: Array.from(eligibilities),
  };
}

function evaluatePerformanceComparability(
  runs: readonly RunResult[],
): PerformanceComparabilityResult {
  const latencyReasons: string[] = [];
  const throughputReasons: string[] = [];
  const lowP95SampleRuns: string[] = [];

  const connectionModes = new Set(runs.map((r) => r.plan.provider.connectionMode));
  if (connectionModes.size > 1) {
    latencyReasons.push(
      `路由模式不一致（${Array.from(connectionModes)
        .map((m) => formatConnectionModeLabel(m))
        .join(" vs ")}）——代理模式包含额外网络转发开销`,
    );
  }

  const platforms = new Set(runs.map((r) => r.plan.platform));
  if (platforms.size > 1) {
    latencyReasons.push(`运行平台不一致（${Array.from(platforms).join(" vs ")}）`);
  }

  const warmupPolicies = new Set(
    runs.map((r) => r.plan.comparisonConfig.warmupPolicy),
  );
  if (warmupPolicies.size > 1) {
    latencyReasons.push("Warmup 排除策略不一致");
  }

  const allSources = new Set<TokenCountSource>();
  const allScopes = new Set<string>();
  for (const run of runs) {
    const profile = collectRunTokenProfiles(run);
    for (const s of profile.sources) allSources.add(s);
    for (const sc of profile.scopes) allScopes.add(sc);

    const minPerfSample = Math.min(
      run.performance.ttftMs.sampleCount,
      run.performance.totalLatencyMs.sampleCount,
    );
    if (minPerfSample < 20) {
      lowP95SampleRuns.push(
        `${run.plan.provider.displayName} (TTFT n=${run.performance.ttftMs.sampleCount}, Latency n=${run.performance.totalLatencyMs.sampleCount})`,
      );
    }
  }

  if (allSources.size > 1) {
    throughputReasons.push(
      `Token 计数来源口径不一致（${Array.from(allSources)
        .map((s) => formatTokenSourceLabel(s))
        .join(" vs ")}）`,
    );
  }
  if (allScopes.size > 1) {
    throughputReasons.push(
      `Token 统计范围不一致（${Array.from(allScopes).join(" vs ")}，含 reasoning 与纯可见输出不可混排）`,
    );
  }

  return {
    latencyComparable: latencyReasons.length === 0,
    latencyReasons,
    throughputComparable: throughputReasons.length === 0,
    throughputReasons,
    lowP95SampleRuns,
  };
}

export default function CompareScreen() {
  const runtime = useCoreRuntime();
  const media = useMedia();
  const isWide = media.md || media.lg;

  const [runs, setRuns] = useState<readonly RunResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await runtime.runs.listRuns();
      const sorted = [...loaded].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      );
      setRuns(sorted);
      setSelectedIds((prev) => {
        const stillValid = prev.filter((id) =>
          sorted.some((r) => r.runId === id),
        );
        if (stillValid.length >= 2) {
          return stillValid;
        }
        return sorted.slice(0, 2).map((r) => r.runId);
      });
    } finally {
      setLoading(false);
    }
  }, [runtime]);

  useFocusEffect(
    useCallback(() => {
      void loadRuns();
    }, [loadRuns]),
  );

  const toggleRunSelection = useCallback((runId: string) => {
    setSelectedIds((prev) =>
      prev.includes(runId)
        ? prev.filter((id) => id !== runId)
        : [...prev, runId],
    );
  }, []);

  const selectedRuns = useMemo(
    () =>
      selectedIds
        .map((id) => runs.find((r) => r.runId === id))
        .filter((r): r is RunResult => r !== undefined),
    [runs, selectedIds],
  );

  const aiqCheck = useMemo(
    () => evaluateAIQComparability(selectedRuns),
    [selectedRuns],
  );

  const perfCheck = useMemo(
    () => evaluatePerformanceComparability(selectedRuns),
    [selectedRuns],
  );

  const radarSeries = useMemo(
    () =>
      selectedRuns.map((run) =>
        aiqScoreToRadarSeries({
          id: run.runId,
          label: formatRunShortLabel(run),
          ...(run.aiqScore ? { aiqScore: run.aiqScore } : {}),
        }),
      ),
    [selectedRuns],
  );

  const perfBarItems = useMemo(
    () =>
      selectedRuns.map((run) => ({
        id: run.runId,
        label: run.plan.provider.displayName,
        subLabel: `${run.plan.provider.model} · ${run.plan.provider.connectionMode}`,
        performance: run.performance,
      })),
    [selectedRuns],
  );

  if (!loading && runs.length < 2) {
    return (
      <ScrollView
        flex={1}
        backgroundColor="background"
        contentContainerStyle={{
          padding: 16,
          alignItems: "center",
          flexGrow: 1,
          justifyContent: "center",
        }}
      >
        <YStack
          width="100%"
          maxWidth={560}
          padding={24}
          borderRadius={16}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="backgroundHover"
          alignItems="center"
          gap={14}
        >
          <Text fontSize={22} fontWeight="700" color="color" textAlign="center">
            至少需要 2 条跑分记录才能横向对比
          </Text>
          <Text
            fontSize={14}
            color="color"
            opacity={0.78}
            textAlign="center"
            lineHeight="21px"
          >
            当前本地共有 {runs.length} 条历史运行记录。完成至少两次评测后，即可在此按 ADR-002 公平可比性规则叠加 5 维雷达图与性能柱状图。
          </Text>
          <XStack gap={12} flexWrap="wrap" justifyContent="center" marginTop={4}>
            <Link href="/benchmark" asChild>
              <Button backgroundColor="accentBackground">
                <Text color="accentColor" fontWeight="700">
                  前往跑分工作台
                </Text>
              </Button>
            </Link>
            <Link href="/reports" asChild>
              <Button
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text color="color">查看已有报告</Text>
              </Button>
            </Link>
            <Button
              backgroundColor="background"
              borderWidth={1}
              borderColor="#38BDF8"
              onPress={() => {
                void loadDemoBenchmarkRuns(runtime).then(() => loadRuns());
              }}
            >
              <Text color="#38BDF8" fontWeight="700">
                载入示例评测数据
              </Text>
            </Button>
          </XStack>
        </YStack>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      flex={1}
      backgroundColor="background"
      contentContainerStyle={{
        padding: 16,
        alignItems: "center",
      }}
    >
      <YStack width="100%" maxWidth={1280} gap={16}>
        {/* Header */}
        <XStack
          justifyContent="space-between"
          alignItems="center"
          flexWrap="wrap"
          gap={12}
        >
          <YStack gap={2}>
            <Text fontSize={24} fontWeight="700" color="color">
              多模型横向对比
            </Text>
            <Text fontSize={13} color="color" opacity={0.75}>
              勾选 2 个及以上历史运行记录；系统严格执行 ADR-002 同口径可比性校验
            </Text>
          </YStack>
          <XStack gap={8} flexWrap="wrap">
            <Link href="/reports" asChild>
              <Button
                backgroundColor="backgroundHover"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text color="color" fontSize={13}>
                  返回报告列表
                </Text>
              </Button>
            </Link>
            <Link href="/benchmark" asChild>
              <Button backgroundColor="accentBackground">
                <Text color="accentColor" fontWeight="700" fontSize={13}>
                  新建跑分
                </Text>
              </Button>
            </Link>
          </XStack>
        </XStack>

        {/* Run Selector */}
        <YStack
          gap={10}
          padding={14}
          borderRadius={14}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="backgroundHover"
        >
          <XStack justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={8}>
            <Text fontSize={14} fontWeight="700" color="color">
              选择待对比的运行记录（已选 {selectedRuns.length} / {runs.length}）
            </Text>
            <XStack gap={8}>
              <Button
                size="sm"
                onPress={() => setSelectedIds(runs.slice(0, 2).map((r) => r.runId))}
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={11} color="color">
                  选最近 2 条
                </Text>
              </Button>
              <Button
                size="sm"
                onPress={() => setSelectedIds([])}
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={11} color="color">
                  清空选择
                </Text>
              </Button>
            </XStack>
          </XStack>

          <XStack gap={8} flexWrap="wrap">
            {runs.map((run) => {
              const selectedIdx = selectedIds.indexOf(run.runId);
              const isSelected = selectedIdx >= 0;
              const style = isSelected ? getSeriesStyle(selectedIdx) : null;
              const aiqBadge =
                run.aiqScore?.eligible && run.aiqScore.totalAIQ !== null
                  ? `AIQ ${run.aiqScore.totalAIQ.toFixed(1)}`
                  : "AIQ N/A";

              return (
                <Button
                  key={run.runId}
                  size="md"
                  onPress={() => toggleRunSelection(run.runId)}
                  backgroundColor={isSelected ? "background" : "backgroundHover"}
                  borderWidth={isSelected ? 2 : 1}
                  borderColor={
                    style ? (style.stroke as `#${string}`) : "borderColor"
                  }
                >
                  <XStack alignItems="center" gap={6}>
                    <Text
                      fontSize={12}
                      fontWeight="700"
                      color={
                        style ? (style.stroke as `#${string}`) : "color"
                      }
                    >
                      {isSelected ? "✓" : "+"} {run.plan.provider.displayName}
                    </Text>
                    <Text fontSize={11} color="color" opacity={0.7}>
                      {aiqBadge} · {run.plan.provider.connectionMode}
                    </Text>
                  </XStack>
                </Button>
              );
            })}
          </XStack>
        </YStack>

        {selectedRuns.length < 2 ? (
          <YStack
            padding={20}
            borderRadius={14}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            alignItems="center"
            gap={8}
          >
            <Text fontSize={15} fontWeight="700" color="color">
              请至少勾选 2 条运行记录
            </Text>
            <Text fontSize={13} color="color" opacity={0.75}>
              勾选完成后将自动执行 AIQ 雷达可比性校验与性能口径校验。
            </Text>
          </YStack>
        ) : (
          <YStack gap={16}>
            {/* ADR-002 AIQ Comparability Section */}
            {aiqCheck.comparable ? (
              <YStack gap={10}>
                <XStack
                  padding={12}
                  borderRadius={12}
                  backgroundColor="#064E3B"
                  borderWidth={1}
                  borderColor="#10B981"
                  alignItems="center"
                  justifyContent="space-between"
                  flexWrap="wrap"
                  gap={8}
                >
                  <Text fontSize={13} fontWeight="700" color="#D1FAE5">
                    ✓ AIQ 可比性校验通过：题库、版本、题目集合、轮次、生成参数与算法版本均一致，且全部合格，支持公平叠加对比
                  </Text>
                </XStack>

                <RadarChart
                  title="多模型 5 维能力叠加雷达图"
                  subtitle="色盲可辨色板 + 区分实/虚线型，支持屏幕阅读器数值表格"
                  series={radarSeries}
                />
              </YStack>
            ) : (
              <YStack
                gap={12}
                padding={16}
                borderRadius={14}
                borderWidth={2}
                borderColor="#F59E0B"
                backgroundColor="backgroundHover"
              >
                <XStack alignItems="center" gap={10} flexWrap="wrap">
                  <XStack
                    paddingHorizontal={10}
                    paddingVertical={4}
                    borderRadius={999}
                    backgroundColor="#92400E"
                  >
                    <Text fontSize={12} fontWeight="700" color="#FEF3C7">
                      不可直接排名
                    </Text>
                  </XStack>
                  <Text fontSize={15} fontWeight="700" color="color">
                    AIQ 雷达叠加已禁用（不满足 ADR-002 公平可比前提）
                  </Text>
                </XStack>

                <YStack gap={4}>
                  {aiqCheck.reasons.map((reason, idx) => (
                    <Text key={idx} fontSize={12} color="#F59E0B">
                      • {reason}
                    </Text>
                  ))}
                </YStack>

                <Text fontSize={12} color="color" opacity={0.75}>
                  以下仍并排展示各次运行的原始 AIQ 与 5 维数值卡片，仅供参考，请勿据此直接排名：
                </Text>

                <XStack gap={12} flexWrap="wrap">
                  {selectedRuns.map((run, idx) => {
                    const style = getSeriesStyle(idx);
                    const eligible =
                      run.aiqScore?.eligible === true &&
                      run.aiqScore.totalAIQ !== null;
                    return (
                      <YStack
                        key={run.runId}
                        flex={1}
                        minWidth={230}
                        padding={12}
                        borderRadius={10}
                        borderWidth={1}
                        borderColor={style.stroke as `#${string}`}
                        backgroundColor="background"
                        gap={6}
                      >
                        <Text
                          fontSize={14}
                          fontWeight="700"
                          color={style.stroke as `#${string}`}
                        >
                          {run.plan.provider.displayName}
                        </Text>
                        <Text fontSize={11} color="color" opacity={0.7}>
                          {run.plan.datasetId} v{run.plan.datasetVersion} ·{" "}
                          {run.aiqScore?.algorithmVersion ?? "无 AIQ"} ·{" "}
                          {run.plan.mode.logicalRounds}x
                        </Text>
                        <Text
                          fontSize={20}
                          fontWeight="700"
                          color={eligible ? "color" : "#F59E0B"}
                        >
                          {eligible && run.aiqScore?.totalAIQ !== null
                            ? `AIQ ${run.aiqScore.totalAIQ.toFixed(2)}`
                            : "AIQ N/A (未合格)"}
                        </Text>
                        <YStack gap={2} marginTop={4}>
                          {AIQ_DIMENSION_ORDER.map((dim) => {
                            const val =
                              run.aiqScore?.dimensions[dim].normalizedScore ??
                              null;
                            return (
                              <XStack key={dim} justifyContent="space-between">
                                <Text fontSize={11} color="color" opacity={0.75}>
                                  {AIQ_DIMENSION_META[dim].labelZh}
                                </Text>
                                <Text fontSize={11} fontWeight="600" color="color">
                                  {val !== null ? val.toFixed(1) : "N/A"}
                                </Text>
                              </XStack>
                            );
                          })}
                        </YStack>
                      </YStack>
                    );
                  })}
                </XStack>
              </YStack>
            )}

            {/* Performance Comparability Notices */}
            {!perfCheck.latencyComparable ||
            !perfCheck.throughputComparable ||
            perfCheck.lowP95SampleRuns.length > 0 ? (
              <YStack
                gap={8}
                padding={14}
                borderRadius={12}
                borderWidth={1}
                borderColor="#F59E0B"
                backgroundColor="backgroundHover"
              >
                <Text fontSize={14} fontWeight="700" color="#F59E0B">
                  性能对比口径与样本提示（ADR-002）
                </Text>
                {perfCheck.latencyReasons.map((r, i) => (
                  <Text key={`lat-${i}`} fontSize={12} color="color" opacity={0.9}>
                    • [延迟不可直接排名] {r}
                  </Text>
                ))}
                {perfCheck.throughputReasons.map((r, i) => (
                  <Text key={`tps-${i}`} fontSize={12} color="color" opacity={0.9}>
                    • [吞吐口径差异] {r}
                  </Text>
                ))}
                {perfCheck.lowP95SampleRuns.length > 0 ? (
                  <Text fontSize={12} color="#F59E0B">
                    • [P95 样本不足 (n &lt; 20)] 以下运行的 P95 仅作展示参考，不可下稳定性结论：
                    {perfCheck.lowP95SampleRuns.join("；")}
                  </Text>
                ) : null}
              </YStack>
            ) : null}

            {/* Performance Bar Chart */}
            <PerformanceBarChart
              items={perfBarItems}
              title="性能横向对比柱状图（TTFT / Throughput / Total Latency / Success Rate）"
            />

            {/* Detailed Metric Comparison Table */}
            <YStack
              gap={10}
              padding={16}
              borderRadius={14}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="backgroundHover"
            >
              <Text fontSize={15} fontWeight="700" color="color">
                详细指标横向对比表
              </Text>

              <ScrollView horizontal showsHorizontalScrollIndicator>
                <YStack minWidth={isWide ? 760 : 640} gap={6}>
                  <XStack
                    paddingBottom={8}
                    borderBottomWidth={1}
                    borderBottomColor="borderColor"
                  >
                    <Text width={150} fontSize={12} fontWeight="700" color="color" opacity={0.75}>
                      指标项
                    </Text>
                    {selectedRuns.map((run, idx) => {
                      const style = getSeriesStyle(idx);
                      return (
                        <Text
                          key={run.runId}
                          width={165}
                          fontSize={12}
                          fontWeight="700"
                          color={style.stroke as `#${string}`}
                          numberOfLines={1}
                        >
                          {run.plan.provider.displayName}
                        </Text>
                      );
                    })}
                  </XStack>

                  {[
                    {
                      label: "模型标识",
                      render: (r: RunResult) => r.plan.provider.model,
                    },
                    {
                      label: "路由模式",
                      render: (r: RunResult) =>
                        formatConnectionModeLabel(r.plan.provider.connectionMode),
                    },
                    {
                      label: "运行平台 / 轮次",
                      render: (r: RunResult) =>
                        `${r.plan.platform} · ${r.plan.mode.logicalRounds}x`,
                    },
                    {
                      label: "题库版本",
                      render: (r: RunResult) =>
                        `${r.plan.datasetId} v${r.plan.datasetVersion}`,
                    },
                    {
                      label: "AIQ 总分",
                      render: (r: RunResult) =>
                        r.aiqScore?.eligible && r.aiqScore.totalAIQ !== null
                          ? `${r.aiqScore.totalAIQ.toFixed(2)} (${r.aiqScore.algorithmVersion})`
                          : "N/A (未合格)",
                    },
                    {
                      label: "TTFT 均值 / P95",
                      render: (r: RunResult) => {
                        const s = r.performance.ttftMs;
                        const low = s.sampleCount < 20 ? " [样本不足]" : "";
                        return `${formatMetric(s.mean, 0, "ms")} / ${formatMetric(s.p95, 0, "ms")}${low}`;
                      },
                    },
                    {
                      label: "Throughput 均值 / P95",
                      render: (r: RunResult) => {
                        const s = r.performance.throughputTokensPerSecond;
                        const low = s.sampleCount < 20 ? " [样本不足]" : "";
                        return `${formatMetric(s.mean, 1, "tok/s")} / ${formatMetric(s.p95, 1, "tok/s")}${low}`;
                      },
                    },
                    {
                      label: "Total Latency 均值 / P95",
                      render: (r: RunResult) => {
                        const s = r.performance.totalLatencyMs;
                        const low = s.sampleCount < 20 ? " [样本不足]" : "";
                        return `${formatMetric(s.mean, 0, "ms")} / ${formatMetric(s.p95, 0, "ms")}${low}`;
                      },
                    },
                    {
                      label: "终态成功率",
                      render: (r: RunResult) =>
                        `${formatPercent(r.performance.successRate)} (${r.performance.successfulUnitCount}/${r.performance.eligibleTerminalUnitCount})`,
                    },
                  ].map((row) => (
                    <XStack
                      key={row.label}
                      paddingVertical={6}
                      borderBottomWidth={1}
                      borderBottomColor="borderColor"
                    >
                      <Text width={150} fontSize={12} color="color" opacity={0.8}>
                        {row.label}
                      </Text>
                      {selectedRuns.map((run) => (
                        <Text
                          key={`${row.label}-${run.runId}`}
                          width={165}
                          fontSize={12}
                          color="color"
                          paddingRight={8}
                        >
                          {row.render(run)}
                        </Text>
                      ))}
                    </XStack>
                  ))}
                </YStack>
              </ScrollView>
            </YStack>
          </YStack>
        )}
      </YStack>
    </ScrollView>
  );
}
