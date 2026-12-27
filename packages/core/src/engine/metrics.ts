import { nearestRankPercentile } from "../statistics";
import type { BenchmarkCase } from "../types/benchmark";
import type { CaseId, IsoDateTime } from "../types/provider";
import type {
  CaseAttemptResult,
  MetricSummary,
  PerformanceAggregate,
  PerformanceSample,
  TokenCounts,
} from "../types/run";

export function summarizeMetric(values: readonly number[]): MetricSummary {
  if (values.length === 0) {
    return {
      sampleCount: 0,
      mean: null,
      p95: null,
      min: null,
      max: null,
    };
  }

  let sum = 0;
  let min = values[0]!;
  let max = values[0]!;
  for (const val of values) {
    sum += val;
    if (val < min) min = val;
    if (val > max) max = val;
  }

  return {
    sampleCount: values.length,
    mean: sum / values.length,
    p95: nearestRankPercentile(values, 0.95),
    min,
    max,
  };
}

export interface ComputePerformanceSampleInput {
  readonly logicalRound: number;
  readonly attempt: number;
  readonly requestStartedAt: IsoDateTime;
  readonly startMonotonicMs: number;
  readonly endMonotonicMs: number;
  readonly firstVisibleDeltaMs?: number;
  readonly lastVisibleDeltaMs?: number;
  readonly visibleDeltaCount: number;
  readonly tokenCounts: TokenCounts;
  readonly streamingSupported?: boolean;
}

/**
 * Computes PerformanceSample strictly following docs/ARCHITECTURE.md §2.1:
 * - TTFT: request start -> first non-empty visible text delta
 * - GenerationDuration: first visible delta -> last visible delta
 * - TotalLatency: request start -> protocol completion
 * - Throughput: outputTokens / generationSeconds (omitted if <= 1 visible delta,
 *   generationDuration <= 0, streamingSupported === false, or tokenCounts not eligible)
 */
export function computePerformanceSample(
  input: ComputePerformanceSampleInput,
): PerformanceSample {
  const totalLatencyMs = Math.max(0, input.endMonotonicMs - input.startMonotonicMs);
  const allowStreamingMetrics = input.streamingSupported !== false;

  const timeToFirstTokenMs =
    allowStreamingMetrics && input.firstVisibleDeltaMs !== undefined
      ? Math.max(0, input.firstVisibleDeltaMs - input.startMonotonicMs)
      : undefined;

  const generationDurationMs =
    allowStreamingMetrics &&
    input.firstVisibleDeltaMs !== undefined &&
    input.lastVisibleDeltaMs !== undefined
      ? Math.max(0, input.lastVisibleDeltaMs - input.firstVisibleDeltaMs)
      : undefined;

  let throughputTokensPerSecond: number | undefined;
  if (
    allowStreamingMetrics &&
    input.visibleDeltaCount >= 2 &&
    generationDurationMs !== undefined &&
    generationDurationMs > 0 &&
    input.tokenCounts.aggregateEligibility === "eligible_visible_output" &&
    input.tokenCounts.output !== undefined &&
    input.tokenCounts.output > 0
  ) {
    throughputTokensPerSecond =
      input.tokenCounts.output / (generationDurationMs / 1000);
  }

  return {
    logicalRound: input.logicalRound,
    attempt: input.attempt,
    requestStartedAt: input.requestStartedAt,
    ...(timeToFirstTokenMs !== undefined ? { timeToFirstTokenMs } : {}),
    ...(generationDurationMs !== undefined ? { generationDurationMs } : {}),
    totalLatencyMs,
    ...(throughputTokensPerSecond !== undefined
      ? { throughputTokensPerSecond }
      : {}),
    tokenCounts: input.tokenCounts,
  };
}

/**
 * Aggregates performance metrics strictly following docs/ARCHITECTURE.md §2.1:
 * - Only non-warmup performance cases are eligible
 * - Earlier retry attempts for the same (caseId, logicalRound) are deduplicated
 * - Warmup units and non-terminal (cancelled) units are counted in exclusion fields
 * - successRate is null when eligibleTerminalUnitCount is 0
 * - Metric summaries return null fields when no valid samples exist
 */
export function aggregatePerformance(
  attempts: readonly CaseAttemptResult[],
  caseMap: ReadonlyMap<CaseId, BenchmarkCase>,
): PerformanceAggregate {
  const unitGroups = new Map<string, CaseAttemptResult[]>();

  for (const attempt of attempts) {
    const key = `${attempt.caseId}::${attempt.logicalRound}`;
    const existing = unitGroups.get(key);
    if (existing) {
      existing.push(attempt);
    } else {
      unitGroups.set(key, [attempt]);
    }
  }

  let eligibleTerminalUnitCount = 0;
  let successfulUnitCount = 0;
  let failedUnitCount = 0;
  let excludedRetryAttemptCount = 0;
  let excludedWarmupUnitCount = 0;
  let excludedNonTerminalUnitCount = 0;

  const ttftSamples: number[] = [];
  const throughputSamples: number[] = [];
  const totalLatencySamples: number[] = [];

  for (const unitAttempts of unitGroups.values()) {
    const sorted = [...unitAttempts].sort((a, b) => a.attempt - b.attempt);
    const finalAttempt = sorted[sorted.length - 1]!;
    const caseDef = caseMap.get(finalAttempt.caseId);

    // Exclude AIQ cases or unknown cases from performance aggregation
    if (!caseDef || caseDef.kind !== "performance") {
      continue;
    }

    if (caseDef.warmup) {
      excludedWarmupUnitCount += 1;
      excludedRetryAttemptCount += sorted.length - 1;
      continue;
    }

    excludedRetryAttemptCount += sorted.length - 1;

    if (finalAttempt.status === "cancelled") {
      excludedNonTerminalUnitCount += 1;
      continue;
    }

    eligibleTerminalUnitCount += 1;

    if (finalAttempt.status === "failed") {
      failedUnitCount += 1;
      continue;
    }

    successfulUnitCount += 1;
    const perf = finalAttempt.performance;
    if (!perf) continue;

    totalLatencySamples.push(perf.totalLatencyMs);
    if (perf.timeToFirstTokenMs !== undefined) {
      ttftSamples.push(perf.timeToFirstTokenMs);
    }
    if (
      perf.throughputTokensPerSecond !== undefined &&
      perf.tokenCounts.aggregateEligibility === "eligible_visible_output"
    ) {
      throughputSamples.push(perf.throughputTokensPerSecond);
    }
  }

  const successRate =
    eligibleTerminalUnitCount > 0
      ? successfulUnitCount / eligibleTerminalUnitCount
      : null;

  return {
    eligibleTerminalUnitCount,
    successfulUnitCount,
    failedUnitCount,
    successRate,
    ttftMs: summarizeMetric(ttftSamples),
    throughputTokensPerSecond: summarizeMetric(throughputSamples),
    totalLatencyMs: summarizeMetric(totalLatencySamples),
    excludedRetryAttemptCount,
    excludedWarmupUnitCount,
    excludedNonTerminalUnitCount,
  };
}
