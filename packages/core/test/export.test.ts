import { describe, expect, it } from "vitest";
import {
  ALL_AIQ_DIMENSIONS,
  buildAnonymousLeaderboardSubmission,
  buildExportDto,
  computeAIQScore,
  DEFAULT_RETRY_POLICY,
  exportRunToJson,
  exportRunToMarkdown,
  sha256Hex,
  type AttemptId,
  type CaseAttemptResult,
  type CaseId,
  type DatasetId,
  type IsoDateTime,
  type ObjectiveAIQCase,
  type ProviderId,
  type RunId,
  type RunResult,
} from "../src/index";

const NOW = "2026-12-27T12:00:00.000Z" as IsoDateTime;
const ECHOED_SECRET = "sk-live-secret-abcdef123456";

function makeSampleRunResult(eligible = true): RunResult {
  const cases: ObjectiveAIQCase[] = ALL_AIQ_DIMENSIONS.map((dim) => ({
    id: `c-${dim}` as CaseId,
    version: 1,
    kind: "aiq",
    dimension: dim,
    title: `Case ${dim}`,
    prompt: [{ role: "user", content: "Solve" }],
    generation: { temperature: 0 },
    tags: [dim],
    timeoutMs: 10000,
    evaluation: {
      mode: "objective",
      verifier: { kind: "exact_text", expected: ["ok"], trim: true, caseSensitive: false },
      maxPoints: 10,
    },
  }));

  const attempts: CaseAttemptResult[] = cases.map((c, idx) => ({
    attemptId: `att-${idx}` as AttemptId,
    caseId: c.id,
    logicalRound: 1,
    attempt: 1,
    status: "succeeded",
    startedAt: NOW,
    completedAt: NOW,
    inputSha256: sha256Hex(c.id),
    output: {
      text: `Model raw answer mentioning ${ECHOED_SECRET}`,
      finishReason: "stop",
      truncatedForStorage: false,
      sha256: sha256Hex(`Model raw answer mentioning ${ECHOED_SECRET}`),
      redaction: { ruleVersion: "redaction-v1.0.0", applied: false, matchCount: 0 },
    },
    evaluation:
      idx === 0
        ? {
            mode: "llm_judge",
            pointsAwarded: 8,
            maxPoints: 10,
            rubricVersion: "rubric-v1",
            judge: {
              id: "local-judge-id-secret" as ProviderId,
              kind: "cloud",
              vendor: "openai",
              displayName: "Judge GPT",
              model: "gpt-4.1-mini",
              connectionMode: "direct",
              endpointOrigin: "https://internal-judge.example.com",
            },
            criteria: [
              {
                criterionId: "acc",
                score: 4,
                minScore: 0,
                maxScore: 5,
                evidence: [`Evidence containing ${ECHOED_SECRET}`],
              },
            ],
            rationale: `Judge rationale mentioning ${ECHOED_SECRET}`,
            rawJudgeOutputSha256: sha256Hex("{}"),
          }
        : {
            mode: "objective",
            passed: true,
            pointsAwarded: 10,
            maxPoints: 10,
            explanation: "Matched expected text.",
          },
  }));

  const aiqScore = computeAIQScore({
    cases,
    attempts: eligible ? attempts : attempts.slice(0, 3),
    logicalRounds: 1,
    scoredAt: NOW,
  });

  return {
    schemaVersion: "1.0",
    runId: "run-export-1" as RunId,
    plan: {
      runId: "run-export-1" as RunId,
      provider: {
        id: "local-provider-id-999" as ProviderId,
        kind: "cloud",
        vendor: "openai",
        displayName: "OpenAI GPT-4.1",
        model: "gpt-4.1",
        connectionMode: "direct",
        endpointOrigin: "https://private-proxy.internal.example",
      },
      datasetId: "aiqmeter-default-v1" as DatasetId,
      datasetVersion: "1.0.0",
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "ios",
      comparisonConfig: {
        generationParametersSha256: sha256Hex("gen"),
        warmupPolicy: "exclude_marked_warmup",
      },
      retryPolicy: DEFAULT_RETRY_POLICY,
      caseIds: cases.map((c) => c.id),
      judgeConsentGranted: true,
      createdAt: NOW,
    },
    status: "completed",
    startedAt: NOW,
    completedAt: NOW,
    attempts,
    performance: {
      eligibleTerminalUnitCount: 2,
      successfulUnitCount: 2,
      failedUnitCount: 0,
      successRate: 1,
      ttftMs: { sampleCount: 2, mean: 180, p95: 200, min: 160, max: 200 },
      throughputTokensPerSecond: { sampleCount: 2, mean: 55, p95: 60, min: 50, max: 60 },
      totalLatencyMs: { sampleCount: 2, mean: 1200, p95: 1300, min: 1100, max: 1300 },
      excludedRetryAttemptCount: 0,
      excludedWarmupUnitCount: 1,
      excludedNonTerminalUnitCount: 0,
    },
    aiqScore,
    progressLog: [
      {
        type: "run_started",
        runId: "run-export-1" as RunId,
        sequence: 1,
        at: NOW,
        totalLogicalUnits: 5,
      },
    ],
  };
}

describe("export: safe JSON & Markdown export", () => {
  it("excludes raw outputs, judge rationale, progress log, local IDs, and endpointOrigin by default", () => {
    const run = makeSampleRunResult(true);
    const dto = buildExportDto(run);
    const jsonText = exportRunToJson(run);

    expect(dto.exportOptions).toEqual({
      includeRawOutputs: false,
      includeJudgeRationale: false,
      includeProgressLog: false,
    });
    expect(dto.progressLog).toBeUndefined();
    expect(dto.attempts.every((a) => a.output === undefined)).toBe(true);

    const judgeEval = dto.attempts[0]!.evaluation;
    expect(judgeEval?.mode).toBe("llm_judge");
    if (judgeEval?.mode === "llm_judge") {
      expect(judgeEval.rationale).toBeUndefined();
      expect(judgeEval.criteria[0]!.evidence).toBeUndefined();
      expect("id" in judgeEval.judge).toBe(false);
      expect("endpointOrigin" in judgeEval.judge).toBe(false);
    }

    // Zero leakage of local IDs, endpoints, raw text, or secrets
    expect(jsonText).not.toContain("local-provider-id-999");
    expect(jsonText).not.toContain("local-judge-id-secret");
    expect(jsonText).not.toContain("private-proxy.internal.example");
    expect(jsonText).not.toContain("internal-judge.example.com");
    expect(jsonText).not.toContain("Model raw answer");
    expect(jsonText).not.toContain("Judge rationale");
    expect(jsonText).not.toContain(ECHOED_SECRET);
  });

  it("performs secondary redaction when raw outputs and judge rationale are explicitly enabled", () => {
    const run = makeSampleRunResult(true);
    const jsonText = exportRunToJson(run, {
      includeRawOutputs: true,
      includeJudgeRationale: true,
      includeProgressLog: true,
    });

    expect(jsonText).toContain("Model raw answer mentioning [REDACTED]");
    expect(jsonText).toContain("Judge rationale mentioning [REDACTED]");
    expect(jsonText).toContain("Evidence containing [REDACTED]");
    expect(jsonText).not.toContain(ECHOED_SECRET);
  });

  it("renders complete Markdown report with safe defaults and optional sections", () => {
    const run = makeSampleRunResult(true);
    const mdDefault = exportRunToMarkdown(run);

    expect(mdDefault).toContain("# AIQMeter Benchmark Report");
    expect(mdDefault).toContain("OpenAI GPT-4.1");
    expect(mdDefault).toContain("`aiq-v1.0.0`");
    expect(mdDefault).toContain("## AIQ Score");
    expect(mdDefault).toContain("## Performance Summary");
    expect(mdDefault).toContain("## Case Attempts");
    expect(mdDefault).not.toContain("Model raw answer");
    expect(mdDefault).not.toContain("local-provider-id-999");
    expect(mdDefault).not.toContain(ECHOED_SECRET);

    const mdFull = exportRunToMarkdown(run, {
      includeRawOutputs: true,
      includeJudgeRationale: true,
      includeProgressLog: true,
    });
    expect(mdFull).toContain("## Redacted Model Outputs");
    expect(mdFull).toContain("## Judge Rationale & Evidence");
    expect(mdFull).toContain("## Progress Log");
    expect(mdFull).not.toContain(ECHOED_SECRET);
  });
});

describe("export: anonymous leaderboard projection", () => {
  it("builds strictly whitelisted AnonymousLeaderboardSubmission with zero PII leakage", () => {
    const run = makeSampleRunResult(true);
    const res = buildAnonymousLeaderboardSubmission(run, {
      submissionId: "sub-001",
      appVersion: "1.0.0",
      consent: {
        granted: true,
        policyVersion: "privacy-v1.0",
        grantedAt: NOW,
      },
      nonce: "nonce-xyz-123",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      const serialized = JSON.stringify(res.submission);
      expect(res.submission.schemaVersion).toBe("1.0");
      expect(res.submission.provider).toEqual({
        kind: "cloud",
        vendor: "openai",
        model: "gpt-4.1",
      });
      expect(res.submission.aiqScore.eligible).toBe(true);
      expect(res.submission.runFingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(serialized).not.toContain("local-provider-id-999");
      expect(serialized).not.toContain("private-proxy.internal.example");
      expect(serialized).not.toContain("Model raw answer");
      expect(serialized).not.toContain("Judge rationale");
      expect(serialized).not.toContain(ECHOED_SECRET);
      expect("attempts" in res.submission).toBe(false);
    }
  });

  it("rejects unconsented or ineligible runs", () => {
    const eligibleRun = makeSampleRunResult(true);
    const noConsent = buildAnonymousLeaderboardSubmission(eligibleRun, {
      submissionId: "sub-002",
      appVersion: "1.0.0",
      consent: {
        granted: false,
        policyVersion: "privacy-v1.0",
        grantedAt: NOW,
      },
      nonce: "nonce-1",
    });
    expect(noConsent.ok).toBe(false);
    if (!noConsent.ok) {
      expect(noConsent.code).toBe("consent_invalid");
    }

    const ineligibleRun = makeSampleRunResult(false);
    const ineligibleRes = buildAnonymousLeaderboardSubmission(ineligibleRun, {
      submissionId: "sub-003",
      appVersion: "1.0.0",
      consent: {
        granted: true,
        policyVersion: "privacy-v1.0",
        grantedAt: NOW,
      },
      nonce: "nonce-2",
    });
    expect(ineligibleRes.ok).toBe(false);
    if (!ineligibleRes.ok) {
      expect(ineligibleRes.code).toBe("ineligible_run");
    }

    const invalidParams = buildAnonymousLeaderboardSubmission(eligibleRun, {
      submissionId: "   ",
      appVersion: "1.0.0",
      consent: {
        granted: true,
        policyVersion: "privacy-v1.0",
        grantedAt: NOW,
      },
      nonce: "nonce-3",
    });
    expect(invalidParams.ok).toBe(false);
    if (!invalidParams.ok) {
      expect(invalidParams.code).toBe("invalid_params");
    }

    // Markdown for ineligible run without attempts
    const minimalRun: RunResult = {
      ...ineligibleRun,
      attempts: [],
      terminalError: {
        code: "provider_unavailable",
        phase: "request",
        message: `Upstream failed with ${ECHOED_SECRET}`,
        retryable: true,
      },
    };
    const mdMinimal = exportRunToMarkdown(minimalRun, { includeProgressLog: true });
    expect(mdMinimal).toContain("Missing Dimensions");
    expect(mdMinimal).toContain("_No attempts recorded._");
    const jsonMinimal = exportRunToJson(minimalRun);
    expect(jsonMinimal).not.toContain(ECHOED_SECRET);
  });
});
