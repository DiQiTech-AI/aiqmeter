import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  summarizeDataset,
  type DatasetIntegritySummary,
  type Provider,
  type ProviderId,
  type RunId,
  type RunResult,
} from "@aiqmeter/core";
import {
  createCancellationController,
  type CancellationController,
} from "@/adapters";
import { useI18n } from "@/i18n";
import { DEFAULT_BENCHMARK_DATASET } from "@/datasets/default-dataset";
import {
  createIdleLiveSnapshot,
  discardRecoverableRun,
  executeBenchmarkRun,
  listRecoverableRuns,
  regradeBenchmarkRun,
  resumeBenchmarkRun,
  selectCasesForSuite,
  type BenchmarkErrorDiagnostic,
  type BenchmarkSuiteMode,
  type LiveBenchmarkSnapshot,
  type RecoverableRunItem,
  type RoundPreset,
} from "@/features/benchmark";
import {
  getProviderSecretStatus,
  listProviders,
  useCoreRuntime,
  type ProviderSecretStatus,
} from "@/services";

export type ReportHref = `/reports?runId=${string}`;

export interface BenchmarkWorkbenchState {
  readonly loading: boolean;
  readonly providers: readonly Provider[];
  readonly secretStatuses: Readonly<Record<string, ProviderSecretStatus>>;
  readonly datasetSummary: DatasetIntegritySummary;

  readonly selectedProviderId: ProviderId | null;
  readonly selectedProvider: Provider | null;
  readonly suiteMode: BenchmarkSuiteMode;
  readonly roundPreset: RoundPreset;
  readonly judgeProviderId: ProviderId | null;
  readonly judgeProvider: Provider | null;
  readonly skipJudgeOpenCases: boolean;
  readonly judgeConsentGranted: boolean;
  readonly effectiveJudgeConsent: boolean;

  readonly plannedCaseCount: number;
  readonly plannedLogicalUnits: number;

  readonly isRunning: boolean;
  readonly liveSnapshot: LiveBenchmarkSnapshot;
  readonly lastCompletedRun: RunResult | null;
  readonly lastCompletedReportHref: ReportHref | null;
  readonly recoverableRuns: readonly RecoverableRunItem[];
  readonly activeError: BenchmarkErrorDiagnostic | null;
  readonly notice: string | null;

  readonly setSelectedProviderId: (providerId: ProviderId | null) => void;
  readonly setSuiteMode: (mode: BenchmarkSuiteMode) => void;
  readonly setRoundPreset: (preset: RoundPreset) => void;
  readonly setJudgeProviderId: (providerId: ProviderId | null) => void;
  readonly setSkipJudgeOpenCases: (skip: boolean) => void;
  readonly setJudgeConsentGranted: (granted: boolean) => void;
  readonly refreshWorkbench: () => Promise<void>;
  readonly startBenchmark: () => Promise<RunResult | null>;
  readonly stopAndSaveCheckpoint: () => void;
  readonly continueFromCheckpoint: (runId: RunId) => Promise<RunResult | null>;
  readonly regradeRun: (runId: RunId) => Promise<RunResult | null>;
  readonly discardRun: (runId: RunId) => Promise<void>;
  readonly clearNotice: () => void;
}

export function buildReportHref(runId: RunId): ReportHref {
  return `/reports?runId=${encodeURIComponent(String(runId))}`;
}

export function useBenchmarkWorkbench(): BenchmarkWorkbenchState {
  const runtime = useCoreRuntime();
  const { locale, tr } = useI18n();
  const datasetSummary = useMemo(
    () => summarizeDataset(DEFAULT_BENCHMARK_DATASET),
    [],
  );

  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState<readonly Provider[]>([]);
  const [secretStatuses, setSecretStatuses] = useState<
    Readonly<Record<string, ProviderSecretStatus>>
  >({});

  const [selectedProviderId, setSelectedProviderIdState] =
    useState<ProviderId | null>(null);
  const [suiteMode, setSuiteModeState] = useState<BenchmarkSuiteMode>("full");
  const [roundPreset, setRoundPresetState] = useState<RoundPreset>(1);
  const [judgeProviderId, setJudgeProviderIdState] =
    useState<ProviderId | null>(null);
  const [skipJudgeOpenCases, setSkipJudgeOpenCasesState] = useState(false);
  const [judgeConsentGranted, setJudgeConsentGrantedState] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [liveSnapshot, setLiveSnapshot] = useState<LiveBenchmarkSnapshot>(() =>
    createIdleLiveSnapshot("full", 1),
  );
  const [lastCompletedRun, setLastCompletedRun] = useState<RunResult | null>(
    null,
  );
  const [recoverableRuns, setRecoverableRuns] = useState<
    readonly RecoverableRunItem[]
  >([]);
  const [activeError, setActiveError] =
    useState<BenchmarkErrorDiagnostic | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const cancellationRef = useRef<CancellationController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancellationRef.current?.cancel("Benchmark workbench unmounted");
      cancellationRef.current = null;
    };
  }, []);

  const refreshWorkbench = useCallback(async () => {
    setLoading(true);
    try {
      const [providerList, defaultJudgeId, recoverable] = await Promise.all([
        listProviders(runtime),
        runtime.prefs.getDefaultJudgeProviderId(),
        listRecoverableRuns(runtime),
      ]);

      const statusEntries = await Promise.all(
        providerList.map(async (p) => {
          const status = await getProviderSecretStatus(runtime, p);
          return [p.id, status] as const;
        }),
      );

      if (!mountedRef.current) return;

      const nextSecretStatuses = Object.fromEntries(statusEntries);
      const hasReadyKey = (id: ProviderId | null | undefined): boolean =>
        Boolean(id && nextSecretStatuses[id]?.hasApiKey);
      const firstReadyProvider = providerList.find((p) => hasReadyKey(p.id));

      setProviders(providerList);
      setSecretStatuses(nextSecretStatuses);
      setRecoverableRuns(recoverable);

      setSelectedProviderIdState((prev) => {
        if (prev && providerList.some((p) => p.id === prev)) {
          return prev;
        }
        return firstReadyProvider?.id ?? providerList[0]?.id ?? null;
      });

      setJudgeProviderIdState((prev) => {
        if (prev && providerList.some((p) => p.id === prev) && hasReadyKey(prev)) {
          return prev;
        }
        if (
          defaultJudgeId &&
          providerList.some((p) => p.id === defaultJudgeId) &&
          hasReadyKey(defaultJudgeId)
        ) {
          return defaultJudgeId;
        }
        if (firstReadyProvider) {
          return firstReadyProvider.id;
        }
        if (prev && providerList.some((p) => p.id === prev)) {
          return prev;
        }
        if (
          defaultJudgeId &&
          providerList.some((p) => p.id === defaultJudgeId)
        ) {
          return defaultJudgeId;
        }
        return providerList[0]?.id ?? null;
      });
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [runtime]);

  useEffect(() => {
    void refreshWorkbench();
  }, [refreshWorkbench]);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? null,
    [providers, selectedProviderId],
  );

  const judgeProvider = useMemo(
    () => providers.find((p) => p.id === judgeProviderId) ?? null,
    [providers, judgeProviderId],
  );

  const effectiveJudgeConsent =
    !skipJudgeOpenCases &&
    judgeProvider !== null &&
    judgeConsentGranted === true;

  const plannedCases = useMemo(
    () => selectCasesForSuite(DEFAULT_BENCHMARK_DATASET, suiteMode),
    [suiteMode],
  );

  const plannedCaseCount = plannedCases.length;
  const plannedLogicalUnits = plannedCaseCount * roundPreset;

  const setSelectedProviderId = useCallback((providerId: ProviderId | null) => {
    setSelectedProviderIdState(providerId);
    setActiveError(null);
  }, []);

  const setSuiteMode = useCallback((mode: BenchmarkSuiteMode) => {
    setSuiteModeState(mode);
    setLiveSnapshot((prev) =>
      prev.phase === "idle"
        ? createIdleLiveSnapshot(mode, prev.totalLogicalRounds)
        : prev,
    );
  }, []);

  const setRoundPreset = useCallback((preset: RoundPreset) => {
    setRoundPresetState(preset);
    setLiveSnapshot((prev) =>
      prev.phase === "idle"
        ? createIdleLiveSnapshot(prev.suiteMode, preset)
        : prev,
    );
  }, []);

  const setJudgeProviderId = useCallback(
    (providerId: ProviderId | null) => {
      setJudgeProviderIdState((prev) => {
        if (prev !== providerId) {
          // Require fresh explicit consent when switching to a different Judge provider
          setJudgeConsentGrantedState(false);
        }
        return providerId;
      });
      void runtime.prefs
        .setDefaultJudgeProviderId(providerId ?? undefined)
        .catch(() => {
          // Non-fatal preference persistence error
        });
    },
    [runtime],
  );

  const setSkipJudgeOpenCases = useCallback((skip: boolean) => {
    setSkipJudgeOpenCasesState(skip);
    if (skip) {
      setJudgeConsentGrantedState(false);
    }
  }, []);

  const setJudgeConsentGranted = useCallback(
    (granted: boolean) => {
      if (granted && (skipJudgeOpenCases || judgeProviderId === null)) {
        setJudgeConsentGrantedState(false);
        return;
      }
      setJudgeConsentGrantedState(granted);
    },
    [skipJudgeOpenCases, judgeProviderId],
  );

  const clearNotice = useCallback(() => {
    setNotice(null);
  }, []);

  const stopAndSaveCheckpoint = useCallback(() => {
    if (cancellationRef.current) {
      cancellationRef.current.cancel(
        tr("用户手动停止跑分并保存断点", "Stopped by user and checkpoint saved"),
      );
      setNotice(
        tr(
          "正在停止当前请求并保存断点...",
          "Stopping current request and saving checkpoint...",
        ),
      );
    }
  }, [tr]);

  const runWithLifecycle = useCallback(
    async (
      task: (
        controller: CancellationController,
      ) => Promise<{
        readonly run: RunResult;
        readonly latestError: BenchmarkErrorDiagnostic | null;
      }>,
    ): Promise<RunResult | null> => {
      if (isRunning) {
        return null;
      }

      const controller = createCancellationController();
      cancellationRef.current = controller;
      setIsRunning(true);
      setActiveError(null);
      setNotice(null);

      try {
        const outcome = await task(controller);
        if (!mountedRef.current) {
          return outcome.run;
        }
        setLastCompletedRun(outcome.run);
        setActiveError(outcome.latestError);

        const refreshedRecoverable = await listRecoverableRuns(runtime);
        if (mountedRef.current) {
          setRecoverableRuns(refreshedRecoverable);
        }
        return outcome.run;
      } catch (err: unknown) {
        if (mountedRef.current) {
          const message =
            err instanceof Error
              ? err.message
              : tr(
                  "执行跑分时发生未知异常。",
                  "Unexpected error while running benchmark.",
                );
          setActiveError({
            code: "unknown",
            headline: tr("跑分编排异常", "Benchmark Orchestration Error"),
            detail: message,
            actionHint: tr(
              "请检查模型配置后重试。",
              "Verify your provider configuration and retry.",
            ),
          });
        }
        return null;
      } finally {
        cancellationRef.current = null;
        if (mountedRef.current) {
          setIsRunning(false);
        }
      }
    },
    [isRunning, runtime, tr],
  );

  const startBenchmark = useCallback(async (): Promise<RunResult | null> => {
    if (!selectedProvider) {
      setActiveError({
        code: "invalid_provider_response",
        headline: tr("尚未选择被测模型", "No Target Model Selected"),
        detail: tr(
          "请先在模型配置页添加至少一个模型接口配置。",
          "Add at least one model provider in Models & Providers first.",
        ),
        actionHint: tr(
          "点击前往模型配置页添加 Provider 后返回本页。",
          "Open Models & Providers to add a provider, then return here.",
        ),
        suggestedRoute: "/providers",
      });
      return null;
    }

    return runWithLifecycle(async (controller) => {
      const outcome = await executeBenchmarkRun(runtime, {
        provider: selectedProvider,
        suiteMode,
        roundPreset,
        ...(judgeProvider !== null ? { judgeProvider } : {}),
        judgeConsentGranted: effectiveJudgeConsent,
        locale,
        signal: controller.token,
        onSnapshot: (snap) => {
          if (mountedRef.current) {
            setLiveSnapshot(snap);
            if (snap.latestError) {
              setActiveError(snap.latestError);
            }
          }
        },
      });
      return outcome;
    });
  }, [
    effectiveJudgeConsent,
    judgeProvider,
    locale,
    roundPreset,
    runWithLifecycle,
    runtime,
    selectedProvider,
    suiteMode,
    tr,
  ]);

  const continueFromCheckpoint = useCallback(
    async (runId: RunId): Promise<RunResult | null> => {
      return runWithLifecycle(async (controller) => {
        const outcome = await resumeBenchmarkRun(runtime, {
          runId,
          ...(judgeProvider !== null ? { judgeProvider } : {}),
          judgeConsentGranted: effectiveJudgeConsent,
          locale,
          signal: controller.token,
          onSnapshot: (snap) => {
            if (mountedRef.current) {
              setLiveSnapshot(snap);
              if (snap.latestError) {
                setActiveError(snap.latestError);
              }
            }
          },
        });
        return outcome;
      });
    },
    [effectiveJudgeConsent, judgeProvider, locale, runWithLifecycle, runtime],
  );

  const regradeRun = useCallback(
    async (runId: RunId): Promise<RunResult | null> => {
      return runWithLifecycle(async (controller) => {
        const outcome = await regradeBenchmarkRun(runtime, {
          runId,
          ...(judgeProvider !== null ? { judgeProvider } : {}),
          judgeConsentGranted: effectiveJudgeConsent,
          locale,
          signal: controller.token,
          onSnapshot: (snap) => {
            if (mountedRef.current) {
              setLiveSnapshot(snap);
              if (snap.latestError) {
                setActiveError(snap.latestError);
              }
            }
          },
        });
        if (mountedRef.current) {
          setNotice(
            tr(
              "已完成仅重新判分（regrade_only），未重复调用被测模型。",
              "Offline regrade_only complete without re-invoking the target model.",
            ),
          );
        }
        return outcome;
      });
    },
    [effectiveJudgeConsent, judgeProvider, locale, runWithLifecycle, runtime, tr],
  );

  const discardRun = useCallback(
    async (runId: RunId): Promise<void> => {
      if (isRunning) return;
      await discardRecoverableRun(runtime, runId);
      if (!mountedRef.current) return;
      const refreshed = await listRecoverableRuns(runtime);
      if (mountedRef.current) {
        setRecoverableRuns(refreshed);
        setNotice(tr("已丢弃该断点记录。", "Checkpoint discarded."));
      }
    },
    [isRunning, runtime, tr],
  );

  const lastCompletedReportHref = useMemo(
    () => (lastCompletedRun ? buildReportHref(lastCompletedRun.runId) : null),
    [lastCompletedRun],
  );

  return {
    loading,
    providers,
    secretStatuses,
    datasetSummary,
    selectedProviderId,
    selectedProvider,
    suiteMode,
    roundPreset,
    judgeProviderId,
    judgeProvider,
    skipJudgeOpenCases,
    judgeConsentGranted,
    effectiveJudgeConsent,
    plannedCaseCount,
    plannedLogicalUnits,
    isRunning,
    liveSnapshot,
    lastCompletedRun,
    lastCompletedReportHref,
    recoverableRuns,
    activeError,
    notice,
    setSelectedProviderId,
    setSuiteMode,
    setRoundPreset,
    setJudgeProviderId,
    setSkipJudgeOpenCases,
    setJudgeConsentGranted,
    refreshWorkbench,
    startBenchmark,
    stopAndSaveCheckpoint,
    continueFromCheckpoint,
    regradeRun,
    discardRun,
    clearNotice,
  };
}
