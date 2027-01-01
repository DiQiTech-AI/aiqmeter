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
  type BenchmarkCase,
  type CaseAttemptResult,
  type MetricSummary,
  type ProviderSnapshot,
  type RunId,
  type RunResult,
  type RunStatus,
} from "@aiqmeter/core";
import {
  AIQGaugeChart,
  RadarChart,
  aiqScoreToRadarSeries,
} from "@/components/charts";
import { ExportSharePanel } from "@/components/share";
import { DEFAULT_BENCHMARK_DATASET } from "@/datasets/default-dataset";
import { getDimensionLabel, useI18n, type AppLocale } from "@/i18n";
import {
  formatTokenSourceLabel,
  loadDemoBenchmarkRuns,
  useCoreRuntime,
} from "@/services";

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

function getStatusBadgeMeta(
  status: RunStatus,
  locale: AppLocale,
): {
  readonly label: string;
  readonly bg: string;
  readonly fg: string;
} {
  switch (status) {
    case "completed":
      return { label: locale === "en" ? "Completed" : "已完成", bg: "#065F46", fg: "#D1FAE5" };
    case "completed_with_failures":
      return { label: locale === "en" ? "Partial" : "部分完成", bg: "#78350F", fg: "#FEF3C7" };
    case "cancelled":
      return { label: locale === "en" ? "Cancelled" : "已取消", bg: "#78350F", fg: "#FEF3C7" };
    case "paused":
      return { label: locale === "en" ? "Paused" : "已暂停", bg: "#78350F", fg: "#FEF3C7" };
    case "failed":
      return { label: locale === "en" ? "Failed" : "失败", bg: "#7F1D1D", fg: "#FEE2E2" };
    case "running":
      return { label: locale === "en" ? "Running" : "运行中", bg: "#1E3A8A", fg: "#DBEAFE" };
    case "planned":
      return { label: locale === "en" ? "Planned" : "待执行", bg: "#334155", fg: "#F1F5F9" };
  }
}

function getRouteBadgeMeta(
  mode: ProviderSnapshot["connectionMode"],
  locale: AppLocale,
): {
  readonly shortLabel: string;
  readonly detailLabel: string;
  readonly isProxy: boolean;
} {
  switch (mode) {
    case "direct":
      return {
        shortLabel: locale === "en" ? "direct" : "direct · 直连",
        detailLabel:
          locale === "en"
            ? "Direct (no proxy hop)"
            : "直连模式（无代理转发开销）",
        isProxy: false,
      };
    case "cors_proxy":
      return {
        shortLabel: locale === "en" ? "cors_proxy" : "cors_proxy · 代理",
        detailLabel:
          locale === "en"
            ? "CORS Proxy (includes proxy hop latency)"
            : "CORS Proxy 代理模式（包含代理网络转发开销）",
        isProxy: true,
      };
    case "local":
      return {
        shortLabel: locale === "en" ? "local" : "local · 本地端侧",
        detailLabel:
          locale === "en"
            ? "Local On-Device Runtime"
            : "本地端侧推理（无云端网络开销）",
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
  locale,
}: {
  readonly title: string;
  readonly primary: string;
  readonly summary?: MetricSummary;
  readonly unit?: string;
  readonly decimals?: number;
  readonly footnote?: string;
  readonly locale: AppLocale;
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
                  {locale === "en"
                    ? `Low sample (n=${summary.sampleCount})`
                    : `样本不足 (n=${summary.sampleCount})`}
                </Text>
              </XStack>
            ) : (
              <Text fontSize={11} color="color" opacity={0.65}>
                n={summary.sampleCount}
              </Text>
            )}
          </XStack>
          <Text fontSize={11} color="color" opacity={0.6}>
            {locale === "en" ? "Range: " : "范围："}
            {formatMetric(summary.min, decimals ?? 0, unit ?? "")} ~{" "}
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
  const { locale, tr } = useI18n();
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
            {tr("暂无评测报告与历史记录", "No Benchmark Reports Yet")}
          </Text>
          <Text
            fontSize={14}
            color="color"
            opacity={0.78}
            textAlign="center"
            lineHeight="21px"
          >
            {tr(
              "完成首次性能或 AIQ 智商跑分后，系统将自动在本地保存完整的 AIQ 仪表盘、5 维能力雷达、性能指标与逐题答题判分证据。",
              "After your first speed or AIQ run, full AIQ gauges, 5D radar charts, performance KPIs, and per-case grading evidence are saved locally here.",
            )}
          </Text>
          <XStack gap={12} flexWrap="wrap" justifyContent="center" marginTop={6}>
            <Link href="/benchmark" asChild>
              <Button backgroundColor="accentBackground">
                <Text color="accentColor" fontWeight="700">
                  {tr("前往开始跑分", "Run Benchmark")}
                </Text>
              </Button>
            </Link>
            <Link href="/providers" asChild>
              <Button
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text color="color">{tr("先配置模型接口", "Configure Models")}</Text>
              </Button>
            </Link>
            <Button
              backgroundColor="background"
              borderWidth={1}
              borderColor="#38BDF8"
              onPress={() => {
                void loadDemoBenchmarkRuns(runtime).then(() =>
                  loadRunsAndDatasets(),
                );
              }}
            >
              <Text color="#38BDF8" fontWeight="700">
                {tr("载入示例评测数据", "Load Demo Data")}
              </Text>
            </Button>
          </XStack>
        </YStack>
      </ScrollView>
    );
  }

  const routeMeta = activeRun
    ? getRouteBadgeMeta(activeRun.plan.provider.connectionMode, locale)
    : null;
  const activeStatusBadge = activeRun
    ? getStatusBadgeMeta(activeRun.status, locale)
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
              {tr("评测报告与历史记录", "Benchmark Reports & History")}
            </Text>
            <Text fontSize={13} color="color" opacity={0.75}>
              {tr(
                `本地持久化共 ${runs.length} 条运行记录 · 所有分数直接消费 Core RunResult，无 UI 重算`,
                `${runs.length} persisted local runs · All metrics rendered directly from Core RunResult`,
              )}
            </Text>
          </YStack>
          <XStack gap={10} flexWrap="wrap">
            <Link href="/compare" asChild>
              <Button backgroundColor="accentBackground">
                <Text color="accentColor" fontWeight="700" fontSize={13}>
                  {tr("多模型横向对比", "Compare Models")}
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
                  {tr("新建跑分", "New Run")}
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
                {tr("历史记录", "History")} ({filteredRuns.length}/{runs.length})
              </Text>
              <Button
                size="sm"
                onPress={() => void loadRunsAndDatasets()}
                backgroundColor="background"
                borderWidth={1}
                borderColor="borderColor"
              >
                <Text fontSize={11} color="color">
                  {tr("刷新", "Refresh")}
                </Text>
              </Button>
            </XStack>

            <Input
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={tr(
                "按模型名 / 厂商 / Run ID 筛选...",
                "Filter by model / vendor / Run ID...",
              )}
              placeholderTextColor="placeholderColor"
              backgroundColor="background"
              borderColor="borderColor"
              color="color"
              size="md"
            />

            <XStack gap={6} flexWrap="wrap">
              {(
                [
                  { id: "all", label: tr("全部", "All") },
                  { id: "completed", label: tr("已完成", "Completed") },
                  { id: "partial", label: tr("部分完成", "Partial") },
                  { id: "interrupted", label: tr("中断/失败", "Interrupted") },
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
                {tr("没有符合当前筛选条件的历史记录。", "No matching runs.")}
              </Text>
            ) : (
              <YStack gap={8}>
                {filteredRuns.map((run) => {
                  const isSelected = activeRun?.runId === run.runId;
                  const statusBadge = getStatusBadgeMeta(run.status, locale);
                  const runRoute = getRouteBadgeMeta(
                    run.plan.provider.connectionMode,
                    locale,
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
                              {isSelected ? tr("当前", "Active") : tr("查看", "View")}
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
                                  {tr("确认删除", "Confirm")}
                                </Text>
                              </Button>
                              <Button
                                size="xs"
                                backgroundColor="backgroundHover"
                                onPress={() => setConfirmDeleteId(null)}
                              >
                                <Text fontSize={10} color="color">
                                  {tr("取消", "Cancel")}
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
                                {tr("删除", "Delete")}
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
            <YStack flex={isWide ? 1 : undefined} width="100%" gap={16}>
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
                      {tr("模型：", "Model: ")}
                      {activeRun.plan.provider.model} · Run ID：{activeRun.runId}
                    </Text>
                  </YStack>

                  {/* Export / Share Panel Trigger */}
                  <XStack gap={8} flexWrap="wrap">
                    <Button
                      size="sm"
                      onPress={() => setShowExportPreview((prev) => !prev)}
                      backgroundColor={
                        showExportPreview ? "accentBackground" : "background"
                      }
                      borderWidth={1}
                      borderColor={
                        showExportPreview ? "accentBackground" : "borderColor"
                      }
                    >
                      <Text
                        fontSize={12}
                        fontWeight="600"
                        color={showExportPreview ? "accentColor" : "color"}
                      >
                        {showExportPreview
                          ? tr("收起导出与分享面板", "Hide Export & Share")
                          : tr("导出报告 / 战绩分享卡", "Export / Share Card")}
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
                      {tr("路由：", "Route: ")}
                      {routeMeta.detailLabel}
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
                      {tr("题库：", "Suite: ")}
                      {activeRun.plan.datasetId} v{activeRun.plan.datasetVersion}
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
                      {tr("算法：", "Algo: ")}
                      {activeRun.aiqScore?.algorithmVersion ?? "aiq-v1.0.0"}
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
                      {tr("轮次：", "Rounds: ")}
                      {activeRun.plan.mode.logicalRounds}x · {tr("平台：", "Platform: ")}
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
                      {tr("开始：", "Started: ")}
                      {formatIsoDateTime(activeRun.startedAt)}
                    </Text>
                  </XStack>
                </XStack>

                {showExportPreview ? (
                  <ExportSharePanel
                    run={activeRun}
                    onClose={() => setShowExportPreview(false)}
                  />
                ) : null}
              </YStack>

              {/* AIQ Gauge + 5-Dimension Radar */}
              <XStack
                flexDirection={isWide ? "row" : "column"}
                gap={16}
                alignItems="stretch"
              >
                <YStack
                  flex={isWide ? 1 : undefined}
                  width={isWide ? undefined : "100%"}
                  minWidth={isWide ? 260 : undefined}
                >
                  <AIQGaugeChart
                    {...(activeRun.aiqScore
                      ? { aiqScore: activeRun.aiqScore }
                      : {})}
                    modelLabel={`${activeRun.plan.provider.displayName} (${activeRun.plan.provider.model})`}
                  />
                </YStack>
                <YStack
                  flex={isWide ? 1.35 : undefined}
                  width={isWide ? undefined : "100%"}
                  minWidth={isWide ? 280 : undefined}
                >
                  <RadarChart
                    title={tr("5 维能力雷达图", "5-Dimension Capability Radar")}
                    subtitle={tr(
                      "各维度均按 0–100 标准化；缺失维度记为 N/A",
                      "Normalized 0–100 per dimension; missing dimensions shown as N/A",
                    )}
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
                  locale={locale}
                  title={tr("首字延迟 TTFT（均值）", "TTFT (Mean)")}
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
                  locale={locale}
                  title={tr("生成吞吐 Throughput（均值）", "Throughput (Mean)")}
                  primary={formatMetric(
                    activeRun.performance.throughputTokensPerSecond.mean,
                    1,
                    "tok/s",
                  )}
                  summary={activeRun.performance.throughputTokensPerSecond}
                  unit="tok/s"
                  decimals={1}
                  footnote={tr(
                    "仅计入 eligible_visible_output 可信 Token",
                    "Visible output tokens only (eligible_visible_output)",
                  )}
                />
                <MetricCard
                  locale={locale}
                  title={tr("总延迟 Total Latency（均值）", "Total Latency (Mean)")}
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
                  locale={locale}
                  title={tr("终态成功率 Success Rate", "Terminal Success Rate")}
                  primary={formatPercent(activeRun.performance.successRate)}
                  footnote={tr(
                    `成功 ${activeRun.performance.successfulUnitCount} / 终态 ${activeRun.performance.eligibleTerminalUnitCount}（排除 Warmup ${activeRun.performance.excludedWarmupUnitCount}、重试 ${activeRun.performance.excludedRetryAttemptCount}）`,
                    `OK ${activeRun.performance.successfulUnitCount} / Terminal ${activeRun.performance.eligibleTerminalUnitCount} (excl. ${activeRun.performance.excludedWarmupUnitCount} warmup, ${activeRun.performance.excludedRetryAttemptCount} retries)`,
                  )}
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
                      {tr("逐题答题与判分复查", "Per-Case Transcript & Grading Audit")} (
                      {unitGroups.length} {tr("个逻辑单元", "units")})
                    </Text>
                    <Text fontSize={12} color="color" opacity={0.7}>
                      {tr(
                        "点击任意条目展开查看脱敏后的模型完整输出、客观验证器解释、Judge 分项依据及重试错误轨迹",
                        "Expand any item to inspect redacted model output, objective verifier details, Judge rubric evidence, and retry traces",
                      )}
                    </Text>
                  </YStack>
                </XStack>

                {unitGroups.length === 0 ? (
                  <Text fontSize={13} color="color" opacity={0.7}>
                    {tr("该次运行暂无已持久化的题目尝试记录。", "No persisted attempts for this run.")}
                  </Text>
                ) : (
                  <YStack gap={8}>
                    {unitGroups.map((group) => {
                      const expanded = Boolean(expandedUnits[group.unitKey]);
                      const finalAtt = group.finalAttempt;
                      const caseTitle = group.caseMeta?.title ?? group.caseId;
                      const dimLabel =
                        group.caseMeta?.kind === "aiq"
                          ? getDimensionLabel(group.caseMeta.dimension, locale, true)
                          : tr("性能基准", "Speed");

                      const scoreText = (() => {
                        const ev = finalAtt.evaluation;
                        if (!ev) return tr("无评分", "Unscored");
                        if (ev.mode === "objective" || ev.mode === "llm_judge") {
                          return `${ev.pointsAwarded.toFixed(2)} / ${ev.maxPoints}`;
                        }
                        return `${tr("已跳过", "Skipped")} (${ev.reason})`;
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
                                  {tr(
                                    `第 ${group.logicalRound} 轮 · 尝试 #${finalAtt.attempt}`,
                                    `Round ${group.logicalRound} · Attempt #${finalAtt.attempt}`,
                                  )}
                                  {group.priorRetries.length > 0
                                    ? tr(
                                        `（含 ${group.priorRetries.length} 次重试）`,
                                        ` (${group.priorRetries.length} retries)`,
                                      )
                                    : ""}
                                </Text>
                              </XStack>
                              <XStack gap={12} flexWrap="wrap">
                                <Text
                                  fontSize={11}
                                  fontWeight="700"
                                  color={statusColor as `#${string}`}
                                >
                                  {tr("状态：", "Status: ")}
                                  {finalAtt.status}
                                </Text>
                                <Text fontSize={11} fontWeight="600" color="#38BDF8">
                                  {tr("得分：", "Score: ")}
                                  {scoreText}
                                </Text>
                                {finalAtt.performance ? (
                                  <Text fontSize={11} color="color" opacity={0.75}>
                                    TTFT{" "}
                                    {formatMetric(
                                      finalAtt.performance.timeToFirstTokenMs,
                                      0,
                                      "ms",
                                    )}{" "}
                                    · {tr("耗时", "Latency")}{" "}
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
                                {expanded
                                  ? tr("收起详情", "Collapse")
                                  : tr("展开详情", "Inspect")}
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
                                    {tr("Token 计数来源：", "Token Source: ")}
                                    {formatTokenSourceLabel(
                                      finalAtt.performance.tokenCounts.source,
                                      locale,
                                    )}
                                  </Text>
                                  <Text fontSize={11} color="color" opacity={0.8}>
                                    {tr("输出 Tokens：", "Output Tokens: ")}
                                    {finalAtt.performance.tokenCounts.output ?? "N/A"}
                                  </Text>
                                  <Text fontSize={11} color="color" opacity={0.8}>
                                    {tr("吞吐：", "Throughput: ")}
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
                                    {tr(
                                      "模型完整输出（脱敏持久化文本）",
                                      "Model Output (Redacted Transcript)",
                                    )}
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
                                            ? tr(
                                                `已脱敏 · ${finalAtt.output.redaction.ruleVersion} · 命中 ${finalAtt.output.redaction.matchCount} 处`,
                                                `Redacted · ${finalAtt.output.redaction.ruleVersion} · ${finalAtt.output.redaction.matchCount} hits`,
                                              )
                                            : tr(
                                                `已扫描 · ${finalAtt.output.redaction.ruleVersion} · 无敏感命中`,
                                                `Scanned · ${finalAtt.output.redaction.ruleVersion} · Clean`,
                                              )}
                                        </Text>
                                      </XStack>
                                      {finalAtt.output.truncatedForStorage ? (
                                        <Text fontSize={10} color="#F59E0B">
                                          {tr("已按存储上限截断", "Truncated for storage")}
                                        </Text>
                                      ) : null}
                                    </XStack>
                                  ) : null}
                                </XStack>
                                <Text
                                  fontSize={12}
                                  color="color"
                                  opacity={0.9}
                                  lineHeight="18px"
                                >
                                  {finalAtt.output?.text &&
                                  finalAtt.output.text.length > 0
                                    ? finalAtt.output.text
                                    : tr("（无输出文本）", "(Empty output)")}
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
                                    {tr("判分证据", "Grading Evidence")} ({finalAtt.evaluation.mode})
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
                                          ? tr("客观验证通过", "Objective Pass")
                                          : tr("客观验证未通过", "Objective Fail")}{" "}
                                        · {finalAtt.evaluation.pointsAwarded} /{" "}
                                        {finalAtt.evaluation.maxPoints}
                                      </Text>
                                      <Text fontSize={12} color="color" opacity={0.85}>
                                        {tr("解释：", "Explanation: ")}
                                        {finalAtt.evaluation.explanation}
                                      </Text>
                                      {finalAtt.evaluation.extractedValue !==
                                      undefined ? (
                                        <Text fontSize={11} color="color" opacity={0.75}>
                                          {tr("提取值：", "Extracted: ")}
                                          {JSON.stringify(
                                            finalAtt.evaluation.extractedValue,
                                          )}
                                        </Text>
                                      ) : null}
                                    </YStack>
                                  ) : finalAtt.evaluation.mode === "llm_judge" ? (
                                    <YStack gap={8}>
                                      <Text fontSize={12} color="color" opacity={0.85}>
                                        Judge: {finalAtt.evaluation.judge.displayName} (
                                        {finalAtt.evaluation.judge.model}) · Rubric{" "}
                                        {finalAtt.evaluation.rubricVersion} · {tr("得分", "Score")}{" "}
                                        {finalAtt.evaluation.pointsAwarded.toFixed(2)} /{" "}
                                        {finalAtt.evaluation.maxPoints}
                                      </Text>
                                      <Text fontSize={12} color="color" opacity={0.9}>
                                        {tr("综合评语：", "Rationale: ")}
                                        {finalAtt.evaluation.rationale}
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
                                              {tr("分项", "Criterion")} {c.criterionId}:{" "}
                                              {c.score} ({c.minScore}–{c.maxScore})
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
                                                {tr("无逐项引用证据", "No cited evidence")}
                                              </Text>
                                            )}
                                          </YStack>
                                        ))}
                                      </YStack>
                                    </YStack>
                                  ) : (
                                    <Text fontSize={12} color="color" opacity={0.75}>
                                      {tr("跳过原因：", "Skip reason: ")}
                                      {finalAtt.evaluation.reason}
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
                                    {tr("失败错误：", "Error: ")}
                                    {finalAtt.error.code} ({tr("阶段：", "phase: ")}
                                    {finalAtt.error.phase}
                                    {finalAtt.error.httpStatus !== undefined
                                      ? ` · HTTP ${finalAtt.error.httpStatus}`
                                      : ""}
                                    )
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
                                    {tr(
                                      `重试轨迹（共 ${group.priorRetries.length} 次前序失败尝试，已从聚合指标排除）`,
                                      `Retry Trace (${group.priorRetries.length} prior failed attempts excluded from aggregates)`,
                                    )}
                                  </Text>
                                  {group.priorRetries.map((retryAtt) => (
                                    <Text
                                      key={retryAtt.attemptId}
                                      fontSize={11}
                                      color="color"
                                      opacity={0.8}
                                    >
                                      • {tr("尝试", "Attempt")} #{retryAtt.attempt} ({retryAtt.status}):{" "}
                                      {retryAtt.error
                                        ? `[${retryAtt.error.code}] ${retryAtt.error.message}`
                                        : tr("未记录错误详情", "No error detail recorded")}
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
