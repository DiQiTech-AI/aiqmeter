import { ALL_AIQ_DIMENSIONS } from "../datasets/selector";
import {
  redactRunError,
  redactText,
  toExportProviderProjection,
} from "../engine/redaction";
import type {
  AttemptId,
  CaseId,
  DatasetId,
  ExportProviderProjection,
  IsoDateTime,
  RunId,
  SecretMaterial,
  Sha256,
} from "../types/provider";
import type {
  CaseAttemptResult,
  EvaluationEvidence,
  JudgeCriterionScore,
  PerformanceAggregate,
  PerformanceSample,
  RawModelOutput,
  RunError,
  RunMode,
  RunPlan,
  RunProgressEvent,
  RunResult,
  RunStatus,
} from "../types/run";
import type { AIQScore } from "../types/score";

export interface ExportOptions {
  /** Include secondary-redacted raw model outputs (default: false). */
  readonly includeRawOutputs?: boolean;
  /** Include secondary-redacted Judge rationale and criterion evidence (default: false). */
  readonly includeJudgeRationale?: boolean;
  /** Include run progress event log (default: false). */
  readonly includeProgressLog?: boolean;
  /** Additional secret values to scan and redact during secondary export pass. */
  readonly secretsToRedact?: readonly (SecretMaterial | string)[];
  readonly exportedAt?: IsoDateTime;
}

export type ExportEvaluationDto =
  | {
      readonly mode: "objective";
      readonly passed: boolean;
      readonly pointsAwarded: number;
      readonly maxPoints: number;
      readonly explanation: string;
    }
  | {
      readonly mode: "llm_judge";
      readonly pointsAwarded: number;
      readonly maxPoints: number;
      readonly rubricVersion: string;
      readonly judge: ExportProviderProjection;
      readonly criteria: readonly {
        readonly criterionId: string;
        readonly score: number;
        readonly minScore: number;
        readonly maxScore: number;
        readonly evidence?: readonly string[];
      }[];
      readonly rationale?: string;
      readonly rawJudgeOutputSha256: Sha256;
    }
  | {
      readonly mode: "skipped";
      readonly reason: "not_aiq_case" | "judge_consent_missing" | "upstream_failed";
    };

export interface ExportCaseAttemptDto {
  readonly attemptId: AttemptId;
  readonly caseId: CaseId;
  readonly logicalRound: number;
  readonly attempt: number;
  readonly status: CaseAttemptResult["status"];
  readonly startedAt: IsoDateTime;
  readonly completedAt: IsoDateTime;
  readonly inputSha256: Sha256;
  readonly performance?: PerformanceSample;
  readonly evaluation?: ExportEvaluationDto;
  readonly output?: RawModelOutput;
  readonly error?: RunError;
}

export interface RunExportDto {
  readonly schema: "aiqmeter.export";
  readonly schemaVersion: "1.0";
  readonly exportedAt?: IsoDateTime;
  readonly runId: RunId;
  readonly status: RunStatus;
  readonly startedAt: IsoDateTime;
  readonly completedAt?: IsoDateTime;
  readonly provider: ExportProviderProjection;
  readonly dataset: {
    readonly id: DatasetId;
    readonly version: string;
  };
  readonly mode: RunMode;
  readonly platform: RunPlan["platform"];
  readonly comparisonConfig: RunPlan["comparisonConfig"];
  readonly judgeConsentGranted: boolean;
  readonly performance: PerformanceAggregate;
  readonly aiqScore?: AIQScore;
  readonly attempts: readonly ExportCaseAttemptDto[];
  readonly progressLog?: readonly RunProgressEvent[];
  readonly terminalError?: RunError;
  readonly exportOptions: {
    readonly includeRawOutputs: boolean;
    readonly includeJudgeRationale: boolean;
    readonly includeProgressLog: boolean;
  };
}

function projectEvaluation(
  evaluation: EvaluationEvidence,
  includeJudgeRationale: boolean,
  secrets: readonly (SecretMaterial | string)[],
): ExportEvaluationDto {
  if (evaluation.mode === "skipped") {
    return {
      mode: "skipped",
      reason: evaluation.reason,
    };
  }

  if (evaluation.mode === "objective") {
    return {
      mode: "objective",
      passed: evaluation.passed,
      pointsAwarded: evaluation.pointsAwarded,
      maxPoints: evaluation.maxPoints,
      explanation: redactText(evaluation.explanation, secrets).text,
    };
  }

  const criteria = evaluation.criteria.map((c: JudgeCriterionScore) => ({
    criterionId: c.criterionId,
    score: c.score,
    minScore: c.minScore,
    maxScore: c.maxScore,
    ...(includeJudgeRationale
      ? {
          evidence: c.evidence.map((ev) => redactText(ev, secrets).text),
        }
      : {}),
  }));

  return {
    mode: "llm_judge",
    pointsAwarded: evaluation.pointsAwarded,
    maxPoints: evaluation.maxPoints,
    rubricVersion: evaluation.rubricVersion,
    judge: toExportProviderProjection(evaluation.judge),
    criteria,
    ...(includeJudgeRationale
      ? { rationale: redactText(evaluation.rationale, secrets).text }
      : {}),
    rawJudgeOutputSha256: evaluation.rawJudgeOutputSha256,
  };
}

function secondaryRedactOutput(
  output: RawModelOutput,
  secrets: readonly (SecretMaterial | string)[],
): RawModelOutput {
  const res = redactText(output.text, secrets);
  return {
    text: res.text,
    ...(output.finishReason !== undefined
      ? { finishReason: output.finishReason }
      : {}),
    ...(output.providerResponseId !== undefined
      ? { providerResponseId: output.providerResponseId }
      : {}),
    truncatedForStorage: output.truncatedForStorage,
    sha256: output.sha256,
    redaction: {
      ruleVersion: res.redaction.ruleVersion,
      applied: output.redaction.applied || res.redaction.applied,
      matchCount: output.redaction.matchCount + res.redaction.matchCount,
    },
  };
}

function projectProgressEvent(
  event: RunProgressEvent,
  secrets: readonly (SecretMaterial | string)[],
): RunProgressEvent {
  if (event.type === "retry_scheduled") {
    return {
      ...event,
      error: redactRunError(event.error, secrets),
    };
  }
  return event;
}

/**
 * Builds a versioned, privacy-safe Export DTO from a RunResult.
 * - Defaults: includeRawOutputs=false, includeJudgeRationale=false, includeProgressLog=false.
 * - Uses strict ExportProviderProjection (never emits ProviderId, SecretRef, endpointOrigin, headers).
 * - Applies secondary redactText scanning to any opted-in text, rationale, evidence, and errors.
 */
export function buildExportDto(
  runResult: RunResult,
  options: ExportOptions = {},
): RunExportDto {
  const includeRawOutputs = options.includeRawOutputs === true;
  const includeJudgeRationale = options.includeJudgeRationale === true;
  const includeProgressLog = options.includeProgressLog === true;
  const secrets = options.secretsToRedact ?? [];

  const attempts: ExportCaseAttemptDto[] = runResult.attempts.map((a) => ({
    attemptId: a.attemptId,
    caseId: a.caseId,
    logicalRound: a.logicalRound,
    attempt: a.attempt,
    status: a.status,
    startedAt: a.startedAt,
    completedAt: a.completedAt,
    inputSha256: a.inputSha256,
    ...(a.performance !== undefined ? { performance: a.performance } : {}),
    ...(a.evaluation !== undefined
      ? {
          evaluation: projectEvaluation(
            a.evaluation,
            includeJudgeRationale,
            secrets,
          ),
        }
      : {}),
    ...(includeRawOutputs && a.output !== undefined
      ? { output: secondaryRedactOutput(a.output, secrets) }
      : {}),
    ...(a.error !== undefined
      ? { error: redactRunError(a.error, secrets) }
      : {}),
  }));

  return {
    schema: "aiqmeter.export",
    schemaVersion: "1.0",
    ...(options.exportedAt !== undefined
      ? { exportedAt: options.exportedAt }
      : {}),
    runId: runResult.runId,
    status: runResult.status,
    startedAt: runResult.startedAt,
    ...(runResult.completedAt !== undefined
      ? { completedAt: runResult.completedAt }
      : {}),
    provider: toExportProviderProjection(runResult.plan.provider),
    dataset: {
      id: runResult.plan.datasetId,
      version: runResult.plan.datasetVersion,
    },
    mode: runResult.plan.mode,
    platform: runResult.plan.platform,
    comparisonConfig: runResult.plan.comparisonConfig,
    judgeConsentGranted: runResult.plan.judgeConsentGranted,
    performance: runResult.performance,
    ...(runResult.aiqScore !== undefined
      ? { aiqScore: runResult.aiqScore }
      : {}),
    attempts,
    ...(includeProgressLog
      ? {
          progressLog: runResult.progressLog.map((evt) =>
            projectProgressEvent(evt, secrets),
          ),
        }
      : {}),
    ...(runResult.terminalError !== undefined
      ? { terminalError: redactRunError(runResult.terminalError, secrets) }
      : {}),
    exportOptions: {
      includeRawOutputs,
      includeJudgeRationale,
      includeProgressLog,
    },
  };
}

/**
 * Serializes a RunResult to a safe, pretty-printed JSON export string.
 */
export function exportRunToJson(
  runResult: RunResult,
  options: ExportOptions = {},
): string {
  const dto = buildExportDto(runResult, options);
  return JSON.stringify(dto, null, 2);
}

function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  return val.toFixed(digits);
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  return `${(val * 100).toFixed(1)}%`;
}

/**
 * Renders a RunResult to a clean, privacy-safe Markdown report using the same
 * Export DTO and secondary redaction rules as JSON export.
 */
export function exportRunToMarkdown(
  runResult: RunResult,
  options: ExportOptions = {},
): string {
  const dto = buildExportDto(runResult, options);
  const lines: string[] = [];

  lines.push("# AIQMeter Benchmark Report");
  lines.push("");
  lines.push("## Overview");
  lines.push(`- **Run ID**: \`${dto.runId}\``);
  lines.push(`- **Status**: \`${dto.status}\``);
  lines.push(`- **Model**: ${dto.provider.displayName} (\`${dto.provider.model}\`)`);
  lines.push(
    `- **Provider Kind**: \`${dto.provider.kind}\`${dto.provider.vendor ? ` (${dto.provider.vendor})` : ""}${dto.provider.localRuntime ? ` (${dto.provider.localRuntime})` : ""}`,
  );
  lines.push(`- **Connection Mode**: \`${dto.provider.connectionMode}\``);
  lines.push(`- **Platform**: \`${dto.platform}\``);
  lines.push(`- **Dataset**: \`${dto.dataset.id}\` v${dto.dataset.version}`);
  lines.push(
    `- **Mode**: \`${dto.mode.kind}\` (${dto.mode.logicalRounds} logical round${dto.mode.logicalRounds === 1 ? "" : "s"})`,
  );
  lines.push(`- **Started At**: ${dto.startedAt}`);
  if (dto.completedAt) {
    lines.push(`- **Completed At**: ${dto.completedAt}`);
  }
  lines.push("");

  lines.push("## AIQ Score");
  if (!dto.aiqScore) {
    lines.push("_No AIQ score computed for this run._");
  } else {
    lines.push(`- **Algorithm**: \`${dto.aiqScore.algorithmVersion}\``);
    lines.push(
      `- **Eligible**: ${dto.aiqScore.eligible ? "Yes" : "No"}`,
    );
    lines.push(
      `- **Total AIQ**: **${dto.aiqScore.totalAIQ !== null ? dto.aiqScore.totalAIQ.toFixed(2) : "N/A"}** / 100`,
    );
    if (dto.aiqScore.missingDimensions.length > 0) {
      lines.push(
        `- **Missing Dimensions**: ${dto.aiqScore.missingDimensions.join(", ")}`,
      );
    }
    lines.push("");
    lines.push("| Dimension | Score | Earned / Available | Weight | Cases |");
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    for (const dim of ALL_AIQ_DIMENSIONS) {
      const ds = dto.aiqScore.dimensions[dim];
      lines.push(
        `| \`${dim}\` | ${fmtNum(ds.normalizedScore)} | ${fmtNum(ds.earnedPoints)} / ${fmtNum(ds.availablePoints)} | ${(ds.weight * 100).toFixed(0)}% | ${ds.caseCount} |`,
      );
    }
  }
  lines.push("");

  lines.push("## Performance Summary");
  const perf = dto.performance;
  lines.push(
    `- **Eligible Terminal Units**: ${perf.eligibleTerminalUnitCount} (Succeeded: ${perf.successfulUnitCount}, Failed: ${perf.failedUnitCount}, Success Rate: ${fmtPct(perf.successRate)})`,
  );
  lines.push("");
  lines.push("| Metric | Samples | Mean | P95 | Min | Max |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  lines.push(
    `| TTFT (ms) | ${perf.ttftMs.sampleCount} | ${fmtNum(perf.ttftMs.mean)} | ${fmtNum(perf.ttftMs.p95)} | ${fmtNum(perf.ttftMs.min)} | ${fmtNum(perf.ttftMs.max)} |`,
  );
  lines.push(
    `| Throughput (tok/s) | ${perf.throughputTokensPerSecond.sampleCount} | ${fmtNum(perf.throughputTokensPerSecond.mean)} | ${fmtNum(perf.throughputTokensPerSecond.p95)} | ${fmtNum(perf.throughputTokensPerSecond.min)} | ${fmtNum(perf.throughputTokensPerSecond.max)} |`,
  );
  lines.push(
    `| Total Latency (ms) | ${perf.totalLatencyMs.sampleCount} | ${fmtNum(perf.totalLatencyMs.mean)} | ${fmtNum(perf.totalLatencyMs.p95)} | ${fmtNum(perf.totalLatencyMs.min)} | ${fmtNum(perf.totalLatencyMs.max)} |`,
  );
  lines.push("");

  lines.push("## Case Attempts");
  if (dto.attempts.length === 0) {
    lines.push("_No attempts recorded._");
  } else {
    lines.push("| Case ID | Round | Attempt | Status | Evaluation | Score |");
    lines.push("| --- | ---: | ---: | --- | --- | ---: |");
    for (const a of dto.attempts) {
      const evalMode = a.evaluation ? a.evaluation.mode : "none";
      const scoreText =
        a.evaluation && a.evaluation.mode !== "skipped"
          ? `${fmtNum(a.evaluation.pointsAwarded)} / ${fmtNum(a.evaluation.maxPoints)}`
          : a.evaluation?.mode === "skipped"
            ? `skipped (${a.evaluation.reason})`
            : "N/A";
      lines.push(
        `| \`${a.caseId}\` | ${a.logicalRound} | ${a.attempt} | \`${a.status}\` | \`${evalMode}\` | ${scoreText} |`,
      );
    }
  }

  if (dto.exportOptions.includeRawOutputs) {
    const withOutputs = dto.attempts.filter((a) => a.output !== undefined);
    if (withOutputs.length > 0) {
      lines.push("");
      lines.push("## Redacted Model Outputs");
      for (const a of withOutputs) {
        lines.push(`### \`${a.caseId}\` (Round ${a.logicalRound}, Attempt ${a.attempt})`);
        lines.push("```text");
        lines.push(a.output!.text);
        lines.push("```");
      }
    }
  }

  if (dto.exportOptions.includeJudgeRationale) {
    const withJudge = dto.attempts.filter(
      (a) => a.evaluation?.mode === "llm_judge",
    );
    if (withJudge.length > 0) {
      lines.push("");
      lines.push("## Judge Rationale & Evidence");
      for (const a of withJudge) {
        if (a.evaluation?.mode !== "llm_judge") continue;
        lines.push(`### \`${a.caseId}\` (Round ${a.logicalRound}, Attempt ${a.attempt})`);
        lines.push(`- **Judge Model**: ${a.evaluation.judge.displayName} (\`${a.evaluation.judge.model}\`)`);
        if (a.evaluation.rationale) {
          lines.push(`- **Rationale**: ${a.evaluation.rationale}`);
        }
        for (const c of a.evaluation.criteria) {
          lines.push(
            `  - \`${c.criterionId}\`: ${c.score} / ${c.maxScore}${c.evidence && c.evidence.length > 0 ? ` — ${c.evidence.join("; ")}` : ""}`,
          );
        }
      }
    }
  }

  if (dto.exportOptions.includeProgressLog && dto.progressLog) {
    lines.push("");
    lines.push("## Progress Log");
    for (const evt of dto.progressLog) {
      lines.push(`- #${evt.sequence} \`${evt.type}\` at ${evt.at}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
