import type {
  AIQDimension,
  BenchmarkCase,
  DatasetSchema,
} from "../types/benchmark";
import type { CaseId, DatasetId, Sha256 } from "../types/provider";
import { computeDatasetIntegrityDigest } from "./validator";

export const ALL_AIQ_DIMENSIONS: readonly AIQDimension[] = [
  "logic_reasoning",
  "mathematics",
  "coding",
  "instruction_following",
  "factuality",
];

export interface DatasetFilterOptions {
  readonly kind?: BenchmarkCase["kind"];
  readonly dimensions?: readonly AIQDimension[];
  readonly tags?: readonly string[];
  readonly excludeWarmup?: boolean;
  readonly caseIds?: readonly CaseId[];
  readonly evaluationMode?: "objective" | "llm_judge";
}

export interface DatasetIntegritySummary {
  readonly datasetId: DatasetId;
  readonly version: string;
  readonly totalCases: number;
  readonly performanceCaseCount: number;
  readonly warmupCaseCount: number;
  readonly aiqCaseCount: number;
  readonly objectiveCaseCount: number;
  readonly judgeCaseCount: number;
  readonly dimensionCounts: Readonly<Record<AIQDimension, number>>;
  readonly missingDimensions: readonly AIQDimension[];
  readonly coversAllDimensions: boolean;
  readonly computedDigest: Sha256;
  readonly declaredDigest?: Sha256;
  readonly integrityMatches: boolean | null;
}

/**
 * Filters benchmark cases from a dataset by kind, AIQ dimensions, tags, evaluation mode,
 * warmup status, or explicit case IDs. Preserves dataset order.
 */
export function selectDatasetCases(
  dataset: DatasetSchema,
  filter: DatasetFilterOptions = {},
): readonly BenchmarkCase[] {
  const dimensionSet = filter.dimensions
    ? new Set<AIQDimension>(filter.dimensions)
    : undefined;
  const tagSet = filter.tags ? new Set<string>(filter.tags) : undefined;
  const caseIdSet = filter.caseIds ? new Set<CaseId>(filter.caseIds) : undefined;

  return dataset.cases.filter((item) => {
    if (filter.kind !== undefined && item.kind !== filter.kind) {
      return false;
    }

    if (caseIdSet !== undefined && !caseIdSet.has(item.id)) {
      return false;
    }

    if (
      filter.excludeWarmup === true &&
      item.kind === "performance" &&
      item.warmup
    ) {
      return false;
    }

    if (dimensionSet !== undefined) {
      if (item.kind !== "aiq" || !dimensionSet.has(item.dimension)) {
        return false;
      }
    }

    if (filter.evaluationMode !== undefined) {
      if (
        item.kind !== "aiq" ||
        item.evaluation.mode !== filter.evaluationMode
      ) {
        return false;
      }
    }

    if (tagSet !== undefined && tagSet.size > 0) {
      const hasMatchingTag = item.tags.some((tag) => tagSet.has(tag));
      if (!hasMatchingTag) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Computes a structural and integrity summary of a dataset.
 */
export function summarizeDataset(
  dataset: DatasetSchema,
): DatasetIntegritySummary {
  const dimensionCounts: Record<AIQDimension, number> = {
    logic_reasoning: 0,
    mathematics: 0,
    coding: 0,
    instruction_following: 0,
    factuality: 0,
  };

  let performanceCaseCount = 0;
  let warmupCaseCount = 0;
  let aiqCaseCount = 0;
  let objectiveCaseCount = 0;
  let judgeCaseCount = 0;

  for (const item of dataset.cases) {
    if (item.kind === "performance") {
      performanceCaseCount += 1;
      if (item.warmup) {
        warmupCaseCount += 1;
      }
    } else {
      aiqCaseCount += 1;
      dimensionCounts[item.dimension] += 1;
      if (item.evaluation.mode === "objective") {
        objectiveCaseCount += 1;
      } else {
        judgeCaseCount += 1;
      }
    }
  }

  const missingDimensions = ALL_AIQ_DIMENSIONS.filter(
    (dim) => dimensionCounts[dim] === 0,
  );

  const computedDigest = computeDatasetIntegrityDigest(dataset);
  const declaredDigest = dataset.integrity?.digest;
  const integrityMatches =
    declaredDigest === undefined ? null : computedDigest === declaredDigest;

  return {
    datasetId: dataset.id,
    version: dataset.version,
    totalCases: dataset.cases.length,
    performanceCaseCount,
    warmupCaseCount,
    aiqCaseCount,
    objectiveCaseCount,
    judgeCaseCount,
    dimensionCounts,
    missingDimensions,
    coversAllDimensions: missingDimensions.length === 0,
    computedDigest,
    ...(declaredDigest !== undefined ? { declaredDigest } : {}),
    integrityMatches,
  };
}
