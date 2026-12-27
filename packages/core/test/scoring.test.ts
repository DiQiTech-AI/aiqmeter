import { describe, expect, it } from "vitest";
import {
  ALL_AIQ_DIMENSIONS,
  computeAIQScore,
  roundHalfUp,
  sha256Hex,
  type AIQDimension,
  type AttemptId,
  type CaseAttemptResult,
  type CaseId,
  type IsoDateTime,
  type ObjectiveAIQCase,
} from "../src/index";

const SCORED_AT = "2026-12-27T12:00:00.000Z" as IsoDateTime;

function makeCase(
  id: string,
  dimension: AIQDimension,
  maxPoints = 100,
): ObjectiveAIQCase {
  return {
    id: id as CaseId,
    version: 1,
    kind: "aiq",
    dimension,
    title: `Case ${id}`,
    prompt: [{ role: "user", content: "Solve." }],
    generation: { temperature: 0 },
    tags: [dimension],
    timeoutMs: 10000,
    evaluation: {
      mode: "objective",
      verifier: { kind: "exact_text", expected: ["ok"], trim: true, caseSensitive: false },
      maxPoints,
    },
  };
}

function makeScoredAttempt(
  caseId: string,
  logicalRound: number,
  pointsAwarded: number,
  maxPoints = 100,
  attempt = 1,
): CaseAttemptResult {
  return {
    attemptId: `${caseId}-r${logicalRound}-a${attempt}` as AttemptId,
    caseId: caseId as CaseId,
    logicalRound,
    attempt,
    status: "succeeded",
    startedAt: SCORED_AT,
    completedAt: SCORED_AT,
    inputSha256: sha256Hex(caseId),
    evaluation: {
      mode: "objective",
      passed: pointsAwarded >= maxPoints,
      pointsAwarded,
      maxPoints,
      explanation: "scored",
    },
  };
}

describe("scoring: AIQ v1.0.0", () => {
  it("matches architecture doc example [80, 90, 70, 100, 60] -> 80.00", () => {
    const scores: Record<AIQDimension, number> = {
      logic_reasoning: 80,
      mathematics: 90,
      coding: 70,
      instruction_following: 100,
      factuality: 60,
    };

    const cases = ALL_AIQ_DIMENSIONS.map((dim) => makeCase(`case-${dim}`, dim, 100));
    const attempts = ALL_AIQ_DIMENSIONS.map((dim) =>
      makeScoredAttempt(`case-${dim}`, 1, scores[dim], 100),
    );

    const result = computeAIQScore({
      cases,
      attempts,
      logicalRounds: 1,
      scoredAt: SCORED_AT,
    });

    expect(result.algorithmVersion).toBe("aiq-v1.0.0");
    expect(result.eligible).toBe(true);
    expect(result.missingDimensions).toEqual([]);
    expect(result.totalAIQ).toBe(80.0);
    expect(result.dimensions.logic_reasoning.normalizedScore).toBe(80);
    expect(result.dimensions.mathematics.normalizedScore).toBe(90);
    expect(result.dimensions.coding.normalizedScore).toBe(70);
    expect(result.dimensions.instruction_following.normalizedScore).toBe(100);
    expect(result.dimensions.factuality.normalizedScore).toBe(60);
  });

  it("applies exact round-half-up to 2 decimal places", () => {
    expect(roundHalfUp(1.005, 2)).toBe(1.01);
    expect(roundHalfUp(80.125, 2)).toBe(80.13);
    expect(roundHalfUp(80.124, 2)).toBe(80.12);
    expect(roundHalfUp(99.995, 2)).toBe(100);

    // Construct a weighted average that lands exactly on a .xx5 boundary:
    // 1/3 * 100 = 33.3333..., let's use exact fractions:
    // weights [0.2, 0.2, 0.2, 0.2, 0.2] with scores [80.625, 80, 80, 80, 80] => 80.125 -> 80.13
    const cases = ALL_AIQ_DIMENSIONS.map((dim) => makeCase(`c-${dim}`, dim, 1000));
    const attempts = [
      makeScoredAttempt("c-logic_reasoning", 1, 806.25, 1000),
      makeScoredAttempt("c-mathematics", 1, 800, 1000),
      makeScoredAttempt("c-coding", 1, 800, 1000),
      makeScoredAttempt("c-instruction_following", 1, 800, 1000),
      makeScoredAttempt("c-factuality", 1, 800, 1000),
    ];

    const score = computeAIQScore({
      cases,
      attempts,
      logicalRounds: 1,
      scoredAt: SCORED_AT,
    });
    expect(score.eligible).toBe(true);
    expect(score.totalAIQ).toBe(80.13);
  });

  it("averages multiple logical rounds per case and uses latest retry attempt", () => {
    const cases = ALL_AIQ_DIMENSIONS.map((dim) => makeCase(`c-${dim}`, dim, 10));
    const attempts: CaseAttemptResult[] = [];

    for (const dim of ALL_AIQ_DIMENSIONS) {
      // Round 1: first attempt failed, retry attempt 2 succeeded with 10
      attempts.push({
        attemptId: `c-${dim}-r1-a1` as AttemptId,
        caseId: `c-${dim}` as CaseId,
        logicalRound: 1,
        attempt: 1,
        status: "failed",
        startedAt: SCORED_AT,
        completedAt: SCORED_AT,
        inputSha256: sha256Hex(dim),
      });
      attempts.push(makeScoredAttempt(`c-${dim}`, 1, 10, 10, 2));
      // Round 2: succeeded with 5
      attempts.push(makeScoredAttempt(`c-${dim}`, 2, 5, 10, 1));
    }

    const result = computeAIQScore({
      cases,
      attempts,
      logicalRounds: 2,
      scoredAt: SCORED_AT,
    });
    expect(result.eligible).toBe(true);
    expect(result.totalAIQ).toBe(75);
    expect(result.dimensions.coding.earnedPoints).toBe(7.5);
  });

  it("returns eligible: false and totalAIQ: null when a round, case, or dimension is missing", () => {
    const cases = ALL_AIQ_DIMENSIONS.map((dim) => makeCase(`c-${dim}`, dim, 10));

    // Case 1: Missing round 2 on coding
    const attemptsMissingRound: CaseAttemptResult[] = [];
    for (const dim of ALL_AIQ_DIMENSIONS) {
      attemptsMissingRound.push(makeScoredAttempt(`c-${dim}`, 1, 10, 10));
      if (dim !== "coding") {
        attemptsMissingRound.push(makeScoredAttempt(`c-${dim}`, 2, 10, 10));
      }
    }
    const missingRoundRes = computeAIQScore({
      cases,
      attempts: attemptsMissingRound,
      logicalRounds: 2,
      scoredAt: SCORED_AT,
    });
    expect(missingRoundRes.eligible).toBe(false);
    expect(missingRoundRes.totalAIQ).toBeNull();
    expect(missingRoundRes.missingDimensions).toEqual(["coding"]);
    expect(missingRoundRes.dimensions.coding.normalizedScore).toBeNull();

    // Case 2: Entire dimension has no cases
    const fourDimCases = cases.filter((c) => c.dimension !== "factuality");
    const fourDimAttempts = fourDimCases.map((c) =>
      makeScoredAttempt(c.id, 1, 10, 10),
    );
    const missingDimRes = computeAIQScore({
      cases: fourDimCases,
      attempts: fourDimAttempts,
      logicalRounds: 1,
      scoredAt: SCORED_AT,
    });
    expect(missingDimRes.eligible).toBe(false);
    expect(missingDimRes.totalAIQ).toBeNull();
    expect(missingDimRes.missingDimensions).toEqual(["factuality"]);
  });

  it("supports valid custom weights and rejects weights not summing to 1.0", () => {
    const cases = ALL_AIQ_DIMENSIONS.map((dim) => makeCase(`c-${dim}`, dim, 100));
    const attempts = [
      makeScoredAttempt("c-logic_reasoning", 1, 100, 100),
      makeScoredAttempt("c-mathematics", 1, 50, 100),
      makeScoredAttempt("c-coding", 1, 50, 100),
      makeScoredAttempt("c-instruction_following", 1, 50, 100),
      makeScoredAttempt("c-factuality", 1, 50, 100),
    ];

    const custom = computeAIQScore({
      cases,
      attempts,
      logicalRounds: 1,
      scoredAt: SCORED_AT,
      weights: {
        logic_reasoning: 0.4,
        mathematics: 0.15,
        coding: 0.15,
        instruction_following: 0.15,
        factuality: 0.15,
      },
    });
    expect(custom.eligible).toBe(true);
    // 100*0.4 + 50*0.6 = 70.00
    expect(custom.totalAIQ).toBe(70);

    expect(() =>
      computeAIQScore({
        cases,
        attempts,
        logicalRounds: 1,
        scoredAt: SCORED_AT,
        weights: {
          logic_reasoning: 0.5,
          mathematics: 0.5,
          coding: 0.5,
          instruction_following: 0,
          factuality: 0,
        },
      }),
    ).toThrow(/sum to 1\.0/);
  });
});
