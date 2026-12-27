import type { CancellationToken } from "../ports/clock";
import { sha256Hex } from "../providers/sha256";
import type { BenchmarkCase, JudgedAIQCase } from "../types/benchmark";
import type { Provider, SecretMaterial } from "../types/provider";
import type {
  CaseAttemptResult,
  EvaluationEvidence,
  RunError,
} from "../types/run";
import { evaluateWithJudge, type JudgeDependencies } from "./judge";
import {
  verifyObjectiveResponse,
  type CodeTestRunnerPort,
} from "./objective";

export interface GradeAttemptInput {
  readonly caseDef: BenchmarkCase;
  readonly attempt: CaseAttemptResult;
  readonly judgeConsentGranted: boolean;
  readonly judgeProviders?: Readonly<Record<string, Provider>>;
  readonly judgeDeps?: JudgeDependencies;
  readonly codeTestRunner?: CodeTestRunnerPort;
  readonly signal?: CancellationToken;
  /**
   * "regrade_only" verifies persisted RawModelOutput.sha256 and re-runs objective
   * or judge grading without invoking the candidate model.
   */
  readonly mode?: "standard" | "regrade_only";
  readonly extraSecretsToRedact?: readonly (SecretMaterial | string)[];
  readonly judgeRoundingDecimals?: number;
}

export type GradeAttemptResult =
  | {
      readonly ok: true;
      readonly attempt: CaseAttemptResult;
      readonly evidence: EvaluationEvidence;
    }
  | {
      readonly ok: false;
      readonly attempt: CaseAttemptResult;
      readonly error: RunError;
    };

/**
 * Verifies that a persisted RawModelOutput is intact and non-truncated before regrading.
 */
export function verifyPersistedOutputIntegrity(
  attempt: CaseAttemptResult,
): { readonly ok: true } | { readonly ok: false; readonly error: RunError } {
  if (!attempt.output) {
    return {
      ok: false,
      error: {
        code: "invalid_provider_response",
        phase: "verification",
        message: `Attempt "${attempt.attemptId}" has no persisted output to regrade.`,
        retryable: false,
        causeCode: "missing_persisted_output",
      },
    };
  }

  if (attempt.output.truncatedForStorage) {
    return {
      ok: false,
      error: {
        code: "invalid_provider_response",
        phase: "verification",
        message: `Attempt "${attempt.attemptId}" output was truncated for storage and cannot be regraded.`,
        retryable: false,
        causeCode: "output_truncated",
      },
    };
  }

  const computedHash = sha256Hex(attempt.output.text);
  if (computedHash !== attempt.output.sha256) {
    return {
      ok: false,
      error: {
        code: "invalid_provider_response",
        phase: "verification",
        message: `Persisted output SHA-256 mismatch for attempt "${attempt.attemptId}": expected ${attempt.output.sha256}, computed ${computedHash}.`,
        retryable: false,
        causeCode: "output_hash_mismatch",
      },
    };
  }

  return { ok: true };
}

/**
 * Unified grading entry point for a single CaseAttemptResult.
 * Handles performance cases, failed upstream attempts, objective verifiers,
 * LLM-as-a-Judge, and `regrade_only` integrity verification.
 */
export async function gradeAttempt(
  input: GradeAttemptInput,
): Promise<GradeAttemptResult> {
  const { caseDef, attempt } = input;

  if (caseDef.kind === "performance") {
    const evidence: EvaluationEvidence = {
      mode: "skipped",
      reason: "not_aiq_case",
    };
    return {
      ok: true,
      attempt: { ...attempt, evaluation: evidence },
      evidence,
    };
  }

  if (attempt.status !== "succeeded" || !attempt.output) {
    const evidence: EvaluationEvidence = {
      mode: "skipped",
      reason: "upstream_failed",
    };
    return {
      ok: true,
      attempt: { ...attempt, evaluation: evidence },
      evidence,
    };
  }

  if (input.mode === "regrade_only") {
    const integrity = verifyPersistedOutputIntegrity(attempt);
    if (!integrity.ok) {
      return {
        ok: false,
        attempt: { ...attempt, error: integrity.error },
        error: integrity.error,
      };
    }
  }

  if (caseDef.evaluation.mode === "objective") {
    const evidence = await verifyObjectiveResponse(
      caseDef.evaluation.verifier,
      attempt.output.text,
      caseDef.evaluation.maxPoints,
      {
        ...(input.codeTestRunner !== undefined
          ? { codeTestRunner: input.codeTestRunner }
          : {}),
        caseId: caseDef.id,
      },
    );
    return {
      ok: true,
      attempt: { ...attempt, evaluation: evidence },
      evidence,
    };
  }

  // LLM-as-a-Judge track
  if (!input.judgeConsentGranted) {
    const evidence: EvaluationEvidence = {
      mode: "skipped",
      reason: "judge_consent_missing",
    };
    return {
      ok: true,
      attempt: { ...attempt, evaluation: evidence },
      evidence,
    };
  }

  const judgeProvider =
    input.judgeProviders?.[caseDef.evaluation.judgeProviderId];
  if (!judgeProvider) {
    const error: RunError = {
      code: "judge_failed",
      phase: "judge",
      message: `Judge provider "${caseDef.evaluation.judgeProviderId}" was not supplied.`,
      retryable: false,
      causeCode: "judge_provider_missing",
    };
    return {
      ok: false,
      attempt: { ...attempt, error },
      error,
    };
  }

  if (!input.judgeDeps) {
    const error: RunError = {
      code: "judge_failed",
      phase: "judge",
      message: "Judge runtime dependencies were not supplied.",
      retryable: false,
      causeCode: "judge_deps_missing",
    };
    return {
      ok: false,
      attempt: { ...attempt, error },
      error,
    };
  }

  const judgedCase: JudgedAIQCase = {
    ...caseDef,
    evaluation: caseDef.evaluation,
  };

  const outcome = await evaluateWithJudge({
    caseDef: judgedCase,
    candidateOutputText: attempt.output.text,
    judgeProvider,
    judgeConsentGranted: input.judgeConsentGranted,
    deps: input.judgeDeps,
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    ...(input.extraSecretsToRedact !== undefined
      ? { extraSecretsToRedact: input.extraSecretsToRedact }
      : {}),
    ...(input.judgeRoundingDecimals !== undefined
      ? { roundingDecimals: input.judgeRoundingDecimals }
      : {}),
  });

  if (!outcome.ok) {
    // Do NOT attach a fake 0 evaluation on judge failure.
    const { evaluation: _removed, ...attemptWithoutEval } = attempt;
    return {
      ok: false,
      attempt: { ...attemptWithoutEval, error: outcome.error },
      error: outcome.error,
    };
  }

  return {
    ok: true,
    attempt: { ...attempt, evaluation: outcome.evidence },
    evidence: outcome.evidence,
  };
}

export interface RegradeAttemptsInput {
  readonly cases: readonly BenchmarkCase[];
  readonly attempts: readonly CaseAttemptResult[];
  readonly judgeConsentGranted: boolean;
  readonly judgeProviders?: Readonly<Record<string, Provider>>;
  readonly judgeDeps?: JudgeDependencies;
  readonly codeTestRunner?: CodeTestRunnerPort;
  readonly signal?: CancellationToken;
  readonly extraSecretsToRedact?: readonly (SecretMaterial | string)[];
}

export interface RegradeAttemptsResult {
  readonly attempts: readonly CaseAttemptResult[];
  readonly errors: readonly RunError[];
}

/**
 * Regrades a collection of persisted attempts in `regrade_only` mode without
 * invoking any candidate model.
 */
export async function regradeAttempts(
  input: RegradeAttemptsInput,
): Promise<RegradeAttemptsResult> {
  const caseById = new Map<string, BenchmarkCase>();
  for (const c of input.cases) {
    caseById.set(c.id, c);
  }

  const updatedAttempts: CaseAttemptResult[] = [];
  const errors: RunError[] = [];

  for (const attempt of input.attempts) {
    const caseDef = caseById.get(attempt.caseId);
    if (!caseDef) {
      const error: RunError = {
        code: "dataset_invalid",
        phase: "verification",
        message: `Case "${attempt.caseId}" not found during regrade.`,
        retryable: false,
        causeCode: "case_not_found",
      };
      errors.push(error);
      updatedAttempts.push({ ...attempt, error });
      continue;
    }

    const res = await gradeAttempt({
      caseDef,
      attempt,
      judgeConsentGranted: input.judgeConsentGranted,
      ...(input.judgeProviders !== undefined
        ? { judgeProviders: input.judgeProviders }
        : {}),
      ...(input.judgeDeps !== undefined ? { judgeDeps: input.judgeDeps } : {}),
      ...(input.codeTestRunner !== undefined
        ? { codeTestRunner: input.codeTestRunner }
        : {}),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      mode: "regrade_only",
      ...(input.extraSecretsToRedact !== undefined
        ? { extraSecretsToRedact: input.extraSecretsToRedact }
        : {}),
    });

    updatedAttempts.push(res.attempt);
    if (!res.ok) {
      errors.push(res.error);
    }
  }

  return { attempts: updatedAttempts, errors };
}
