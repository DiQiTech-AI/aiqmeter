import { canonicalizeJson } from "../datasets/validator";
import { sha256Hex } from "../providers/sha256";
import type { IsoDateTime } from "../types/provider";
import type { RunResult } from "../types/run";
import type { AnonymousLeaderboardSubmission } from "../types/score";

export interface BuildLeaderboardSubmissionParams {
  readonly submissionId: string;
  readonly appVersion: string;
  readonly consent: {
    readonly granted: boolean;
    readonly policyVersion: string;
    readonly grantedAt: IsoDateTime;
  };
  readonly nonce: string;
}

export type BuildLeaderboardSubmissionResult =
  | {
      readonly ok: true;
      readonly submission: AnonymousLeaderboardSubmission;
    }
  | {
      readonly ok: false;
      readonly code: "consent_invalid" | "ineligible_run" | "invalid_params";
      readonly message: string;
    };

/**
 * Projects a completed, eligible RunResult into a strictly whitelisted
 * AnonymousLeaderboardSubmission DTO.
 * - Rejects unconsented submissions.
 * - Rejects runs without an eligible AIQScore.
 * - Never includes ProviderId, SecretRef, endpointOrigin, prompts, raw outputs,
 *   per-case results, Judge rationale, or device/IP identifiers.
 */
export function buildAnonymousLeaderboardSubmission(
  runResult: RunResult,
  params: BuildLeaderboardSubmissionParams,
): BuildLeaderboardSubmissionResult {
  if (
    params.consent.granted !== true ||
    params.consent.policyVersion.trim().length === 0 ||
    params.consent.grantedAt.trim().length === 0
  ) {
    return {
      ok: false,
      code: "consent_invalid",
      message:
        "Explicit user consent with valid policyVersion and grantedAt is required for anonymous leaderboard submission.",
    };
  }

  if (
    params.submissionId.trim().length === 0 ||
    params.appVersion.trim().length === 0 ||
    params.nonce.trim().length === 0
  ) {
    return {
      ok: false,
      code: "invalid_params",
      message: "submissionId, appVersion, and nonce must be non-empty strings.",
    };
  }

  const aiqScore = runResult.aiqScore;
  if (!aiqScore || !aiqScore.eligible || aiqScore.totalAIQ === null) {
    return {
      ok: false,
      code: "ineligible_run",
      message:
        "Run result is not eligible for leaderboard submission (missing or ineligible AIQ score).",
    };
  }

  const snapshot = runResult.plan.provider;
  const anonymousProvider: AnonymousLeaderboardSubmission["provider"] = {
    kind: snapshot.kind,
    model: snapshot.model,
    ...(snapshot.vendor !== undefined ? { vendor: snapshot.vendor } : {}),
    ...(snapshot.localRuntime !== undefined
      ? { localRuntime: snapshot.localRuntime }
      : {}),
  };

  // Compute deterministic fingerprint strictly from non-PII whitelisted fields
  const runFingerprint = sha256Hex(
    canonicalizeJson({
      schemaVersion: "1.0",
      provider: anonymousProvider,
      datasetId: runResult.plan.datasetId,
      datasetVersion: runResult.plan.datasetVersion,
      platform: runResult.plan.platform,
      aiqAlgorithm: aiqScore.algorithmVersion,
      totalAIQ: aiqScore.totalAIQ,
      performance: runResult.performance,
      nonce: params.nonce,
    }),
  );

  const submission: AnonymousLeaderboardSubmission = {
    schemaVersion: "1.0",
    submissionId: params.submissionId,
    runFingerprint,
    provider: anonymousProvider,
    datasetId: runResult.plan.datasetId,
    datasetVersion: runResult.plan.datasetVersion,
    performance: runResult.performance,
    aiqScore,
    client: {
      appVersion: params.appVersion,
      platform: runResult.plan.platform,
    },
    consent: {
      policyVersion: params.consent.policyVersion,
      grantedAt: params.consent.grantedAt,
    },
    nonce: params.nonce,
  };

  return { ok: true, submission };
}
