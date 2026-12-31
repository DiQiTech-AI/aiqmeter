import {
  aggregatePerformance,
  buildUnitKey,
  computeAIQScore,
  createRunPlan,
  DEFAULT_JUDGE_PROVIDER_ID,
  gradeAttempt,
  PerformanceBenchmarkRunner,
  regradeAttempts,
  selectDatasetCases,
  type AIQDimension,
  type BenchmarkCase,
  type CancellationToken,
  type CaseAttemptResult,
  type CaseId,
  type CheckpointCommitPayload,
  type CheckpointRepositoryPort,
  type DatasetSchema,
  type IsoDateTime,
  type PerformanceAggregate,
  type Provider,
  type ProviderId,
  type RunCheckpoint,
  type RunError,
  type RunErrorCode,
  type RunId,
  type RunMode,
  type RunProgressEvent,
  type RunResult,
  type RunStatus,
} from "@aiqmeter/core";
import {
  DEFAULT_BENCHMARK_DATASET,
  DEFAULT_DATASET_ID,
  DEFAULT_DATASET_VERSION,
} from "@/datasets/default-dataset";
import type { CoreRuntime } from "@/services";

export type BenchmarkSuiteMode = "performance" | "aiq" | "full";
export type RoundPreset = 1 | 3 | 5;

export type BenchmarkPhase =
  | "idle"
  | "running_cases"
  | "grading"
  | "regrading"
  | "completed"
  | "completed_with_failures"
  | "cancelled"
  | "failed";

export type TimelineEventKind =
  | "run_started"
  | "unit_started"
  | "ttft"
  | "unit_completed"
  | "retry_scheduled"
  | "checkpoint_saved"
  | "grading_started"
  | "grading_unit"
  | "run_finished"
  | "error";

export interface BenchmarkTimelineEntry {
  readonly id: string;
  readonly sequence: number;
  readonly at: IsoDateTime;
  readonly kind: TimelineEventKind;
  readonly label: string;
  readonly detail: string;
}

export interface RetryBackoffNotice {
  readonly caseId: CaseId;
  readonly caseTitle: string;
  readonly logicalRound: number;
  readonly nextAttempt: number;
  readonly delayMs: number;
  readonly errorCode: RunErrorCode;
  readonly scheduledAtIso: IsoDateTime;
}

export interface BenchmarkErrorDiagnostic {
  readonly code: RunErrorCode;
  readonly httpStatus?: number;
  readonly headline: string;
  readonly detail: string;
  readonly actionHint: string;
  readonly suggestedRoute?: "/providers";
}

export interface LiveBenchmarkSnapshot {
  readonly runId: RunId | null;
  readonly phase: BenchmarkPhase;
  readonly suiteMode: BenchmarkSuiteMode;
  readonly totalLogicalUnits: number;
  readonly completedLogicalUnits: number;
  readonly percentComplete: number;
  readonly currentCaseId: CaseId | null;
  readonly currentCaseTitle: string | null;
  readonly currentCaseKind: BenchmarkCase["kind"] | null;
  readonly currentDimension: AIQDimension | null;
  readonly currentLogicalRound: number;
  readonly totalLogicalRounds: number;
  readonly currentAttempt: number;
  readonly receivedBytes: number;
  readonly visibleCharacterCount: number;
  readonly liveTtftMs: number | null;
  readonly liveElapsedMs: number | null;
  readonly gradingCompletedCount: number;
  readonly gradingTotalCount: number;
  readonly performance: PerformanceAggregate | null;
  readonly retryNotice: RetryBackoffNotice | null;
  readonly timeline: readonly BenchmarkTimelineEntry[];
  readonly latestError: BenchmarkErrorDiagnostic | null;
}

export interface RecoverableRunItem {
  readonly run: RunResult;
  readonly checkpoint: RunCheckpoint | null;
  readonly suiteMode: BenchmarkSuiteMode;
  readonly completedUnits: number;
  readonly totalUnits: number;
  readonly canContinuePending: boolean;
  readonly canRegradeOnly: boolean;
  readonly hasJudgeConsentSkipped: boolean;
  readonly hasJudgeFailures: boolean;
  readonly reasonSummary: string;
}

export interface ExecuteBenchmarkInput {
  readonly provider: Provider;
  readonly suiteMode: BenchmarkSuiteMode;
  readonly roundPreset: RoundPreset;
  readonly judgeProvider?: Provider;
  readonly judgeConsentGranted: boolean;
  readonly locale?: "zh" | "en";
  readonly signal?: CancellationToken;
  readonly onSnapshot?: (snapshot: LiveBenchmarkSnapshot) => void;
}

export interface ResumeBenchmarkInput {
  readonly runId: RunId;
  readonly judgeProvider?: Provider;
  readonly judgeConsentGranted: boolean;
  readonly locale?: "zh" | "en";
  readonly signal?: CancellationToken;
  readonly onSnapshot?: (snapshot: LiveBenchmarkSnapshot) => void;
}

export interface RegradeBenchmarkInput {
  readonly runId: RunId;
  readonly judgeProvider?: Provider;
  readonly judgeConsentGranted: boolean;
  readonly locale?: "zh" | "en";
  readonly signal?: CancellationToken;
  readonly onSnapshot?: (snapshot: LiveBenchmarkSnapshot) => void;
}

export interface BenchmarkOrchestrationOutcome {
  readonly ok: true;
  readonly run: RunResult;
  readonly gradingErrors: readonly RunError[];
  readonly latestError: BenchmarkErrorDiagnostic | null;
}

const MAX_TIMELINE_ENTRIES = 8;

export const AIQ_DIMENSION_LABELS: Readonly<Record<AIQDimension, string>> = {
  logic_reasoning: "逻辑推理",
  mathematics: "数学计算",
  coding: "编程代码",
  instruction_following: "指令遵循",
  factuality: "事实准确性",
};

export function createIdleLiveSnapshot(
  suiteMode: BenchmarkSuiteMode = "full",
  totalLogicalRounds: number = 1,
): LiveBenchmarkSnapshot {
  return {
    runId: null,
    phase: "idle",
    suiteMode,
    totalLogicalUnits: 0,
    completedLogicalUnits: 0,
    percentComplete: 0,
    currentCaseId: null,
    currentCaseTitle: null,
    currentCaseKind: null,
    currentDimension: null,
    currentLogicalRound: 0,
    totalLogicalRounds,
    currentAttempt: 0,
    receivedBytes: 0,
    visibleCharacterCount: 0,
    liveTtftMs: null,
    liveElapsedMs: null,
    gradingCompletedCount: 0,
    gradingTotalCount: 0,
    performance: null,
    retryNotice: null,
    timeline: [],
    latestError: null,
  };
}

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

export function generateRunId(suiteMode: BenchmarkSuiteMode): RunId {
  const ts = Date.now().toString(36);
  const rand = randomHexSegment(8);
  return `run_${suiteMode}_${ts}_${rand}` as RunId;
}

export function roundPresetToRunMode(preset: RoundPreset): RunMode {
  if (preset === 1) {
    return { kind: "quick", logicalRounds: 1 };
  }
  return { kind: "multi_round", logicalRounds: preset };
}

export function selectCasesForSuite(
  dataset: DatasetSchema,
  suiteMode: BenchmarkSuiteMode,
): readonly BenchmarkCase[] {
  if (suiteMode === "performance") {
    return selectDatasetCases(dataset, { kind: "performance" });
  }
  if (suiteMode === "aiq") {
    return selectDatasetCases(dataset, { kind: "aiq" });
  }
  const perfCases = selectDatasetCases(dataset, { kind: "performance" });
  const aiqCases = selectDatasetCases(dataset, { kind: "aiq" });
  return [...perfCases, ...aiqCases];
}

export function inferSuiteModeFromCases(
  cases: readonly BenchmarkCase[],
): BenchmarkSuiteMode {
  let hasPerf = false;
  let hasAiq = false;
  for (const c of cases) {
    if (c.kind === "performance") hasPerf = true;
    else hasAiq = true;
  }
  if (hasPerf && hasAiq) return "full";
  if (hasAiq) return "aiq";
  return "performance";
}

function resolveCasesByIds(
  dataset: DatasetSchema,
  caseIds: readonly CaseId[],
): readonly BenchmarkCase[] {
  const filtered = selectDatasetCases(dataset, { caseIds });
  const byId = new Map<CaseId, BenchmarkCase>();
  for (const c of filtered) {
    byId.set(c.id, c);
  }
  const ordered: BenchmarkCase[] = [];
  for (const id of caseIds) {
    const found = byId.get(id);
    if (found) {
      ordered.push(found);
    }
  }
  return ordered;
}

async function resolveDataset(
  runtime: CoreRuntime,
  datasetId = DEFAULT_DATASET_ID,
  datasetVersion = DEFAULT_DATASET_VERSION,
): Promise<DatasetSchema> {
  const found = await runtime.datasets.getDataset(datasetId, datasetVersion);
  return found ?? DEFAULT_BENCHMARK_DATASET;
}

function buildJudgeProviderMap(
  cases: readonly BenchmarkCase[],
  judgeProvider: Provider | undefined,
): Readonly<Record<string, Provider>> | undefined {
  if (!judgeProvider) {
    return undefined;
  }
  const map: Record<string, Provider> = {
    [DEFAULT_JUDGE_PROVIDER_ID]: judgeProvider,
    [judgeProvider.id]: judgeProvider,
  };
  for (const c of cases) {
    if (c.kind === "aiq" && c.evaluation.mode === "llm_judge") {
      map[c.evaluation.judgeProviderId] = judgeProvider;
    }
  }
  return map;
}

export function classifyBenchmarkError(
  error: RunError,
  platform: CoreRuntime["platform"],
  locale: "zh" | "en" = "zh",
): BenchmarkErrorDiagnostic {
  const isEn = locale === "en";
  const statusSuffix =
    error.httpStatus !== undefined ? ` (HTTP ${error.httpStatus})` : "";

  if (error.causeCode === "secret_not_found") {
    return {
      code: error.code,
      ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
      headline: isEn ? "API Key Not Found" : "未找到 API Key",
      detail:
        platform === "web"
          ? isEn
            ? "Web keeps API keys in active tab memory only; refresh clears them."
            : "Web 端仅在页面内存中保存 API Key，刷新后需重新填写。"
          : isEn
            ? "The API key for this model is missing from local secure storage."
            : "本地安全存储中缺少该模型的 API Key。",
      actionHint: isEn
        ? "Open Models & Providers to re-enter the API key before starting."
        : "请前往模型配置页重新填写 API Key 后再启动跑分。",
      suggestedRoute: "/providers",
    };
  }

  if (error.causeCode === "proxy_secret_not_found") {
    return {
      code: error.code,
      ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
      headline: isEn ? "CORS Proxy Token Not Found" : "未找到 CORS Proxy Token",
      detail: isEn
        ? "This provider references a proxy token missing from secure storage."
        : "当前模型启用了代理令牌，但密钥存储中不存在对应值。",
      actionHint: isEn
        ? "Open Models & Providers to re-enter the Proxy Token or disable it."
        : "请前往模型配置页重新填写 Proxy Token 或关闭令牌项。",
      suggestedRoute: "/providers",
    };
  }

  switch (error.code) {
    case "authentication_failed":
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn
          ? `Authentication Failed${statusSuffix}`
          : `鉴权失败${statusSuffix}`,
        detail: error.message,
        actionHint: isEn
          ? "Check your API Key, Proxy Token, or Organization in Models & Providers."
          : "请前往模型配置页检查并重新填写 API Key、Proxy Token 或 Organization。",
        suggestedRoute: "/providers",
      };
    case "rate_limited": {
      const waitSec =
        error.retryAfterMs !== undefined
          ? Math.max(1, Math.ceil(error.retryAfterMs / 1000))
          : null;
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn
          ? `Rate Limited${statusSuffix}`
          : `触发限流${statusSuffix}`,
        detail: error.message,
        actionHint:
          waitSec !== null
            ? isEn
              ? `Upstream requested ~${waitSec}s backoff; retrying automatically or resume later from checkpoint.`
              : `上游要求退避约 ${waitSec} 秒；系统将按退避策略自动重试，若仍失败可稍后从断点续测。`
            : isEn
              ? "Upstream returned 429 rate limit; retrying with exponential backoff."
              : "上游返回 429 限流，系统将自动指数退避重试；若多次失败建议降低轮次或稍后续测。",
      };
    }
    case "timeout":
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn ? "Request Timed Out" : "请求超时 (timeout)",
        detail: error.message,
        actionHint: isEn
          ? "Check network latency or increase Request Timeout. Completed cases are saved via checkpoint."
          : "请检查网络延迟或在模型配置页增大超时时间，已完成的题目已通过断点保存。",
        suggestedRoute: "/providers",
      };
    case "cors_suspected":
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn
          ? "Suspected Browser CORS / Network Block"
          : "疑似浏览器 CORS / 网络拦截 (cors_suspected)",
        detail: isEn
          ? "Browser fetch threw an opaque network error, typically caused by missing upstream CORS headers or offline network."
          : "浏览器 fetch 抛出不透明网络异常，通常由上游接口未开放 CORS 或网络不可达引起。",
        actionHint: isEn
          ? "Check connectivity or switch to Web CORS Proxy mode in Models & Providers."
          : "请检查网络连接，或前往模型配置页切换为 Web CORS Proxy 模式。",
        suggestedRoute: "/providers",
      };
    case "judge_failed":
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn
          ? `Judge Grading Failed${statusSuffix}`
          : `裁判模型判分失败${statusSuffix}`,
        detail: error.message,
        actionHint: isEn
          ? "Model outputs are saved safely. Fix or switch the Judge model and tap Regrade Only without re-running the target model."
          : "被测模型输出已安全持久化；修复或更换裁判模型后，点击“仅重新判分 (regrade_only)”即可重判，无需重复调用被测模型。",
      };
    case "cancelled":
      return {
        code: error.code,
        headline: isEn
          ? "Benchmark Stopped & Checkpointed"
          : "跑分已停止并保存断点",
        detail: error.message,
        actionHint: isEn
          ? "Tap Resume in the Checkpoints panel anytime to continue pending units."
          : "可在下方断点续测区随时点击“从断点续测”继续未完成题目。",
      };
    case "provider_unavailable":
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn
          ? `Upstream Unavailable${statusSuffix}`
          : `上游服务暂不可用${statusSuffix}`,
        detail: error.message,
        actionHint: isEn
          ? "Upstream returned 5xx or is unreachable; resume from checkpoint later."
          : "上游返回 5xx 或服务不可达，请稍后使用断点续测重试。",
      };
    default:
      return {
        code: error.code,
        ...(error.httpStatus !== undefined
          ? { httpStatus: error.httpStatus }
          : {}),
        headline: isEn
          ? `Benchmark Error (${error.code}${statusSuffix})`
          : `运行异常 (${error.code}${statusSuffix})`,
        detail: error.message,
        actionHint: isEn
          ? "Inspect the event timeline and verify your model configuration or network."
          : "请查看事件时间线并检查模型配置或网络状态。",
      };
  }
}

function appendTimeline(
  current: readonly BenchmarkTimelineEntry[],
  entry: BenchmarkTimelineEntry,
): readonly BenchmarkTimelineEntry[] {
  const next = [...current, entry];
  return next.length > MAX_TIMELINE_ENTRIES
    ? next.slice(next.length - MAX_TIMELINE_ENTRIES)
    : next;
}

function formatCaseTag(caseDef: BenchmarkCase | undefined, caseId: CaseId): string {
  if (!caseDef) return String(caseId);
  if (caseDef.kind === "performance") {
    return caseDef.warmup ? `${caseDef.title} [Warmup]` : caseDef.title;
  }
  return `${caseDef.title} (${AIQ_DIMENSION_LABELS[caseDef.dimension]})`;
}

function computeProgressPercent(
  completedUnits: number,
  totalUnits: number,
  hasAiqCases: boolean,
  gradingCompleted: number,
  gradingTotal: number,
  phase: BenchmarkPhase,
): number {
  if (phase === "completed" || phase === "completed_with_failures") {
    return 100;
  }
  if (phase === "regrading") {
    if (gradingTotal <= 0) return 0;
    return Math.min(99, Math.round((gradingCompleted / gradingTotal) * 100));
  }
  if (totalUnits <= 0) return 0;
  const runWeight = hasAiqCases ? 85 : 100;
  const runPortion = Math.min(1, completedUnits / totalUnits) * runWeight;
  if (!hasAiqCases) {
    return Math.min(99, Math.round(runPortion));
  }
  const gradePortion =
    gradingTotal > 0 ? Math.min(1, gradingCompleted / gradingTotal) * 15 : 0;
  return Math.min(99, Math.round(runPortion + gradePortion));
}

function evictSecretsIfAuthFailed(
  runtime: CoreRuntime,
  provider: Provider,
  error: RunError | undefined,
): void {
  if (
    error?.code === "authentication_failed" &&
    provider.kind !== "local_runtime"
  ) {
    runtime.secrets.evictMemoryCache(provider.secretRef);
  }
}

async function gradeRunAttempts(params: {
  readonly runtime: CoreRuntime;
  readonly cases: readonly BenchmarkCase[];
  readonly attempts: readonly CaseAttemptResult[];
  readonly judgeProvider: Provider | undefined;
  readonly judgeConsentGranted: boolean;
  readonly mode: "standard" | "regrade_only";
  readonly signal: CancellationToken | undefined;
  readonly onUnitGraded?: (
    completed: number,
    total: number,
    caseDef: BenchmarkCase,
    attempt: CaseAttemptResult,
    error?: RunError,
  ) => void;
}): Promise<{
  readonly attempts: readonly CaseAttemptResult[];
  readonly errors: readonly RunError[];
  readonly cancelledDuringGrading: boolean;
}> {
  const {
    runtime,
    cases,
    attempts,
    judgeProvider,
    judgeConsentGranted,
    mode,
    signal,
    onUnitGraded,
  } = params;

  const effectiveJudgeConsent =
    judgeConsentGranted === true && judgeProvider !== undefined;
  const judgeProviders = effectiveJudgeConsent
    ? buildJudgeProviderMap(cases, judgeProvider)
    : undefined;
  const judgeDeps = effectiveJudgeConsent
    ? {
        transport: runtime.transport,
        secretStore: runtime.secrets,
      }
    : undefined;

  if (mode === "regrade_only") {
    const res = await regradeAttempts({
      cases,
      attempts,
      judgeConsentGranted: effectiveJudgeConsent,
      ...(judgeProviders !== undefined ? { judgeProviders } : {}),
      ...(judgeDeps !== undefined ? { judgeDeps } : {}),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (judgeProvider) {
      for (const err of res.errors) {
        evictSecretsIfAuthFailed(runtime, judgeProvider, err);
      }
    }
    return {
      attempts: res.attempts,
      errors: res.errors,
      cancelledDuringGrading: Boolean(signal?.isCancelled),
    };
  }

  const caseById = new Map<CaseId, BenchmarkCase>();
  for (const c of cases) {
    caseById.set(c.id, c);
  }

  // Only count succeeded AIQ attempts needing grading for progress denominator
  const gradingTotal = attempts.filter((a) => {
    const c = caseById.get(a.caseId);
    return (
      c !== undefined &&
      c.kind === "aiq" &&
      a.status === "succeeded" &&
      a.evaluation === undefined
    );
  }).length;

  let gradingCompleted = 0;
  let cancelledDuringGrading = false;
  const updatedAttempts: CaseAttemptResult[] = [];
  const errors: RunError[] = [];

  for (const attempt of attempts) {
    const caseDef = caseById.get(attempt.caseId);
    if (!caseDef) {
      updatedAttempts.push(attempt);
      continue;
    }

    // Preserve already graded attempts during resumed runs
    if (attempt.evaluation !== undefined) {
      updatedAttempts.push(attempt);
      continue;
    }

    if (signal?.isCancelled) {
      cancelledDuringGrading = true;
      updatedAttempts.push(attempt);
      continue;
    }

    const res = await gradeAttempt({
      caseDef,
      attempt,
      judgeConsentGranted: effectiveJudgeConsent,
      ...(judgeProviders !== undefined ? { judgeProviders } : {}),
      ...(judgeDeps !== undefined ? { judgeDeps } : {}),
      ...(signal !== undefined ? { signal } : {}),
      mode: "standard",
    });

    updatedAttempts.push(res.attempt);
    if (!res.ok) {
      errors.push(res.error);
      if (judgeProvider) {
        evictSecretsIfAuthFailed(runtime, judgeProvider, res.error);
      }
    }

    if (caseDef.kind === "aiq" && attempt.status === "succeeded") {
      gradingCompleted += 1;
      onUnitGraded?.(
        gradingCompleted,
        Math.max(1, gradingTotal),
        caseDef,
        res.attempt,
        res.ok ? undefined : res.error,
      );
    }
  }

  return {
    attempts: updatedAttempts,
    errors,
    cancelledDuringGrading,
  };
}

async function runCoreAndGrade(params: {
  readonly runtime: CoreRuntime;
  readonly provider: Provider;
  readonly dataset: DatasetSchema;
  readonly cases: readonly BenchmarkCase[];
  readonly suiteMode: BenchmarkSuiteMode;
  readonly plan: ReturnType<typeof createRunPlan>;
  readonly judgeProvider: Provider | undefined;
  readonly judgeConsentGranted: boolean;
  readonly locale?: "zh" | "en";
  readonly signal: CancellationToken | undefined;
  readonly resumeFrom?: {
    readonly previousRun: RunResult;
    readonly checkpoint: RunCheckpoint;
  };
  readonly onSnapshot: ((snapshot: LiveBenchmarkSnapshot) => void) | undefined;
}): Promise<BenchmarkOrchestrationOutcome> {
  const {
    runtime,
    provider,
    cases,
    suiteMode,
    plan,
    judgeProvider,
    judgeConsentGranted,
    locale = "zh",
    signal,
    resumeFrom,
    onSnapshot,
  } = params;

  const caseMap = new Map<CaseId, BenchmarkCase>();
  for (const c of cases) {
    caseMap.set(c.id, c);
  }

  const hasAiqCases = cases.some((c) => c.kind === "aiq");
  const totalLogicalUnits = cases.length * plan.mode.logicalRounds;
  const initialCompletedUnits = resumeFrom
    ? resumeFrom.checkpoint.completedUnitKeys.length
    : 0;

  let localSeq = 0;
  let unitStartMonoMs: number | null = null;
  let ttftLoggedForCurrentUnit = false;

  let snapshot: LiveBenchmarkSnapshot = {
    ...createIdleLiveSnapshot(suiteMode, plan.mode.logicalRounds),
    runId: plan.runId,
    phase: "running_cases",
    totalLogicalUnits,
    completedLogicalUnits: initialCompletedUnits,
    percentComplete: computeProgressPercent(
      initialCompletedUnits,
      totalLogicalUnits,
      hasAiqCases,
      0,
      0,
      "running_cases",
    ),
    performance: resumeFrom ? resumeFrom.previousRun.performance : null,
  };

  const publish = (patch: Partial<LiveBenchmarkSnapshot>): void => {
    snapshot = { ...snapshot, ...patch };
    onSnapshot?.(snapshot);
  };

  const pushTimeline = (
    kind: TimelineEventKind,
    label: string,
    detail: string,
    at?: IsoDateTime,
  ): readonly BenchmarkTimelineEntry[] => {
    localSeq += 1;
    return appendTimeline(snapshot.timeline, {
      id: `${plan.runId}_tl_${localSeq}`,
      sequence: localSeq,
      at: at ?? runtime.clock.nowIso(),
      kind,
      label,
      detail,
    });
  };

  publish({
    timeline: pushTimeline(
      "run_started",
      resumeFrom ? "从断点续测" : "启动跑分",
      resumeFrom
        ? `恢复 ${plan.provider.displayName}（已完成 ${initialCompletedUnits}/${totalLogicalUnits} 单元）`
        : `${plan.provider.displayName} · 共 ${totalLogicalUnits} 个逻辑单元`,
    ),
  });

  // Intercept checkpoint commits to read Core-computed PerformanceAggregate in real time
  const liveCheckpointRepo: CheckpointRepositoryPort = {
    async commitCheckpoint(payload: CheckpointCommitPayload): Promise<void> {
      await runtime.checkpoints.commitCheckpoint(payload);
      const latestErr = payload.latestAttempt?.error;
      const errDiag = latestErr
        ? classifyBenchmarkError(latestErr, runtime.platform, locale)
        : snapshot.latestError;
      if (latestErr) {
        evictSecretsIfAuthFailed(runtime, provider, latestErr);
      }
      publish({
        performance: payload.run.performance,
        latestError: errDiag,
      });
    },
    getCheckpoint(runId: RunId): Promise<RunCheckpoint | null> {
      return runtime.checkpoints.getCheckpoint(runId);
    },
  };

  const runner = new PerformanceBenchmarkRunner({
    clock: runtime.clock,
    transport: runtime.transport,
    secretStore: runtime.secrets,
    checkpointRepository: liveCheckpointRepo,
    runRepository: runtime.runs,
  });

  const handleProgressEvent = (ev: RunProgressEvent): void => {
    switch (ev.type) {
      case "run_started": {
        publish({
          totalLogicalUnits: ev.totalLogicalUnits,
          phase: "running_cases",
        });
        break;
      }
      case "unit_started": {
        const c = caseMap.get(ev.caseId);
        unitStartMonoMs = runtime.clock.nowMonotonicMs();
        ttftLoggedForCurrentUnit = false;
        publish({
          phase: "running_cases",
          currentCaseId: ev.caseId,
          currentCaseTitle: c?.title ?? String(ev.caseId),
          currentCaseKind: c?.kind ?? null,
          currentDimension: c?.kind === "aiq" ? c.dimension : null,
          currentLogicalRound: ev.logicalRound,
          currentAttempt: ev.attempt,
          receivedBytes: 0,
          visibleCharacterCount: 0,
          liveTtftMs: null,
          liveElapsedMs: 0,
          retryNotice: null,
          timeline: pushTimeline(
            "unit_started",
            `第 ${ev.logicalRound}/${plan.mode.logicalRounds} 轮`,
            `开始 ${formatCaseTag(c, ev.caseId)}（尝试 #${ev.attempt}）`,
            ev.at,
          ),
        });
        break;
      }
      case "stream_progress": {
        const elapsedMs =
          unitStartMonoMs !== null
            ? Math.max(0, Math.round(runtime.clock.nowMonotonicMs() - unitStartMonoMs))
            : null;
        let nextTimeline = snapshot.timeline;
        if (
          !ttftLoggedForCurrentUnit &&
          ev.timeToFirstTokenMs !== undefined
        ) {
          ttftLoggedForCurrentUnit = true;
          const c = caseMap.get(ev.caseId);
          nextTimeline = pushTimeline(
            "ttft",
            "首字响应 (TTFT)",
            `${c?.title ?? ev.caseId} · ${Math.round(ev.timeToFirstTokenMs)} ms`,
            ev.at,
          );
        }
        publish({
          receivedBytes: ev.receivedBytes,
          visibleCharacterCount: ev.visibleCharacterCount,
          liveTtftMs:
            ev.timeToFirstTokenMs !== undefined
              ? Math.round(ev.timeToFirstTokenMs)
              : snapshot.liveTtftMs,
          liveElapsedMs: elapsedMs,
          timeline: nextTimeline,
        });
        break;
      }
      case "unit_completed": {
        publish({
          completedLogicalUnits: ev.completedLogicalUnits,
          percentComplete: computeProgressPercent(
            ev.completedLogicalUnits,
            snapshot.totalLogicalUnits,
            hasAiqCases,
            snapshot.gradingCompletedCount,
            snapshot.gradingTotalCount,
            "running_cases",
          ),
          retryNotice: null,
          timeline: pushTimeline(
            "unit_completed",
            "单元完成",
            `进度 ${ev.completedLogicalUnits}/${snapshot.totalLogicalUnits}`,
            ev.at,
          ),
        });
        break;
      }
      case "retry_scheduled": {
        const c = caseMap.get(ev.caseId);
        const diag = classifyBenchmarkError(ev.error, runtime.platform, locale);
        const waitSec = Math.max(1, Math.ceil(ev.delayMs / 1000));
        publish({
          latestError: diag,
          retryNotice: {
            caseId: ev.caseId,
            caseTitle: c?.title ?? String(ev.caseId),
            logicalRound: ev.logicalRound,
            nextAttempt: ev.nextAttempt,
            delayMs: ev.delayMs,
            errorCode: ev.error.code,
            scheduledAtIso: ev.at,
          },
          timeline: pushTimeline(
            "retry_scheduled",
            `退避重试 (${ev.error.code})`,
            `${c?.title ?? ev.caseId} · ${waitSec}s 后尝试 #${ev.nextAttempt}`,
            ev.at,
          ),
        });
        break;
      }
      case "checkpoint_saved": {
        publish({
          timeline: pushTimeline(
            "checkpoint_saved",
            `断点已保存 #${ev.revision}`,
            `已持久化 ${snapshot.completedLogicalUnits}/${snapshot.totalLogicalUnits} 单元`,
            ev.at,
          ),
        });
        break;
      }
      case "run_finished": {
        publish({
          timeline: pushTimeline(
            "run_finished",
            "采集阶段结束",
            `状态：${ev.status}`,
            ev.at,
          ),
        });
        break;
      }
    }
  };

  const executedRun = await runner.execute({
    plan,
    provider,
    cases,
    ...(signal !== undefined ? { signal } : {}),
    onProgress: handleProgressEvent,
    ...(resumeFrom !== undefined ? { resumeFrom } : {}),
  });

  if (executedRun.terminalError) {
    evictSecretsIfAuthFailed(runtime, provider, executedRun.terminalError);
  }

  let finalRun: RunResult = executedRun;
  let gradingErrors: readonly RunError[] = [];
  let latestError: BenchmarkErrorDiagnostic | null = executedRun.terminalError
    ? classifyBenchmarkError(executedRun.terminalError, runtime.platform, locale)
    : snapshot.latestError;

  // Grade AIQ attempts if suite has AIQ cases and at least one attempt exists
  if (hasAiqCases && executedRun.attempts.length > 0 && !signal?.isCancelled) {
    const effectiveJudgeConsent =
      judgeConsentGranted === true && judgeProvider !== undefined;

    publish({
      phase: "grading",
      retryNotice: null,
      timeline: pushTimeline(
        "grading_started",
        "开始 AIQ 判分",
        effectiveJudgeConsent
          ? `客观题自动判分 + 开放题裁判 (${judgeProvider.displayName})`
          : "客观题自动判分（未授权裁判，开放题将标记 skipped / judge_consent_missing）",
      ),
    });

    const graded = await gradeRunAttempts({
      runtime,
      cases,
      attempts: executedRun.attempts,
      judgeProvider,
      judgeConsentGranted: effectiveJudgeConsent,
      mode: "standard",
      signal,
      onUnitGraded: (completed, total, caseDef, attempt, err) => {
        const evalSummary = err
          ? `裁判失败 (${err.code})`
          : attempt.evaluation?.mode === "objective"
            ? `客观题 ${attempt.evaluation.pointsAwarded}/${attempt.evaluation.maxPoints}`
            : attempt.evaluation?.mode === "llm_judge"
              ? `裁判打分 ${attempt.evaluation.pointsAwarded}/${attempt.evaluation.maxPoints}`
              : attempt.evaluation?.mode === "skipped"
                ? `已跳过 (${attempt.evaluation.reason})`
                : "已处理";

        publish({
          gradingCompletedCount: completed,
          gradingTotalCount: total,
          percentComplete: computeProgressPercent(
            snapshot.completedLogicalUnits,
            snapshot.totalLogicalUnits,
            true,
            completed,
            total,
            "grading",
          ),
          ...(err
            ? { latestError: classifyBenchmarkError(err, runtime.platform, locale) }
            : {}),
          timeline: pushTimeline(
            "grading_unit",
            `判分 ${completed}/${total}`,
            `${caseDef.title} · ${evalSummary}`,
          ),
        });
      },
    });

    gradingErrors = graded.errors;
    if (gradingErrors.length > 0 && gradingErrors[0] !== undefined) {
      latestError = classifyBenchmarkError(gradingErrors[0], runtime.platform, locale);
    }

    const aiqScore = computeAIQScore({
      cases,
      attempts: graded.attempts,
      logicalRounds: executedRun.plan.mode.logicalRounds,
      scoredAt: runtime.clock.nowIso(),
    });
    const performance = aggregatePerformance(graded.attempts, caseMap);

    let nextStatus: RunStatus = executedRun.status;
    if (graded.cancelledDuringGrading) {
      nextStatus = "cancelled";
    } else if (nextStatus === "completed" && gradingErrors.length > 0) {
      nextStatus = "completed_with_failures";
    }

    finalRun = {
      ...executedRun,
      plan: {
        ...executedRun.plan,
        judgeConsentGranted: effectiveJudgeConsent,
      },
      status: nextStatus,
      attempts: graded.attempts,
      performance,
      aiqScore,
    };

    await runtime.runs.saveRun(finalRun);
  }

  const finalPhase: BenchmarkPhase =
    finalRun.status === "completed"
      ? "completed"
      : finalRun.status === "completed_with_failures"
        ? "completed_with_failures"
        : finalRun.status === "cancelled"
          ? "cancelled"
          : "failed";

  publish({
    phase: finalPhase,
    performance: finalRun.performance,
    percentComplete:
      finalPhase === "completed" || finalPhase === "completed_with_failures"
        ? 100
        : snapshot.percentComplete,
    retryNotice: null,
    latestError,
    timeline: pushTimeline(
      "run_finished",
      finalPhase === "completed"
        ? "跑分完成"
        : finalPhase === "cancelled"
          ? "已停止并保存断点"
          : finalPhase === "completed_with_failures"
            ? "完成（含部分异常）"
            : "跑分失败",
      finalRun.aiqScore?.eligible && finalRun.aiqScore.totalAIQ !== null
        ? `AIQ 总分 ${finalRun.aiqScore.totalAIQ} · 已写入本地历史`
        : "结果已写入本地历史",
    ),
  });

  return {
    ok: true,
    run: finalRun,
    gradingErrors,
    latestError,
  };
}

/**
 * Starts a fresh benchmark run (Performance Only / AIQ Only / Full Benchmark).
 */
export async function executeBenchmarkRun(
  runtime: CoreRuntime,
  input: ExecuteBenchmarkInput,
): Promise<BenchmarkOrchestrationOutcome> {
  const dataset = await resolveDataset(runtime);
  const cases = selectCasesForSuite(dataset, input.suiteMode);
  const runId = generateRunId(input.suiteMode);
  const mode = roundPresetToRunMode(input.roundPreset);
  const effectiveJudgeConsent =
    input.judgeConsentGranted === true && input.judgeProvider !== undefined;

  const plan = createRunPlan({
    runId,
    provider: input.provider,
    datasetId: dataset.id,
    datasetVersion: dataset.version,
    cases,
    mode,
    platform: runtime.platform,
    judgeConsentGranted: effectiveJudgeConsent,
    clock: runtime.clock,
  });

  return runCoreAndGrade({
    runtime,
    provider: input.provider,
    dataset,
    cases,
    suiteMode: input.suiteMode,
    plan,
    judgeProvider: input.judgeProvider,
    judgeConsentGranted: effectiveJudgeConsent,
    ...(input.locale !== undefined ? { locale: input.locale } : {}),
    signal: input.signal,
    onSnapshot: input.onSnapshot,
  });
}

/**
 * Resumes an incomplete run from its persisted RunCheckpoint (`continue_pending`),
 * executing only pending logical units without double-counting completed ones.
 */
export async function resumeBenchmarkRun(
  runtime: CoreRuntime,
  input: ResumeBenchmarkInput,
): Promise<BenchmarkOrchestrationOutcome> {
  const previousRun = await runtime.runs.getRun(input.runId);
  if (!previousRun) {
    throw new Error("未找到对应的历史跑分记录，无法从断点续测。");
  }
  const checkpoint =
    (await runtime.checkpoints.getCheckpoint(input.runId)) ??
    previousRun.checkpoint ??
    null;
  if (!checkpoint) {
    throw new Error("该记录缺少断点信息 (RunCheckpoint)，无法续测。");
  }

  const allProviders = await runtime.prefs.getProviders();
  const provider = allProviders.find(
    (p) => p.id === previousRun.plan.provider.id,
  );
  if (!provider) {
    throw new Error(
      `被测模型 "${previousRun.plan.provider.displayName}" 已被删除，请重新配置后再启动新测试。`,
    );
  }

  const dataset = await resolveDataset(
    runtime,
    previousRun.plan.datasetId,
    previousRun.plan.datasetVersion,
  );
  const cases = resolveCasesByIds(dataset, previousRun.plan.caseIds);
  const suiteMode = inferSuiteModeFromCases(cases);

  return runCoreAndGrade({
    runtime,
    provider,
    dataset,
    cases,
    suiteMode,
    plan: previousRun.plan,
    judgeProvider: input.judgeProvider,
    judgeConsentGranted: input.judgeConsentGranted,
    ...(input.locale !== undefined ? { locale: input.locale } : {}),
    signal: input.signal,
    resumeFrom: {
      previousRun,
      checkpoint,
    },
    onSnapshot: input.onSnapshot,
  });
}

/**
 * Regrades persisted attempts (`regrade_only`) using Core's `regradeAttempts`
 * with SHA-256 integrity verification, NEVER re-invoking the candidate model.
 */
export async function regradeBenchmarkRun(
  runtime: CoreRuntime,
  input: RegradeBenchmarkInput,
): Promise<BenchmarkOrchestrationOutcome> {
  const existingRun = await runtime.runs.getRun(input.runId);
  if (!existingRun) {
    throw new Error("未找到对应的历史跑分记录，无法重新判分。");
  }

  const dataset = await resolveDataset(
    runtime,
    existingRun.plan.datasetId,
    existingRun.plan.datasetVersion,
  );
  const cases = resolveCasesByIds(dataset, existingRun.plan.caseIds);
  const suiteMode = inferSuiteModeFromCases(cases);
  const caseMap = new Map<CaseId, BenchmarkCase>();
  for (const c of cases) {
    caseMap.set(c.id, c);
  }

  const effectiveJudgeConsent =
    input.judgeConsentGranted === true && input.judgeProvider !== undefined;

  let localSeq = 0;
  const makeEntry = (
    kind: TimelineEventKind,
    label: string,
    detail: string,
  ): BenchmarkTimelineEntry => {
    localSeq += 1;
    return {
      id: `${existingRun.runId}_regrade_${localSeq}`,
      sequence: localSeq,
      at: runtime.clock.nowIso(),
      kind,
      label,
      detail,
    };
  };

  let snapshot: LiveBenchmarkSnapshot = {
    ...createIdleLiveSnapshot(suiteMode, existingRun.plan.mode.logicalRounds),
    runId: existingRun.runId,
    phase: "regrading",
    totalLogicalUnits: cases.length * existingRun.plan.mode.logicalRounds,
    completedLogicalUnits:
      existingRun.checkpoint?.completedUnitKeys.length ??
      cases.length * existingRun.plan.mode.logicalRounds,
    percentComplete: 35,
    performance: existingRun.performance,
    timeline: [
      makeEntry(
        "grading_started",
        "仅重新判分 (regrade_only)",
        effectiveJudgeConsent
          ? `SHA-256 校验持久化输出并调用裁判 (${input.judgeProvider.displayName})，不重复调用被测模型`
          : "SHA-256 校验持久化输出并执行客观题判分（未授权裁判，开放题保持 skipped）",
      ),
    ],
  };
  input.onSnapshot?.(snapshot);

  const regraded = await gradeRunAttempts({
    runtime,
    cases,
    attempts: existingRun.attempts,
    judgeProvider: input.judgeProvider,
    judgeConsentGranted: effectiveJudgeConsent,
    mode: "regrade_only",
    signal: input.signal,
  });

  const aiqScore = computeAIQScore({
    cases,
    attempts: regraded.attempts,
    logicalRounds: existingRun.plan.mode.logicalRounds,
    scoredAt: runtime.clock.nowIso(),
  });
  const performance = aggregatePerformance(regraded.attempts, caseMap);

  const totalUnits = cases.length * existingRun.plan.mode.logicalRounds;
  const completedUnits =
    existingRun.checkpoint?.completedUnitKeys.length ?? totalUnits;
  const hasPendingUnits = completedUnits < totalUnits;

  let nextStatus: RunStatus = existingRun.status;
  if (regraded.cancelledDuringGrading) {
    nextStatus = "cancelled";
  } else if (!hasPendingUnits) {
    const unitFinalStatuses = new Map<string, CaseAttemptResult["status"]>();
    for (const a of regraded.attempts) {
      unitFinalStatuses.set(buildUnitKey(a.caseId, a.logicalRound), a.status);
    }
    const anyFailedAttempt = Array.from(unitFinalStatuses.values()).some(
      (s) => s !== "succeeded",
    );
    nextStatus =
      regraded.errors.length === 0 && !anyFailedAttempt
        ? "completed"
        : "completed_with_failures";
  }

  const updatedRun: RunResult = {
    ...existingRun,
    plan: {
      ...existingRun.plan,
      judgeConsentGranted: effectiveJudgeConsent,
    },
    status: nextStatus,
    completedAt: existingRun.completedAt ?? runtime.clock.nowIso(),
    attempts: regraded.attempts,
    performance,
    aiqScore,
  };

  await runtime.runs.saveRun(updatedRun);

  const latestError =
    regraded.errors.length > 0 && regraded.errors[0] !== undefined
      ? classifyBenchmarkError(
          regraded.errors[0],
          runtime.platform,
          input.locale ?? "zh",
        )
      : null;

  const finalPhase: BenchmarkPhase =
    nextStatus === "completed"
      ? "completed"
      : nextStatus === "completed_with_failures"
        ? "completed_with_failures"
        : nextStatus === "cancelled"
          ? "cancelled"
          : "failed";

  snapshot = {
    ...snapshot,
    phase: finalPhase,
    percentComplete:
      finalPhase === "completed" || finalPhase === "completed_with_failures"
        ? 100
        : snapshot.percentComplete,
    performance,
    latestError,
    timeline: appendTimeline(
      snapshot.timeline,
      makeEntry(
        "run_finished",
        "重新判分完成",
        aiqScore.eligible && aiqScore.totalAIQ !== null
          ? `AIQ 总分 ${aiqScore.totalAIQ}（未重复调用被测模型）`
          : `AIQ 暂不可出总分（缺失 ${aiqScore.missingDimensions.length} 个维度）`,
      ),
    ),
  };
  input.onSnapshot?.(snapshot);

  return {
    ok: true,
    run: updatedRun,
    gradingErrors: regraded.errors,
    latestError,
  };
}

/**
 * Lists recent runs that can either be resumed from checkpoint (`continue_pending`)
 * or regraded from persisted SHA-256 outputs (`regrade_only`).
 */
export async function listRecoverableRuns(
  runtime: CoreRuntime,
): Promise<readonly RecoverableRunItem[]> {
  const dataset = await resolveDataset(runtime);
  const allRuns = await runtime.runs.listRuns();
  const recentRuns = allRuns.slice(0, 15);
  const items: RecoverableRunItem[] = [];

  for (const run of recentRuns) {
    const checkpoint =
      (await runtime.checkpoints.getCheckpoint(run.runId)) ??
      run.checkpoint ??
      null;
    const cases = resolveCasesByIds(dataset, run.plan.caseIds);
    const suiteMode = inferSuiteModeFromCases(cases);
    const totalUnits = run.plan.caseIds.length * run.plan.mode.logicalRounds;
    const completedUnits = checkpoint
      ? checkpoint.completedUnitKeys.length
      : Math.min(totalUnits, run.attempts.length);

    const isIncompleteStatus =
      run.status === "paused" ||
      run.status === "cancelled" ||
      run.status === "failed" ||
      run.status === "running";

    const canContinuePending =
      checkpoint !== null &&
      completedUnits < totalUnits &&
      (isIncompleteStatus || checkpoint.nextPendingUnitKey !== undefined);

    const hasAiqCases = cases.some((c) => c.kind === "aiq");
    const hasRegradableAttempt = run.attempts.some(
      (a) =>
        a.status === "succeeded" &&
        a.output !== undefined &&
        !a.output.truncatedForStorage,
    );
    const hasJudgeConsentSkipped = run.attempts.some(
      (a) =>
        a.evaluation?.mode === "skipped" &&
        a.evaluation.reason === "judge_consent_missing",
    );
    const hasJudgeFailures = run.attempts.some(
      (a) => a.error?.code === "judge_failed",
    );
    const aiqIncomplete =
      hasAiqCases && (run.aiqScore === undefined || !run.aiqScore.eligible);

    const canRegradeOnly =
      hasAiqCases &&
      hasRegradableAttempt &&
      (aiqIncomplete || hasJudgeConsentSkipped || hasJudgeFailures);

    if (!canContinuePending && !canRegradeOnly) {
      continue;
    }

    let reasonSummary = "";
    if (canContinuePending && canRegradeOnly) {
      reasonSummary = `未完成 (${completedUnits}/${totalUnits})，且已有持久化输出支持仅重判`;
    } else if (canContinuePending) {
      reasonSummary = `断点待续测（已完成 ${completedUnits}/${totalUnits} 单元）`;
    } else if (hasJudgeConsentSkipped) {
      reasonSummary = "开放题因未授权裁判已跳过，补充 Judge 授权后可仅重判";
    } else if (hasJudgeFailures) {
      reasonSummary = "存在裁判判分失败，可直接复用持久化输出仅重判";
    } else {
      reasonSummary = "支持复用 SHA-256 校验输出重新判分并计算 AIQ";
    }

    items.push({
      run,
      checkpoint,
      suiteMode,
      completedUnits,
      totalUnits,
      canContinuePending,
      canRegradeOnly,
      hasJudgeConsentSkipped,
      hasJudgeFailures,
      reasonSummary,
    });
  }

  return items;
}

export async function discardRecoverableRun(
  runtime: CoreRuntime,
  runId: RunId,
): Promise<void> {
  await runtime.runs.deleteRun(runId);
}
