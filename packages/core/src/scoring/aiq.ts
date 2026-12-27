import { ALL_AIQ_DIMENSIONS } from "../datasets/selector";
import type {
  AIQBenchmarkCase,
  AIQDimension,
  BenchmarkCase,
} from "../types/benchmark";
import type { IsoDateTime } from "../types/provider";
import type { CaseAttemptResult, EvaluationEvidence } from "../types/run";
import type { AIQFormula, AIQScore, DimensionScore } from "../types/score";

export const AIQ_ALGORITHM_VERSION = "aiq-v1.0.0" as const;

export const DEFAULT_AIQ_WEIGHTS: Readonly<Record<AIQDimension, number>> = {
  logic_reasoning: 0.2,
  mathematics: 0.2,
  coding: 0.2,
  instruction_following: 0.2,
  factuality: 0.2,
};

const WEIGHT_SUM_EPSILON = 1e-9;

export interface ComputeAIQScoreInput {
  readonly cases: readonly BenchmarkCase[];
  readonly attempts: readonly CaseAttemptResult[];
  readonly logicalRounds: number;
  readonly scoredAt: IsoDateTime;
  readonly weights?: Readonly<Record<AIQDimension, number>>;
}

/**
 * Deterministic round-half-up to `decimals` decimal places.
 * Uses high-precision decimal scaling to avoid IEEE-754 half-way artifacts (e.g. 1.005 -> 1.01).
 */
export function roundHalfUp(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) {
    throw new Error(`Cannot round non-finite number: ${value}`);
  }
  const safeDecimals = Math.max(0, Math.min(10, Math.floor(decimals)));
  const factor = Math.pow(10, safeDecimals);
  const sign = value < 0 ? -1 : 1;
  const absScaled = Number((Math.abs(value) * factor).toPrecision(15));
  return (sign * Math.floor(absScaled + 0.5)) / factor;
}

/**
 * Validates that custom AIQ dimension weights are finite, non-negative, and sum to 1.0.
 */
export function validateAIQWeights(
  weights: Readonly<Record<AIQDimension, number>>,
): void {
  let sum = 0;
  for (const dim of ALL_AIQ_DIMENSIONS) {
    const w = weights[dim];
    if (typeof w !== "number" || !Number.isFinite(w) || w < 0) {
      throw new Error(
        `Invalid weight for dimension "${dim}": must be a finite number >= 0.`,
      );
    }
    sum += w;
  }
  if (Math.abs(sum - 1.0) > WEIGHT_SUM_EPSILON) {
    throw new Error(
      `AIQ dimension weights must sum to 1.0 (received ${sum}).`,
    );
  }
}

function getCaseMaxPoints(caseDef: AIQBenchmarkCase): number {
  return caseDef.evaluation.mode === "objective"
    ? caseDef.evaluation.maxPoints
    : caseDef.evaluation.rubric.maxPoints;
}

function extractValidAwardedPoints(
  evaluation: EvaluationEvidence | undefined,
): number | null {
  if (!evaluation || evaluation.mode === "skipped") {
    return null;
  }
  if (
    !Number.isFinite(evaluation.pointsAwarded) ||
    !Number.isFinite(evaluation.maxPoints) ||
    evaluation.maxPoints <= 0
  ) {
    return null;
  }
  return evaluation.pointsAwarded;
}

/**
 * Computes the transparent, explainable AIQ v1.0.0 score strictly following docs/ARCHITECTURE.md §2.1:
 * - Default weights: 20% for each of the 5 AIQ dimensions (custom weights allowed if summing to 1.0).
 * - Every AIQ case must have a valid evaluation for ALL planned logicalRounds (1..logicalRounds);
 *   the case score is the arithmetic mean across rounds.
 * - Missing any planned round, any case, or any dimension makes that dimension and totalAIQ ineligible
 *   (`eligible: false`, `totalAIQ: null`, dimension listed in `missingDimensions`).
 * - Never substitutes 0 for missing units and never re-normalizes over remaining dimensions.
 * - Per-dimension score: `100 * earnedPoints / availablePoints`.
 * - Total AIQ: weighted sum of normalized dimension scores, rounded half-up to 2 decimal places.
 */
export function computeAIQScore(input: ComputeAIQScoreInput): AIQScore {
  const weights = input.weights ?? DEFAULT_AIQ_WEIGHTS;
  validateAIQWeights(weights);

  if (
    !Number.isInteger(input.logicalRounds) ||
    input.logicalRounds < 1
  ) {
    throw new Error(
      `logicalRounds must be a positive integer (received ${input.logicalRounds}).`,
    );
  }

  const formula: AIQFormula = {
    algorithmVersion: AIQ_ALGORITHM_VERSION,
    range: [0, 100],
    weights: {
      logic_reasoning: weights.logic_reasoning,
      mathematics: weights.mathematics,
      coding: weights.coding,
      instruction_following: weights.instruction_following,
      factuality: weights.factuality,
    },
    normalization: "100 * earnedPoints / availablePoints",
    aggregation: "sum(normalizedDimensionScore * dimensionWeight)",
    rounding: "round_half_up_2_decimals",
    missingDimensionPolicy: "ineligible_no_total",
  };

  // Index terminal (highest attempt number) attempt per (caseId, logicalRound)
  const latestAttemptByUnit = new Map<string, CaseAttemptResult>();
  for (const attempt of input.attempts) {
    const key = `${attempt.caseId}::${attempt.logicalRound}`;
    const existing = latestAttemptByUnit.get(key);
    if (!existing || attempt.attempt >= existing.attempt) {
      latestAttemptByUnit.set(key, attempt);
    }
  }

  // Group AIQ cases by dimension
  const casesByDimension: Record<AIQDimension, AIQBenchmarkCase[]> = {
    logic_reasoning: [],
    mathematics: [],
    coding: [],
    instruction_following: [],
    factuality: [],
  };

  for (const c of input.cases) {
    if (c.kind === "aiq") {
      casesByDimension[c.dimension].push(c);
    }
  }

  const missingDimensions: AIQDimension[] = [];
  const dimensionsMutable = {} as Record<AIQDimension, DimensionScore>;

  for (const dim of ALL_AIQ_DIMENSIONS) {
    const dimCases = casesByDimension[dim];
    const weight = weights[dim];
    let availablePoints = 0;
    let earnedPoints = 0;
    let dimensionComplete = dimCases.length > 0;

    for (const caseDef of dimCases) {
      const caseMax = getCaseMaxPoints(caseDef);
      if (!Number.isFinite(caseMax) || caseMax <= 0) {
        dimensionComplete = false;
        continue;
      }
      availablePoints += caseMax;

      let roundSum = 0;
      let allRoundsScored = true;

      for (let round = 1; round <= input.logicalRounds; round += 1) {
        const unitAttempt = latestAttemptByUnit.get(`${caseDef.id}::${round}`);
        if (!unitAttempt || unitAttempt.status !== "succeeded") {
          allRoundsScored = false;
          break;
        }
        const awarded = extractValidAwardedPoints(unitAttempt.evaluation);
        if (awarded === null) {
          allRoundsScored = false;
          break;
        }
        roundSum += awarded;
      }

      if (allRoundsScored) {
        earnedPoints += roundSum / input.logicalRounds;
      } else {
        dimensionComplete = false;
      }
    }

    if (!dimensionComplete || availablePoints <= 0) {
      missingDimensions.push(dim);
      dimensionsMutable[dim] = {
        dimension: dim,
        earnedPoints,
        availablePoints,
        normalizedScore: null,
        weight,
        weightedContribution: null,
        caseCount: dimCases.length,
      };
    } else {
      const normalizedScore = (100 * earnedPoints) / availablePoints;
      const weightedContribution = normalizedScore * weight;
      dimensionsMutable[dim] = {
        dimension: dim,
        earnedPoints,
        availablePoints,
        normalizedScore,
        weight,
        weightedContribution,
        caseCount: dimCases.length,
      };
    }
  }

  const eligible = missingDimensions.length === 0;
  let totalAIQ: number | null = null;
  if (eligible) {
    let rawTotal = 0;
    for (const dim of ALL_AIQ_DIMENSIONS) {
      rawTotal += dimensionsMutable[dim].weightedContribution ?? 0;
    }
    totalAIQ = roundHalfUp(rawTotal, 2);
  }

  return {
    algorithmVersion: AIQ_ALGORITHM_VERSION,
    formula,
    dimensions: dimensionsMutable,
    totalAIQ,
    eligible,
    missingDimensions,
    scoredAt: input.scoredAt,
  };
}
