import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Button,
  Input,
  ScrollView,
  Text,
  XStack,
  YStack,
  useMedia,
} from "tamagui";
import {
  exportRunToMarkdown,
  type BenchmarkCase,
  type CaseAttemptResult,
  type MetricSummary,
  type ProviderSnapshot,
  type RunId,
  type RunResult,
  type RunStatus,
} from "@aiqmeter/core";
import {
  AIQ_DIMENSION_META,
  AIQGaugeChart,
  RadarChart,
  aiqScoreToRadarSeries,
} from "@/components/charts";
import { DEFAULT_BENCHMARK_DATASET } from "@/datasets/default-dataset";
import { formatTokenSourceLabel, useCoreRuntime } from "@/services";

type StatusFilter = "all" | "completed" | "partial" | "interrupted";

interface CaseUnitGroup {
  readonly unitKey: string;
  readonly caseId: string;
  readonly logicalRound: number;
  readonly finalAttempt: CaseAttemptResult;
  readonly priorRetries: readonly CaseAttemptResult[];
  readonly caseMeta?: BenchmarkCase;
}

function formatIsoDateTime(iso: string | undefined): string {
  if (!iso) return "--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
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

function getStatusBadgeMeta(status: RunStatus): {
  readonly label: string;
  readonly bg: string;
  readonly fg: string;
} {
  switch (status) {
    case "completed":
      return { label: "已完成", bg: "#065F46", fg: "#D1FAE5" };
    case "completed_with_failures":
      return { label: "部分完成", bg: "#78350F", fg: "#FEF3C7" };
    case "cancelled":
      return { label: "已取消", bg: "#78350F", fg: "#FEF3C7" };
    case "paused":
      return { label: "已暂停", bg: "#78350F", fg: "#FEF3C7" };
    case "failed":
      return { label: "失败", bg: "#7F1D1D", fg: "#FEE2E2" };
    case "running":
      return { label: "运行中", bg: "#1E3A8A", fg: "#DBEAFE" };
    case "planned":
      return { label: "待执行", bg: "#334155", fg: "#F1F5F9" };
  }
}

function getRouteBadgeMeta(mode: ProviderSnapshot["connectionMode"]): {
  readonly shortLabel: string;
  readonly detailLabel: string;
  readonly isProxy: boolean;
} {
  switch (mode) {
    case "direct":
      return {
        shortLabel: "direct · 直连",
        detailLabel: "直连模式（无代理转发开销）",
        isProxy: false,
      };
    case "cors_proxy":
      return {
        shortLabel: "cors_proxy · 代理",
        detailLabel: "CORS Proxy 代理模式（包含代理网络转发开销）",
        isProxy: true,
      };
    case "local":
      return {
        shortLabel: "local · 本地端侧",
        detailLabel: "本地端侧推理（无云端网络开销）",
        isProxy: false,
      };
  }
}

function matchesStatusFilter(status: RunStatus, filter: StatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "completed") return status === "completed";
  if (filter === "partial") return status === "completed_with_failures";
  return (
    status === "failed" ||
    status === "cancelled" ||
    status === "paused" ||
    status === "running" ||
    status === "planned"
  );
}

function groupAttemptsByUnit(
  attempts: readonly CaseAttemptResult[],
  caseMap: ReadonlyMap<string, BenchmarkCase>,
): readonly CaseUnitGroup[] {
  const byUnit = new Map<string, CaseAttemptResult[]>();
  const unitOrder: string[] = [];

  for (const att of attempts) {
    const key = `${att.caseId}::r${att.logicalRound}`;
    const existing = byUnit.get(key);
    if (existing) {
      existing.push(att);
    } else {
      byUnit.set(key, [att]);
      unitOrder.push(key);
    }
  }

  const groups: CaseUnitGroup[] = [];
  for (const unitKey of unitOrder) {
    const list = byUnit.get(unitKey);
    if (!list || list.length === 0) continue;
    const sorted = [...list].sort((a, b) => a.attempt - b.attempt);
    const finalAttempt = sorted[sorted.length - 1]!;
    const priorRetries = sorted.slice(0, -1);
    const caseMeta = caseMap.get(finalAttempt.caseId);
    groups.push({
      unitKey,
      caseId: finalAttempt.caseId,
      logicalRound: finalAttempt.logicalRound,
      finalAttempt,
      priorRetries,
      ...(caseMeta ? { caseMeta } : {}),
    });
  }
  return groups;
}

function MetricCard({
  title,
  primary,
  summary,
  unit,
  decimals,
  footnote,
}: {
  readonly title: string;
  readonly primary: string;
  readonly summary?: MetricSummary;
  readonly unit?: string;
  readonly decimals?: number;
  readonly footnote?: string;
}) {
  const lowP95Sample = summary !== undefined && summary.sampleCount < 20;
  return (
    <YStack
      flex={1}
      minWidth={165}
      padding={14}
      borderRadius={12}
      borderWidth={1}
      borderColor="borderColor"
      backgroundColor="backgroundHover"
      gap={6}
    >
      <Text fontSize={12} fontWeight="600" color="color" opacity={0.75}>
        {title}
      </Text>
      <Text fontSize={22} fontWeight="700" color="color">
        {primary}
      </Text>
      {summary ? (
        <YStack gap={3}>
          <XStack alignItems="center" gap={6} flexWrap="wrap">
            <Text fontSize={12} color="color" opacity={0.85}>
              P95: {formatMetric(summary.p95, decimals ?? 0, unit ?? "")}
            </Text>
            {lowP95Sample ? (
              <XStack
                paddingHorizontal={6}
                paddingVertical={1}
                borderRadius={6}
                backgroundColor="#78350F"
              >
                <Text fontSize={10} fontWeight="600" color="#FEF3C7">
                  样本不足 (n={summary.sampleCount})
                </Text>
              </XStack>
            ) : (
              <Text fontSize={11} color="color" opacity={0.65}>
                n={summary.sampleCount}
              </Text>
            )}
          </XStack>
          <Text fontSize={11} color="color" opacity={0.6}>
            范围：{formatMetric(summary.min, decimals ?? 0, unit ?? "")} ~{" "}
            {formatMetric(summary.max, decimals ?? 0, unit ?? "")}
          </Text>
        </YStack>
      ) : null}
      {footnote ? (
        <Text fontSize={11} color="color" opacity={0.65}>
          {footnote}
        </Text>
      ) : null}
    </YStack>
  );
}

export default function ReportsScreen() {
  const runtime = useCoreRuntime();
  const media = useMedia();
  const isWide = media.md || media.lg;
  const params = useLocalSearchParams<{ runId?: string | string[] }>();
  const requestedRunId = Array.isArray(params.runId)
    ? params.runId[0]
    : params.runId;

  const [runs, setRuns] = useState<readonly RunResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expandedUnits, setExpandedUnits] = useState<Readonly<Record<string, boolean>>>({});
  const [showExportPreview, setShowExportPreview] = useState(false);
  const [caseMap, setCaseMap] = useState<ReadonlyMap<string, BenchmarkCase>>(
    () => new Map(DEFAULT_BENCHMARK_DATASET.cases.map((c) => [c.id, c])),
  );

  const loadRunsAndDatasets = useCallback(async () => {
    setLoading(true);
    try {
      const [loadedRuns, datasets] = await Promise.all([
        runtime.runs.listRuns(),
        runtime.datasets.listDatasets(),
      ]);
      const sorted = [...loadedRuns].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      );
      setRuns(sorted);

      const mergedCases = new Map<string, BenchmarkCase>();
      for (const c of DEFAULT_BENCHMARK_DATASET.cases) {
        mergedCases.set(c.id, c);
      }
      for (const ds of datasets) {
        for (const c of ds.cases) {
          mergedCases.set(c.id, c);
        }
      }
      setCaseMap(mergedCases);

      setSelectedRunId((current) => {
        if (requestedRunId && sorted.some((r) => r.runId === requestedRunId)) {
          return requestedRunId;
        }
        if (current && sorted.some((r) => r.runId === current)) {
          return current;
        }
        return sorted[0]?.runId ?? null;
      });
    } finally {
      setLoading(false);
    }
  }, [runtime, requestedRunId]);

  useFocusEffect(
    useCallback(() => {
      void loadRunsAndDatasets();
    }, [loadRunsAndDatasets]),
  );

  useEffect(() => {
    if (requestedRunId && runs.some((r) => r.runId === requestedRunId)) {
      setSelectedRunId(requestedRunId);
    }
  }, [requestedRunId, runs]);

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((run) => {
      if (!matchesStatusFilter(run.status, statusFilter)) {
        return false;
      }
      if (!q) return true;
      const haystack =
        `${run.plan.provider.displayName} ${run.plan.provider.model} ${run.plan.provider.vendor ?? ""} ${run.runId}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [runs, searchQuery, statusFilter]);

  const activeRun = useMemo(() => {
    if (selectedRunId) {
      const found = runs.find((r) => r.runId === selectedRunId);
      if (found) return found;
    }
    return filteredRuns[0] ?? runs[0] ?? null;
  }, [runs, filteredRuns, selectedRunId]);

  const unitGroups = useMemo(
    () => (activeRun ? groupAttemptsByUnit(activeRun.attempts, caseMap) : []),
    [activeRun, caseMap],
  );

  const exportMarkdownPreview = useMemo(() => {
    if (!activeRun || !showExportPreview) return "";
    return exportRunToMarkdown(activeRun, {
      includeRawOutputs: false,
      includeJudgeRationale: false,
      includeProgressLog: false,
    });
  }, [activeRun, showExportPreview]);

  const handleDeleteRun = useCallback(
    async (runId: RunId) => {
      await runtime.runs.deleteRun(runId);
      setConfirmDeleteId(null);
      setExpandedUnits({});
      await loadRunsAndDatasets();
    },
    [runtime, loadRunsAndDatasets],
  );

  const toggleUnitExpanded = useCallback((unitKey: string) => {
    setExpandedUnits((prev) => ({
      ...prev,
      [unitKey]: !prev[unitKey],
    }));
  }, []);

  if (!loading && runs.length === 0) {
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
            暂无评测报告与历史记录
          </Text>
          <Text
            fontSize={14}
            color="color"
            opacity={0.78}
            textAlign="center"
            lineHeight={21}
          >
            完成首次性能或 AIQ 智商跑分后，系统将自动在本地保存完整的 AIQ 仪表盘、5 维能力雷达、性能指标与逐题答题判分证据。
          </Text>
          <XStack gap={12} flexWrap="wrap" justifyContent="center" marginTop={6}>
            <Link href="/benchmark" asChild>
              <Button backgroundColor="accentBackground">
                <Text color="accentColor" fontWeight="700">
                  前往开始跑分
                </Text>
              </Button>
            </Link>
            <Link href="/providers" asChild>
              <Button
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text color="color">先配置模型接口</Text>
              </Button>
            </Link>
          </XStack>
        </YStack>
      </ScrollView>
    );
  }

  const routeMeta = activeRun
    ? getRouteBadgeMeta(activeRun.plan.provider.connectionMode)
    : null;
  const activeStatusBadge = activeRun
    ? getStatusBadgeMeta(activeRun.status)
    : null;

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
        {/* Top bar */}
        <XStack
          justifyContent="space-between"
          alignItems="center"
          flexWrap="wrap"
          gap={12}
        >
          <YStack gap={2}>
            <Text fontSize={24} fontWeight="700" color="color">
              评测报告与历史记录
            </Text>
            <Text fontSize={13} color="color" opacity={0.75}>
              本地持久化共 {runs.length} 条运行记录 · 所有分数直接消费 Core RunResult，无 UI 重算
            </Text>
          </YStack>
          <XStack gap={10} flexWrap="wrap">
            <Link href="/compare" asChild>
              <Button backgroundColor="accentBackground">
                <Text color="accentColor" fontWeight="700" fontSize={13}>
                  多模型横向对比
                </Text>
              </Button>
            </Link>
            <Link href="/benchmark" asChild>
              <Button
                backgroundColor="backgroundHover"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text color="color" fontSize={13}>
                  新建跑分
                </Text>
              </Button>
            </Link>
          </XStack>
        </XStack>

        <XStack
          flexDirection={isWide ? "row" : "column"}
          gap={16}
          alignItems="flex-start"
        >
          {/* Left / Top History Sidebar */}
          <YStack
            width={isWide ? 340 : "100%"}
            gap={12}
            padding={14}
            borderRadius={14}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
          >
            <XStack justifyContent="space-between" alignItems="center">
              <Text fontSize={14} fontWeight="700" color="color">
                历史记录（{filteredRuns.length}/{runs.length}）
              </Text>
              <Button
                size="sm"
                onPress={() => void loadRunsAndDatasets()}
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={11} color="color">
                  刷新
                </Text>
              </Button>
            </XStack>

            <Input
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="按模型名 / 厂商 / Run ID 筛选..."
              backgroundColor="background"
              borderColor="borderColor"
              color="color"
              size="md"
            />

            <XStack gap={6} flexWrap="wrap">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "completed", label: "已完成" },
                  { id: "partial", label: "部分完成" },
                  { id: "interrupted", label: "中断/失败" },
                ] as const
              ).map((chip) => {
                const active = statusFilter === chip.id;
                return (
                  <Button
                    key={chip.id}
                    size="sm"
                    onPress={() => setStatusFilter(chip.id)}
                    backgroundColor={active ? "accentBackground" : "background"}
                    borderWidth={1}
                    borderColor={active ? "accentBackground" : "borderColor"}
                  >
                    <Text
                      fontSize={11}
                      fontWeight={active ? "700" : "500"}
                      color={active ? "accentColor" : "color"}
                    >
                      {chip.label}
                    </Text>
                  </Button>
                );
              })}
            </XStack>

            {filteredRuns.length === 0 ? (
              <Text fontSize={12} color="color" opacity={0.7} paddingVertical={8}>
                没有符合当前筛选条件的历史记录。
              </Text>
            ) : (
              <YStack gap={8}>
                {filteredRuns.map((run) => {
                  const isSelected = activeRun?.runId === run.runId;
                  const statusBadge = getStatusBadgeMeta(run.status);
                  const runRoute = getRouteBadgeMeta(
                    run.plan.provider.connectionMode,
                  );
                  const aiqText =
                    run.aiqScore?.eligible && run.aiqScore.totalAIQ !== null
                      ? `AIQ ${run.aiqScore.totalAIQ.toFixed(2)}`
                      : "AIQ N/A";
                  const ttftText = formatMetric(
                    run.performance.ttftMs.mean,
                    0,
                    "ms",
                  );
                  const tpsText = formatMetric(
                    run.performance.throughputTokensPerSecond.mean,
                    1,
                    "tok/s",
                  );
                  const isConfirmingDelete = confirmDeleteId === run.runId;

                  return (
                    <YStack
                      key={run.runId}
                      padding={12}
                      borderRadius={10}
                      borderWidth={isSelected ? 2 : 1}
                      borderColor={isSelected ? "accentBackground" : "borderColor"}
                      backgroundColor="background"
                      gap={6}
                    >
                      <XStack
                        justifyContent="space-between"
                        alignItems="center"
                        gap={8}
                      >
                        <Text
                          flex={1}
                          fontSize={13}
                          fontWeight="700"
                          color="color"
                          numberOfLines={1}
                          onPress={() => {
                            setSelectedRunId(run.runId);
                            setShowExportPreview(false);
                          }}
                        >
                          {run.plan.provider.displayName}
                        </Text>
                        <XStack
                          paddingHorizontal={6}
                          paddingVertical={2}
                          borderRadius={6}
                          backgroundColor={statusBadge.bg as `#${string}`}
                        >
                          <Text
                            fontSize={10}
                            fontWeight="600"
                            color={statusBadge.fg as `#${string}`}
                          >
                            {statusBadge.label}
                          </Text>
                        </XStack>
                      </XStack>

                      <Text fontSize={11} color="color" opacity={0.7} numberOfLines={1}>
                        {run.plan.provider.model} · {runRoute.shortLabel}
                      </Text>

                      <XStack gap={10} flexWrap="wrap">
                        <Text fontSize={11} fontWeight="600" color="#38BDF8">
                          {aiqText}
                        </Text>
                        <Text fontSize={11} color="color" opacity={0.8}>
                          TTFT {ttftText}
                        </Text>
                        <Text fontSize={11} color="color" opacity={0.8}>
                          {tpsText}
                        </Text>
                      </XStack>

                      <XStack
                        justifyContent="space-between"
                        alignItems="center"
                        marginTop={2}
                      >
                        <Text fontSize={10} color="color" opacity={0.55}>
                          {formatIsoDateTime(run.startedAt)}
                        </Text>
                        <XStack gap={6}>
                          <Button
                            size="xs"
                            onPress={() => {
                              setSelectedRunId(run.runId);
                              setShowExportPreview(false);
                            }}
                            backgroundColor={
                              isSelected ? "accentBackground" : "backgroundHover"
                            }
                            borderWidth={1}
                            borderColor="borderColor"
                          >
                            <Text
                              fontSize={10}
                              color={isSelected ? "accentColor" : "color"}
                            >
                              {isSelected ? "当前" : "查看"}
                            </Text>
                          </Button>
                          {isConfirmingDelete ? (
                            <XStack gap={4}>
                              <Button
                                size="xs"
                                backgroundColor="#991B1B"
                                onPress={() => void handleDeleteRun(run.runId)}
                              >
                                <Text fontSize={10} color="#FEE2E2" fontWeight="700">
                                  确认删除
                                </Text>
                              </Button>
                              <Button
                                size="xs"
                                backgroundColor="backgroundHover"
                                onPress={() => setConfirmDeleteId(null)}
                              >
                                <Text fontSize={10} color="color">
                                  取消
                                </Text>
                              </Button>
                            </XStack>
                          ) : (
                            <Button
                              size="xs"
                              backgroundColor="backgroundHover"
                              borderWidth={1}
                              borderColor="borderColor"
                              onPress={() => setConfirmDeleteId(run.runId)}
                            >
                              <Text fontSize={10} color="#FB7185">
                                删除
                              </Text>
                            </Button>
                          )}
                        </XStack>
                      </XStack>
                    </YStack>
                  );
                })}
              </YStack>
            )}
          </YStack>

          {/* Right / Main Single Report Detail */}
          {activeRun && routeMeta && activeStatusBadge ? (
            <YStack flex={1} width="100%" gap={16}>
              {/* Report Header & Metadata Card */}
              <YStack
                padding={16}
                borderRadius={14}
                borderWidth={1}
                borderColor="borderColor"
                backgroundColor="backgroundHover"
                gap={10}
              >
                <XStack
                  justifyContent="space-between"
                  alignItems="flex-start"
                  flexWrap="wrap"
                  gap={10}
                >
                  <YStack gap={4} flex={1} minWidth={220}>
                    <XStack alignItems="center" gap={8} flexWrap="wrap">
                      <Text fontSize={20} fontWeight="700" color="color">
                        {activeRun.plan.provider.displayName}
                      </Text>
                      <XStack
                        paddingHorizontal={8}
                        paddingVertical={2}
                        borderRadius={999}
                        backgroundColor={activeStatusBadge.bg as `#${string}`}
                      >
                        <Text
                          fontSize={11}
                          fontWeight="600"
                          color={activeStatusBadge.fg as `#${string}`}
                        >
                          {activeStatusBadge.label}
                        </Text>
                      </XStack>
                    </XStack>
                    <Text fontSize={13} color="color" opacity={0.8}>
                      模型：{activeRun.plan.provider.model} · Run ID：{activeRun.runId}
                    </Text>
                  </YStack>

                  {/* Reserved Export / Share Area (M5 ready without importing components/share) */}
                  <XStack gap={8} flexWrap="wrap">
                    <Button
                      size="sm"
                      onPress={() => setShowExportPreview((prev) => !prev)}
                      backgroundColor="background"
                      borderWidth={1}
                      borderColor="borderColor"
                    >
                      <Text fontSize={12} color="color">
                        {showExportPreview ? "收起安全导出预览" : "导出摘要预览"}
                      </Text>
                    </Button>
                    <Button
                      size="sm"
                      disabled
                      opacity={0.7}
                      backgroundColor="background"
                      borderWidth={1}
                      borderColor="borderColor"
                    >
                      <Text fontSize={12} color="color">
                        分享卡片（M5 接入）
                      </Text>
                    </Button>
                  </XStack>
                </XStack>

                {/* Route, Dataset, Algorithm Badges */}
                <XStack gap={8} flexWrap="wrap">
                  <XStack
                    paddingHorizontal={10}
                    paddingVertical={4}
                    borderRadius={8}
                    backgroundColor={routeMeta.isProxy ? "#78350F" : "background"}
                    borderWidth={1}
                    borderColor={routeMeta.isProxy ? "#F59E0B" : "borderColor"}
                  >
                    <Text
                      fontSize={11}
                      fontWeight="600"
                      color={routeMeta.isProxy ? "#FEF3C7" : "color"}
                    >
                      路由：{routeMeta.detailLabel}
                    </Text>
                  </XStack>
                  <XStack
                    paddingHorizontal={10}
                    paddingVertical={4}
                    borderRadius={8}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor="borderColor"
                  >
                    <Text fontSize={11} color="color" opacity={0.85}>
                      题库：{activeRun.plan.datasetId} v{activeRun.plan.datasetVersion}
                    </Text>
                  </XStack>
                  <XStack
                    paddingHorizontal={10}
                    paddingVertical={4}
                    borderRadius={8}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor="borderColor"
                  >
                    <Text fontSize={11} color="color" opacity={0.85}>
                      算法：{activeRun.aiqScore?.algorithmVersion ?? "aiq-v1.0.0"}
                    </Text>
                  </XStack>
                  <XStack
                    paddingHorizontal={10}
                    paddingVertical={4}
                    borderRadius={8}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor="borderColor"
                  >
                    <Text fontSize={11} color="color" opacity={0.85}>
                      轮次：{activeRun.plan.mode.logicalRounds}x · 平台：
                      {activeRun.plan.platform}
                    </Text>
                  </XStack>
                  <XStack
                    paddingHorizontal={10}
                    paddingVertical={4}
                    borderRadius={8}
                    backgroundColor="background"
                    borderWidth={1}
                    borderColor="borderColor"
                  >
                    <Text fontSize={11} color="color" opacity={0.85}>
                      开始：{formatIsoDateTime(activeRun.startedAt)}
                    </Text>
                  </XStack>
                </XStack>

                {showExportPreview ? (
                  <YStack
                    padding={12}
                    borderRadius={10}
                    borderWidth={1}
                    borderColor="borderColor"
                    backgroundColor="background"
                    gap={6}
                  >
                    <Text fontSize={12} fontWeight="700" color="#38BDF8">
                      安全导出 Markdown 预览（默认不含原始正文、Judge 依据与本地 Provider ID）
                    </Text>
                    <Text
                      fontSize={11}
                      color="color"
                      opacity={0.85}
                    >
                      {exportMarkdownPreview}
                    </Text>
                  </YStack>
                ) : null}
              </YStack>

              {/* AIQ Gauge + 5-Dimension Radar */}
              <XStack
                flexDirection={isWide ? "row" : "column"}
                gap={16}
                alignItems="stretch"
              >
                <YStack flex={1} minWidth={260}>
                  <AIQGaugeChart
                    {...(activeRun.aiqScore
                      ? { aiqScore: activeRun.aiqScore }
                      : {})}
                    modelLabel={`${activeRun.plan.provider.displayName} (${activeRun.plan.provider.model})`}
                  />
                </YStack>
                <YStack flex={1.35} minWidth={280}>
                  <RadarChart
                    title="5 维能力雷达图"
                    subtitle="各维度均按 0–100 标准化；缺失维度记为 N/A"
                    series={[
                      aiqScoreToRadarSeries({
                        id: activeRun.runId,
                        label: activeRun.plan.provider.displayName,
                        ...(activeRun.aiqScore
                          ? { aiqScore: activeRun.aiqScore }
                          : {}),
                      }),
                    ]}
                  />
                </YStack>
              </XStack>

              {/* 4 Performance Metric Cards */}
              <XStack gap={12} flexWrap="wrap">
                <MetricCard
                  title="首字延迟 TTFT（均值）"
                  primary={formatMetric(
                    activeRun.performance.ttftMs.mean,
                    0,
                    "ms",
                  )}
                  summary={activeRun.performance.ttftMs}
                  unit="ms"
                  decimals={0}
                />
                <MetricCard
                  title="生成吞吐 Throughput（均值）"
                  primary={formatMetric(
                    activeRun.performance.throughputTokensPerSecond.mean,
                    1,
                    "tok/s",
                  )}
                  summary={activeRun.performance.throughputTokensPerSecond}
                  unit="tok/s"
                  decimals={1}
                  footnote="仅计入 eligible_visible_output 可信 Token"
                />
                <MetricCard
                  title="总延迟 Total Latency（均值）"
                  primary={formatMetric(
                    activeRun.performance.totalLatencyMs.mean,
                    0,
                    "ms",
                  )}
                  summary={activeRun.performance.totalLatencyMs}
                  unit="ms"
                  decimals={0}
                />
                <MetricCard
                  title="终态成功率 Success Rate"
                  primary={formatPercent(activeRun.performance.successRate)}
                  footnote={`成功 ${activeRun.performance.successfulUnitCount} / 终态 ${activeRun.performance.eligibleTerminalUnitCount}（排除 Warmup ${activeRun.performance.excludedWarmupUnitCount}、重试 ${activeRun.performance.excludedRetryAttemptCount}）`}
                />
              </XStack>

              {/* Per-case Expandable Review List */}
              <YStack
                gap={10}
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
                      逐题答题与判分复查（{unitGroups.length} 个逻辑单元）
                    </Text>
                    <Text fontSize={12} color="color" opacity={0.7}>
                      点击任意条目展开查看脱敏后的模型完整输出、客观验证器解释、Judge 分项依据及重试错误轨迹
                    </Text>
                  </YStack>
                </XStack>

                {unitGroups.length === 0 ? (
                  <Text fontSize={13} color="color" opacity={0.7}>
                    该次运行暂无已持久化的题目尝试记录。
                  </Text>
                ) : (
                  <YStack gap={8}>
                    {unitGroups.map((group) => {
                      const expanded = Boolean(expandedUnits[group.unitKey]);
                      const finalAtt = group.finalAttempt;
                      const caseTitle = group.caseMeta?.title ?? group.caseId;
                      const dimLabel =
                        group.caseMeta?.kind === "aiq"
                          ? AIQ_DIMENSION_META[group.caseMeta.dimension].labelZh
                          : "性能基准";

                      const scoreText = (() => {
                        const ev = finalAtt.evaluation;
                        if (!ev) return "无评分";
                        if (ev.mode === "objective" || ev.mode === "llm_judge") {
                          return `${ev.pointsAwarded.toFixed(2)} / ${ev.maxPoints}`;
                        }
                        return `已跳过 (${ev.reason})`;
                      })();

                      const statusColor =
                        finalAtt.status === "succeeded"
                          ? "#10B981"
                          : finalAtt.status === "failed"
                            ? "#FB7185"
                            : "#F59E0B";

                      return (
                        <YStack
                          key={group.unitKey}
                          borderRadius={10}
                          borderWidth={1}
                          borderColor="borderColor"
                          backgroundColor="background"
                          overflow="hidden"
                        >
                          <XStack
                            padding={12}
                            justifyContent="space-between"
                            alignItems="center"
                            flexWrap="wrap"
                            gap={8}
                            onPress={() => toggleUnitExpanded(group.unitKey)}
                          >
                            <YStack flex={1} minWidth={200} gap={3}>
                              <XStack alignItems="center" gap={8} flexWrap="wrap">
                                <Text fontSize={13} fontWeight="700" color="color">
                                  {caseTitle}
                                </Text>
                                <XStack
                                  paddingHorizontal={6}
                                  paddingVertical={1}
                                  borderRadius={6}
                                  backgroundColor="backgroundHover"
                                  borderWidth={1}
                                  borderColor="borderColor"
                                >
                                  <Text fontSize={10} color="color" opacity={0.85}>
                                    {dimLabel}
                                  </Text>
                                </XStack>
                                <Text fontSize={11} color="color" opacity={0.65}>
                                  第 {group.logicalRound} 轮 · 尝试 #{finalAtt.attempt}
                                  {group.priorRetries.length > 0
                                    ? `（含 ${group.priorRetries.length} 次重试）`
                                    : ""}
                                </Text>
                              </XStack>
                              <XStack gap={12} flexWrap="wrap">
                                <Text
                                  fontSize={11}
                                  fontWeight="700"
                                  color={statusColor as `#${string}`}
                                >
                                  状态：{finalAtt.status}
                                </Text>
                                <Text fontSize={11} fontWeight="600" color="#38BDF8">
                                  得分：{scoreText}
                                </Text>
                                {finalAtt.performance ? (
                                  <Text fontSize={11} color="color" opacity={0.75}>
                                    TTFT{" "}
                                    {formatMetric(
                                      finalAtt.performance.timeToFirstTokenMs,
                                      0,
                                      "ms",
                                    )}{" "}
                                    · 耗时{" "}
                                    {formatMetric(
                                      finalAtt.performance.totalLatencyMs,
                                      0,
                                      "ms",
                                    )}
                                  </Text>
                                ) : null}
                              </XStack>
                            </YStack>

                            <Button
                              size="sm"
                              onPress={() => toggleUnitExpanded(group.unitKey)}
                              backgroundColor="backgroundHover"
                              borderWidth={1}
                              borderColor="borderColor"
                            >
                              <Text fontSize={11} color="color">
                                {expanded ? "收起详情" : "展开详情"}
                              </Text>
                            </Button>
                          </XStack>

                          {expanded ? (
                            <YStack
                              padding={12}
                              paddingTop={10}
                              borderTopWidth={1}
                              borderTopColor="borderColor"
                              gap={12}
                            >
                              {/* Performance & Token source */}
                              {finalAtt.performance ? (
                                <XStack gap={10} flexWrap="wrap">
                                  <Text fontSize={11} color="color" opacity={0.8}>
                                    Token 计数来源：
                                    {formatTokenSourceLabel(
                                      finalAtt.performance.tokenCounts.source,
                                    )}
                                  </Text>
                                  <Text fontSize={11} color="color" opacity={0.8}>
                                    输出 Tokens：
                                    {finalAtt.performance.tokenCounts.output ?? "N/A"}
                                  </Text>
                                  <Text fontSize={11} color="color" opacity={0.8}>
                                    吞吐：
                                    {formatMetric(
                                      finalAtt.performance
                                        .throughputTokensPerSecond,
                                      1,
                                      "tok/s",
                                    )}
                                  </Text>
                                </XStack>
                              ) : null}

                              {/* Redacted RawModelOutput */}
                              <YStack
                                gap={6}
                                padding={10}
                                borderRadius={8}
                                borderWidth={1}
                                borderColor="borderColor"
                                backgroundColor="backgroundHover"
                              >
                                <XStack
                                  justifyContent="space-between"
                                  alignItems="center"
                                  flexWrap="wrap"
                                  gap={6}
                                >
                                  <Text fontSize={12} fontWeight="700" color="color">
                                    模型完整输出（脱敏持久化文本）
                                  </Text>
                                  {finalAtt.output ? (
                                    <XStack gap={6} flexWrap="wrap">
                                      <XStack
                                        paddingHorizontal={6}
                                        paddingVertical={2}
                                        borderRadius={6}
                                        backgroundColor={
                                          finalAtt.output.redaction.applied
                                            ? "#78350F"
                                            : "#065F46"
                                        }
                                      >
                                        <Text
                                          fontSize={10}
                                          fontWeight="600"
                                          color={
                                            finalAtt.output.redaction.applied
                                              ? "#FEF3C7"
                                              : "#D1FAE5"
                                          }
                                        >
                                          {finalAtt.output.redaction.applied
                                            ? `已脱敏 · ${finalAtt.output.redaction.ruleVersion} · 命中 ${finalAtt.output.redaction.matchCount} 处`
                                            : `已扫描 · ${finalAtt.output.redaction.ruleVersion} · 无敏感命中`}
                                        </Text>
                                      </XStack>
                                      {finalAtt.output.truncatedForStorage ? (
                                        <Text fontSize={10} color="#F59E0B">
                                          已按存储上限截断
                                        </Text>
                                      ) : null}
                                    </XStack>
                                  ) : null}
                                </XStack>
                                <Text
                                  fontSize={12}
                                  color="color"
                                  opacity={0.9}
                                  lineHeight={18}
                                >
                                  {finalAtt.output?.text &&
                                  finalAtt.output.text.length > 0
                                    ? finalAtt.output.text
                                    : "（无输出文本）"}
                                </Text>
                              </YStack>

                              {/* Evaluation Evidence */}
                              {finalAtt.evaluation ? (
                                <YStack
                                  gap={6}
                                  padding={10}
                                  borderRadius={8}
                                  borderWidth={1}
                                  borderColor="borderColor"
                                  backgroundColor="backgroundHover"
                                >
                                  <Text fontSize={12} fontWeight="700" color="color">
                                    判分证据（{finalAtt.evaluation.mode}）
                                  </Text>

                                  {finalAtt.evaluation.mode === "objective" ? (
                                    <YStack gap={4}>
                                      <Text
                                        fontSize={12}
                                        fontWeight="600"
                                        color={
                                          finalAtt.evaluation.passed
                                            ? "#10B981"
                                            : "#FB7185"
                                        }
                                      >
                                        {finalAtt.evaluation.passed
                                          ? "客观验证通过"
                                          : "客观验证未通过"}{" "}
                                        · {finalAtt.evaluation.pointsAwarded} /{" "}
                                        {finalAtt.evaluation.maxPoints}
                                      </Text>
                                      <Text fontSize={12} color="color" opacity={0.85}>
                                        解释：{finalAtt.evaluation.explanation}
                                      </Text>
                                      {finalAtt.evaluation.extractedValue !==
                                      undefined ? (
                                        <Text fontSize={11} color="color" opacity={0.75}>
                                          提取值：
                                          {JSON.stringify(
                                            finalAtt.evaluation.extractedValue,
                                          )}
                                        </Text>
                                      ) : null}
                                    </YStack>
                                  ) : finalAtt.evaluation.mode === "llm_judge" ? (
                                    <YStack gap={8}>
                                      <Text fontSize={12} color="color" opacity={0.85}>
                                        Judge：{finalAtt.evaluation.judge.displayName} (
                                        {finalAtt.evaluation.judge.model}) · Rubric{" "}
                                        {finalAtt.evaluation.rubricVersion} · 得分{" "}
                                        {finalAtt.evaluation.pointsAwarded.toFixed(2)} /{" "}
                                        {finalAtt.evaluation.maxPoints}
                                      </Text>
                                      <Text fontSize={12} color="color" opacity={0.9}>
                                        综合评语：{finalAtt.evaluation.rationale}
                                      </Text>
                                      <YStack gap={6}>
                                        {finalAtt.evaluation.criteria.map((c) => (
                                          <YStack
                                            key={c.criterionId}
                                            padding={8}
                                            borderRadius={6}
                                            backgroundColor="background"
                                            borderWidth={1}
                                            borderColor="borderColor"
                                            gap={3}
                                          >
                                            <Text
                                              fontSize={11}
                                              fontWeight="700"
                                              color="color"
                                            >
                                              分项 {c.criterionId}：{c.score}（区间{" "}
                                              {c.minScore}–{c.maxScore}）
                                            </Text>
                                            {c.evidence.length > 0 ? (
                                              c.evidence.map((evText, idx) => (
                                                <Text
                                                  key={idx}
                                                  fontSize={11}
                                                  color="color"
                                                  opacity={0.8}
                                                >
                                                  • {evText}
                                                </Text>
                                              ))
                                            ) : (
                                              <Text
                                                fontSize={11}
                                                color="color"
                                                opacity={0.6}
                                              >
                                                无逐项引用证据
                                              </Text>
                                            )}
                                          </YStack>
                                        ))}
                                      </YStack>
                                    </YStack>
                                  ) : (
                                    <Text fontSize={12} color="color" opacity={0.75}>
                                      跳过原因：{finalAtt.evaluation.reason}
                                    </Text>
                                  )}
                                </YStack>
                              ) : null}

                              {/* Failure Error */}
                              {finalAtt.error ? (
                                <YStack
                                  gap={4}
                                  padding={10}
                                  borderRadius={8}
                                  borderWidth={1}
                                  borderColor="#EF4444"
                                  backgroundColor="#450A0A"
                                >
                                  <Text fontSize={12} fontWeight="700" color="#FCA5A5">
                                    失败错误：{finalAtt.error.code}（阶段：
                                    {finalAtt.error.phase}
                                    {finalAtt.error.httpStatus !== undefined
                                      ? ` · HTTP ${finalAtt.error.httpStatus}`
                                      : ""}
                                    ）
                                  </Text>
                                  <Text fontSize={12} color="#FEE2E2">
                                    {finalAtt.error.message}
                                  </Text>
                                </YStack>
                              ) : null}

                              {/* Prior Retry Records */}
                              {group.priorRetries.length > 0 ? (
                                <YStack
                                  gap={6}
                                  padding={10}
                                  borderRadius={8}
                                  borderWidth={1}
                                  borderColor="borderColor"
                                  backgroundColor="backgroundHover"
                                >
                                  <Text fontSize={12} fontWeight="700" color="#F59E0B">
                                    重试轨迹（共 {group.priorRetries.length} 次前序失败尝试，已从聚合指标排除）
                                  </Text>
                                  {group.priorRetries.map((retryAtt) => (
                                    <Text
                                      key={retryAtt.attemptId}
                                      fontSize={11}
                                      color="color"
                                      opacity={0.8}
                                    >
                                      • 尝试 #{retryAtt.attempt}（{retryAtt.status}）：
                                      {retryAtt.error
                                        ? `[${retryAtt.error.code}] ${retryAtt.error.message}`
                                        : "未记录错误详情"}
                                    </Text>
                                  ))}
                                </YStack>
                              ) : null}
                            </YStack>
                          ) : null}
                        </YStack>
                      );
                    })}
                  </YStack>
                )}
              </YStack>
            </YStack>
          ) : null}
        </XStack>
      </YStack>
    </ScrollView>
  );
}
