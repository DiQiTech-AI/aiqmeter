import {
  aggregatePerformance,
  computeAIQScore,
  createRunPlan,
  getBuiltinDefaultDataset,
  REDACTION_RULE_VERSION,
  sha256Hex,
  toProviderSnapshot,
  type AttemptId,
  type BenchmarkCase,
  type CaseAttemptResult,
  type CaseId,
  type CloudProvider,
  type EvaluationEvidence,
  type IsoDateTime,
  type ProviderId,
  type RunId,
  type RunResult,
  type SecretRef,
} from "@aiqmeter/core";
import type { CoreRuntime } from "./core-runtime";

export const DEMO_RUN_ID_FRONTIER = "demo_run_frontier_pro_v1" as RunId;
export const DEMO_RUN_ID_FLASH = "demo_run_swift_flash_v1" as RunId;

export const DEMO_RUN_IDS: readonly RunId[] = [
  DEMO_RUN_ID_FRONTIER,
  DEMO_RUN_ID_FLASH,
];

interface DemoProfileSpec {
  readonly runId: RunId;
  readonly provider: CloudProvider;
  readonly startedAt: IsoDateTime;
  readonly completedAt: IsoDateTime;
  readonly ttftMs: number;
  readonly generationMs: number;
  readonly outputTokens: number;
  /** Case-level objective pass override (default true). */
  readonly objectiveMisses: ReadonlySet<string>;
  /** Judged case score fraction in [0, 1]. */
  readonly judgeScoreRatio: Readonly<Record<string, number>>;
}

const DEMO_JUDGE_PROVIDER: CloudProvider = {
  id: "demo_judge_ref" as ProviderId,
  kind: "cloud",
  vendor: "openai",
  displayName: "示例裁判 · Judge Ref",
  model: "demo-judge-v1",
  secretRef: "sec_demo_judge" as SecretRef,
  connection: { mode: "direct" },
  requestTimeoutMs: 30000,
};

function buildDemoAttempt(
  caseDef: BenchmarkCase,
  spec: DemoProfileSpec,
  index: number,
): CaseAttemptResult {
  const attemptId = `${spec.runId}_att_${index + 1}` as AttemptId;
  const promptText = caseDef.prompt.map((m) => `${m.role}:${m.content}`).join("\n");
  const inputSha256 = sha256Hex(promptText);
  const jitter = (index % 5) * 14;
  const ttftMs = Math.round(spec.ttftMs + jitter);
  const genMs = Math.round(spec.generationMs + (index % 3) * 110);
  const totalLatencyMs = ttftMs + genMs;
  const outTokens =
    caseDef.kind === "performance"
      ? caseDef.warmup
        ? 36
        : spec.outputTokens
      : 96 + (index % 4) * 24;
  const throughput = Number((outTokens / (genMs / 1000)).toFixed(2));

  let sampleOutputText = "";
  let evaluation: EvaluationEvidence;

  if (caseDef.kind === "performance") {
    sampleOutputText = caseDef.warmup
      ? "Warming up a benchmark connection stabilizes TLS handshakes and model residency before timed measurements."
      : "TCP congestion control balances link utilization against packet loss through slow start, congestion avoidance (AIMD), fast retransmit, and fast recovery. Modern algorithms such as CUBIC and BBR further decouple recovery from raw packet-drop signals to maintain low queuing delay.";
    evaluation = {
      mode: "skipped",
      reason: "not_aiq_case",
    };
  } else if (caseDef.evaluation.mode === "objective") {
    const passed = !spec.objectiveMisses.has(caseDef.id);
    sampleOutputText = passed
      ? `[示例标准输出] 题目 ${caseDef.title} 已给出准确答案并通过客观规则校验。`
      : `[示例偏差输出] 题目 ${caseDef.title} 的输出未满足精确客观校验条件。`;
    evaluation = {
      mode: "objective",
      passed,
      pointsAwarded: passed ? caseDef.evaluation.maxPoints : 0,
      maxPoints: caseDef.evaluation.maxPoints,
      explanation: passed
        ? "Demo sample response matched objective verification criteria."
        : "Demo sample response missed one strict objective verification constraint.",
    };
  } else {
    const ratio = spec.judgeScoreRatio[caseDef.id] ?? 0.85;
    const rubric = caseDef.evaluation.rubric;
    const criteria = rubric.criteria.map((c) => {
      const rawScore = c.minScore + (c.maxScore - c.minScore) * ratio;
      const score = Number(rawScore.toFixed(1));
      return {
        criterionId: c.id,
        score,
        minScore: c.minScore,
        maxScore: c.maxScore,
        evidence: [
          `Demo rubric assessment for "${c.title}" (${score}/${c.maxScore}).`,
        ],
      };
    });
    const pointsAwarded = Number((rubric.maxPoints * ratio).toFixed(2));
    sampleOutputText = `[示例开放题回答] 针对「${caseDef.title}」给出结构化推理、关键边界条件分析与清晰结论。`;
    evaluation = {
      mode: "llm_judge",
      pointsAwarded,
      maxPoints: rubric.maxPoints,
      rubricVersion: rubric.version,
      judge: toProviderSnapshot(DEMO_JUDGE_PROVIDER),
      criteria,
      rationale:
        "Built-in read-only demo evaluation illustrating transparent criterion-level LLM-as-a-Judge scoring.",
      rawJudgeOutputSha256: sha256Hex(`${spec.runId}:${caseDef.id}:${ratio}`),
    };
  }

  return {
    attemptId,
    caseId: caseDef.id,
    logicalRound: 1,
    attempt: 1,
    status: "succeeded",
    startedAt: spec.startedAt,
    completedAt: spec.completedAt,
    inputSha256,
    output: {
      text: sampleOutputText,
      finishReason: "stop",
      providerResponseId: `demo_${spec.runId}_${index + 1}`,
      truncatedForStorage: false,
      sha256: sha256Hex(sampleOutputText),
      redaction: {
        ruleVersion: REDACTION_RULE_VERSION,
        applied: false,
        matchCount: 0,
      },
    },
    performance: {
      logicalRound: 1,
      attempt: 1,
      requestStartedAt: spec.startedAt,
      timeToFirstTokenMs: ttftMs,
      generationDurationMs: genMs,
      totalLatencyMs,
      throughputTokensPerSecond: throughput,
      tokenCounts: {
        input: 120,
        output: outTokens,
        source: "provider_usage",
        scope: "visible_output",
        aggregateEligibility: "eligible_visible_output",
      },
    },
    evaluation,
  };
}

function buildDemoRunResult(
  runtime: CoreRuntime,
  spec: DemoProfileSpec,
): RunResult {
  const dataset = getBuiltinDefaultDataset();
  const plan = createRunPlan({
    runId: spec.runId,
    provider: spec.provider,
    datasetId: dataset.id,
    datasetVersion: dataset.version,
    cases: dataset.cases,
    mode: { kind: "quick", logicalRounds: 1 },
    platform: runtime.platform,
    judgeConsentGranted: true,
    clock: runtime.clock,
  });

  const attempts = dataset.cases.map((c, idx) =>
    buildDemoAttempt(c, spec, idx),
  );
  const caseMap = new Map<CaseId, BenchmarkCase>(
    dataset.cases.map((c) => [c.id, c]),
  );
  const performance = aggregatePerformance(attempts, caseMap);
  const aiqScore = computeAIQScore({
    cases: dataset.cases,
    attempts,
    logicalRounds: 1,
    scoredAt: spec.completedAt,
  });

  return {
    schemaVersion: "1.0",
    runId: spec.runId,
    plan,
    status: "completed",
    startedAt: spec.startedAt,
    completedAt: spec.completedAt,
    attempts,
    performance,
    aiqScore,
    progressLog: [
      {
        type: "run_started",
        runId: spec.runId,
        sequence: 1,
        at: spec.startedAt,
        totalLogicalUnits: dataset.cases.length,
      },
      {
        type: "run_finished",
        runId: spec.runId,
        sequence: 2,
        at: spec.completedAt,
        status: "completed",
      },
    ],
  };
}

/**
 * Loads two built-in, read-only, ADR-002 strictly comparable demo runs into
 * local storage so users without an API key can immediately inspect the AIQ
 * gauge, 5-dimension radar chart, performance comparison, and share cards.
 * Idempotent: overwrites only the two deterministic demo run IDs.
 */
export async function loadDemoBenchmarkRuns(
  runtime: CoreRuntime,
): Promise<readonly RunResult[]> {
  const specs: readonly DemoProfileSpec[] = [
    {
      runId: DEMO_RUN_ID_FRONTIER,
      provider: {
        id: "demo_frontier_pro" as ProviderId,
        kind: "cloud",
        vendor: "openai",
        displayName: "示例 · Frontier Pro",
        model: "demo-frontier-pro",
        secretRef: "sec_demo_frontier" as SecretRef,
        connection: { mode: "direct" },
        requestTimeoutMs: 30000,
      },
      startedAt: "2026-12-28T10:00:00.000Z" as IsoDateTime,
      completedAt: "2026-12-28T10:01:18.000Z" as IsoDateTime,
      ttftMs: 342,
      generationMs: 2890,
      outputTokens: 256,
      objectiveMisses: new Set<string>([]),
      judgeScoreRatio: {
        "logic-fallacy-03": 0.92,
        "math-proof-03": 0.9,
        "coding-ratelimit-03": 0.88,
        "if-release-note-03": 0.95,
        "fact-hallucination-03": 0.85,
      },
    },
    {
      runId: DEMO_RUN_ID_FLASH,
      provider: {
        id: "demo_swift_flash" as ProviderId,
        kind: "cloud",
        vendor: "google",
        displayName: "示例 · Swift Flash",
        model: "demo-swift-flash",
        secretRef: "sec_demo_flash" as SecretRef,
        connection: { mode: "direct" },
        requestTimeoutMs: 30000,
      },
      startedAt: "2026-12-28T10:05:00.000Z" as IsoDateTime,
      completedAt: "2026-12-28T10:05:44.000Z" as IsoDateTime,
      ttftMs: 148,
      generationMs: 1520,
      outputTokens: 256,
      objectiveMisses: new Set<string>(["math-bayes-02", "coding-bug-02"]),
      judgeScoreRatio: {
        "logic-fallacy-03": 0.78,
        "math-proof-03": 0.72,
        "coding-ratelimit-03": 0.76,
        "if-release-note-03": 0.86,
        "fact-hallucination-03": 0.8,
      },
    },
  ];

  const results: RunResult[] = [];
  for (const spec of specs) {
    const run = buildDemoRunResult(runtime, spec);
    await runtime.runs.saveRun(run);
    results.push(run);
  }
  return results;
}

export function isDemoRunId(runId: RunId): boolean {
  return DEMO_RUN_IDS.includes(runId);
}

export async function clearDemoBenchmarkRuns(
  runtime: CoreRuntime,
): Promise<void> {
  for (const id of DEMO_RUN_IDS) {
    await runtime.runs.deleteRun(id);
  }
}
