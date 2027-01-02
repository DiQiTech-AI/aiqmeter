import type {
  AttemptId,
  CaseId,
  DatasetId,
  IsoDateTime,
  JsonValue,
  ProviderSnapshot,
  RunId,
  Sha256,
} from "./provider";
import type { AIQScore } from "./score";

export type RunMode =
  | { readonly kind: "quick"; readonly logicalRounds: 1 }
  | { readonly kind: "multi_round"; readonly logicalRounds: number };

export interface RetryPolicy {
  readonly maxAttemptsPerUnit: number;
  readonly initialBackoffMs: number;
  readonly maxBackoffMs: number;
  readonly jitterRatio: number;
  readonly retryableCodes: readonly RunErrorCode[];
}

export interface RunPlan {
  readonly runId: RunId;
  readonly provider: ProviderSnapshot;
  readonly datasetId: DatasetId;
  readonly datasetVersion: string;
  readonly mode: RunMode;
  readonly platform: "ios" | "android" | "web" | "unknown";
  readonly comparisonConfig: {
    readonly generationParametersSha256: Sha256;
    readonly warmupPolicy: "exclude_marked_warmup";
  };
  readonly retryPolicy: RetryPolicy;
  readonly caseIds: readonly CaseId[];
  readonly judgeConsentGranted: boolean;
  readonly createdAt: IsoDateTime;
}

export type RunErrorCode =
  | "timeout"
  | "rate_limited"
  | "authentication_failed"
  | "cors_suspected"
  | "network_interrupted"
  | "stream_protocol_error"
  | "invalid_provider_response"
  | "provider_unavailable"
  | "judge_failed"
  | "dataset_invalid"
  | "cancelled"
  | "storage_failed"
  | "unknown";

export interface RunError {
  readonly code: RunErrorCode;
  readonly phase:
    | "connectivity"
    | "request"
    | "stream"
    | "verification"
    | "judge"
    | "persistence";
  readonly message: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly providerRequestId?: string;
  readonly causeCode?: string;
}

export type TokenCountSource =
  | "provider_usage"
  | "exact_tokenizer"
  | "estimated_tokenizer"
  | "unavailable";

export interface TokenCounts {
  readonly input?: number;
  readonly output?: number;
  readonly reasoning?: number;
  readonly source: TokenCountSource;
  readonly scope: "visible_output" | "includes_reasoning" | "unknown";
  readonly aggregateEligibility:
    | "eligible_visible_output"
    | "excluded_includes_reasoning"
    | "excluded_unknown";
  readonly tokenizerId?: string;
}

export interface PerformanceSample {
  readonly logicalRound: number;
  readonly attempt: number;
  readonly requestStartedAt: IsoDateTime;
  readonly timeToFirstTokenMs?: number;
  readonly generationDurationMs?: number;
  readonly totalLatencyMs: number;
  readonly throughputTokensPerSecond?: number;
  readonly tokenCounts: TokenCounts;
}

export interface RawModelOutput {
  /** Provider 完整输出经已知 secret 回显脱敏后的持久化文本。 */
  readonly text: string;
  readonly finishReason?: string;
  readonly providerResponseId?: string;
  readonly truncatedForStorage: boolean;
  readonly sha256: Sha256;
  readonly redaction: {
    readonly ruleVersion: string;
    readonly applied: boolean;
    readonly matchCount: number;
  };
}

export interface ObjectiveEvaluationEvidence {
  readonly mode: "objective";
  readonly passed: boolean;
  readonly pointsAwarded: number;
  readonly maxPoints: number;
  readonly explanation: string;
  readonly extractedValue?: JsonValue;
}

export interface JudgeCriterionScore {
  readonly criterionId: string;
  readonly score: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly evidence: readonly string[];
}

export interface JudgeEvaluationEvidence {
  readonly mode: "llm_judge";
  readonly pointsAwarded: number;
  readonly maxPoints: number;
  readonly rubricVersion: string;
  readonly judge: ProviderSnapshot;
  readonly criteria: readonly JudgeCriterionScore[];
  readonly rationale: string;
  readonly rawJudgeOutputSha256: Sha256;
}

export interface SkippedEvaluationEvidence {
  readonly mode: "skipped";
  readonly reason: "not_aiq_case" | "judge_consent_missing" | "upstream_failed";
}

export type EvaluationEvidence =
  | ObjectiveEvaluationEvidence
  | JudgeEvaluationEvidence
  | SkippedEvaluationEvidence;

export interface CaseAttemptResult {
  readonly attemptId: AttemptId;
  readonly caseId: CaseId;
  readonly logicalRound: number;
  readonly attempt: number;
  readonly status: "succeeded" | "failed" | "cancelled";
  readonly startedAt: IsoDateTime;
  readonly completedAt: IsoDateTime;
  readonly inputSha256: Sha256;
  readonly output?: RawModelOutput;
  readonly performance?: PerformanceSample;
  readonly evaluation?: EvaluationEvidence;
  readonly error?: RunError;
}

export interface MetricSummary {
  readonly sampleCount: number;
  readonly mean: number | null;
  readonly p95: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

export interface PerformanceAggregate {
  readonly eligibleTerminalUnitCount: number;
  readonly successfulUnitCount: number;
  readonly failedUnitCount: number;
  readonly successRate: number | null;
  readonly ttftMs: MetricSummary;
  readonly throughputTokensPerSecond: MetricSummary;
  readonly totalLatencyMs: MetricSummary;
  readonly excludedRetryAttemptCount: number;
  readonly excludedWarmupUnitCount: number;
  readonly excludedNonTerminalUnitCount: number;
}

export interface RunCheckpoint {
  readonly runId: RunId;
  readonly revision: number;
  readonly stateHash: Sha256;
  readonly committedAttemptIds: readonly AttemptId[];
  readonly completedUnitKeys: readonly string[];
  readonly nextPendingUnitKey?: string;
  readonly persistedAt: IsoDateTime;
  readonly resumeMode: "continue_pending" | "regrade_only";
}

export type RunProgressEvent =
  | {
      readonly type: "run_started";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly totalLogicalUnits: number;
    }
  | {
      readonly type: "unit_started";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly caseId: CaseId;
      readonly logicalRound: number;
      readonly attempt: number;
    }
  | {
      readonly type: "stream_progress";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly caseId: CaseId;
      readonly logicalRound: number;
      readonly receivedBytes: number;
      readonly visibleCharacterCount: number;
      readonly timeToFirstTokenMs?: number;
    }
  | {
      readonly type: "unit_completed";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly attemptId: AttemptId;
      readonly completedLogicalUnits: number;
    }
  | {
      readonly type: "retry_scheduled";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly caseId: CaseId;
      readonly logicalRound: number;
      readonly nextAttempt: number;
      readonly delayMs: number;
      readonly error: RunError;
    }
  | {
      readonly type: "checkpoint_saved";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly revision: number;
    }
  | {
      readonly type: "run_finished";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly status: RunStatus;
    };

export type RunStatus =
  | "planned"
  | "running"
  | "paused"
  | "completed"
  | "completed_with_failures"
  | "cancelled"
  | "failed";

export interface RunResult {
  readonly schemaVersion: "1.0";
  readonly runId: RunId;
  readonly plan: RunPlan;
  readonly status: RunStatus;
  readonly startedAt: IsoDateTime;
  readonly completedAt?: IsoDateTime;
  readonly attempts: readonly CaseAttemptResult[];
  readonly performance: PerformanceAggregate;
  readonly aiqScore?: AIQScore;
  readonly progressLog: readonly RunProgressEvent[];
  readonly checkpoint?: RunCheckpoint;
  readonly terminalError?: RunError;
}
