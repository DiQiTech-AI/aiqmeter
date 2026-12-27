import { describe, expect, it } from "vitest";
import {
  aggregatePerformance,
  computePerformanceSample,
  computeRetryDelayMs,
  DEFAULT_RETRY_POLICY,
  isRetryableError,
  mapHttpStatusToRunError,
  mapTransportExceptionToRunError,
  parseRetryAfterMs,
  REDACTION_RULE_VERSION,
  redactRunError,
  redactText,
  summarizeMetric,
  toExportProviderProjection,
  toProviderSnapshot,
  validateEndpointUrl,
  type AttemptId,
  type BenchmarkCase,
  type CaseAttemptResult,
  type CaseId,
  type CloudProvider,
  type IsoDateTime,
  type LocalRuntimeProvider,
  type ObjectiveAIQCase,
  type OpenAICompatibleProvider,
  type PerformanceBenchmarkCase,
  type ProviderId,
  type SecretRef,
  type Sha256,
} from "../src/index";

describe("metrics calculation and aggregation", () => {
  it("computes TTFT, generation duration, total latency, and throughput per spec", () => {
    const sample = computePerformanceSample({
      logicalRound: 1,
      attempt: 1,
      requestStartedAt: "2026-12-27T00:00:00.000Z" as IsoDateTime,
      startMonotonicMs: 1000,
      firstVisibleDeltaMs: 1200,
      lastVisibleDeltaMs: 2200,
      endMonotonicMs: 2250,
      visibleDeltaCount: 5,
      tokenCounts: {
        input: 10,
        output: 50,
        source: "provider_usage",
        scope: "visible_output",
        aggregateEligibility: "eligible_visible_output",
      },
    });

    expect(sample.timeToFirstTokenMs).toBe(200);
    expect(sample.generationDurationMs).toBe(1000);
    expect(sample.totalLatencyMs).toBe(1250);
    expect(sample.throughputTokensPerSecond).toBe(50);
  });

  it("omits throughput for single visible delta, zero generation duration, or non-eligible token counts", () => {
    const singleDelta = computePerformanceSample({
      logicalRound: 1,
      attempt: 1,
      requestStartedAt: "2026-12-27T00:00:00.000Z" as IsoDateTime,
      startMonotonicMs: 100,
      firstVisibleDeltaMs: 150,
      lastVisibleDeltaMs: 150,
      endMonotonicMs: 160,
      visibleDeltaCount: 1,
      tokenCounts: {
        output: 10,
        source: "provider_usage",
        scope: "visible_output",
        aggregateEligibility: "eligible_visible_output",
      },
    });
    expect(singleDelta.throughputTokensPerSecond).toBeUndefined();

    const reasoningIncluded = computePerformanceSample({
      logicalRound: 1,
      attempt: 1,
      requestStartedAt: "2026-12-27T00:00:00.000Z" as IsoDateTime,
      startMonotonicMs: 100,
      firstVisibleDeltaMs: 150,
      lastVisibleDeltaMs: 1150,
      endMonotonicMs: 1200,
      visibleDeltaCount: 10,
      tokenCounts: {
        output: 100,
        source: "provider_usage",
        scope: "includes_reasoning",
        aggregateEligibility: "excluded_includes_reasoning",
      },
    });
    expect(reasoningIncluded.throughputTokensPerSecond).toBeUndefined();
  });

  it("returns null summary fields when no samples exist", () => {
    expect(summarizeMetric([])).toEqual({
      sampleCount: 0,
      mean: null,
      p95: null,
      min: null,
      max: null,
    });
  });

  it("deduplicates retries, excludes warmups, AIQ cases, and cancelled units", () => {
    const warmupCase: PerformanceBenchmarkCase = {
      kind: "performance",
      id: "case-warmup" as CaseId,
      version: 1,
      title: "Warmup",
      prompt: [{ role: "user", content: "warmup" }],
      generation: {},
      tags: [],
      timeoutMs: 10_000,
      targetOutputTokens: 16,
      warmup: true,
    };
    const perfCase1: PerformanceBenchmarkCase = {
      ...warmupCase,
      id: "case-perf-1" as CaseId,
      title: "Perf 1",
      warmup: false,
    };
    const perfCase2: PerformanceBenchmarkCase = {
      ...warmupCase,
      id: "case-perf-2" as CaseId,
      title: "Perf 2",
      warmup: false,
    };
    const aiqCase: ObjectiveAIQCase = {
      kind: "aiq",
      id: "case-aiq-1" as CaseId,
      version: 1,
      title: "Math",
      dimension: "mathematics",
      prompt: [{ role: "user", content: "2+2?" }],
      generation: {},
      tags: [],
      timeoutMs: 10_000,
      evaluation: {
        mode: "objective",
        verifier: {
          kind: "exact_text",
          expected: ["4"],
          trim: true,
          caseSensitive: false,
        },
        maxPoints: 10,
      },
    };

    const caseMap = new Map<CaseId, BenchmarkCase>([
      [warmupCase.id, warmupCase],
      [perfCase1.id, perfCase1],
      [perfCase2.id, perfCase2],
      [aiqCase.id, aiqCase],
    ]);

    const sha = "a".repeat(64) as Sha256;
    const now = "2026-12-27T00:00:00.000Z" as IsoDateTime;

    const attempts: CaseAttemptResult[] = [
      // Warmup unit -> excludedWarmupUnitCount = 1
      {
        attemptId: "a-w1" as AttemptId,
        caseId: warmupCase.id,
        logicalRound: 1,
        attempt: 1,
        status: "succeeded",
        startedAt: now,
        completedAt: now,
        inputSha256: sha,
        performance: {
          logicalRound: 1,
          attempt: 1,
          requestStartedAt: now,
          timeToFirstTokenMs: 999,
          totalLatencyMs: 9999,
          throughputTokensPerSecond: 1,
          tokenCounts: {
            output: 10,
            source: "provider_usage",
            scope: "visible_output",
            aggregateEligibility: "eligible_visible_output",
          },
        },
      },
      // Perf 1 round 1: failed attempt 1 then succeeded attempt 2 -> excludedRetryAttemptCount = 1
      {
        attemptId: "a-p1-1" as AttemptId,
        caseId: perfCase1.id,
        logicalRound: 1,
        attempt: 1,
        status: "failed",
        startedAt: now,
        completedAt: now,
        inputSha256: sha,
      },
      {
        attemptId: "a-p1-2" as AttemptId,
        caseId: perfCase1.id,
        logicalRound: 1,
        attempt: 2,
        status: "succeeded",
        startedAt: now,
        completedAt: now,
        inputSha256: sha,
        performance: {
          logicalRound: 1,
          attempt: 2,
          requestStartedAt: now,
          timeToFirstTokenMs: 100,
          generationDurationMs: 1000,
          totalLatencyMs: 1100,
          throughputTokensPerSecond: 40,
          tokenCounts: {
            output: 40,
            source: "provider_usage",
            scope: "visible_output",
            aggregateEligibility: "eligible_visible_output",
          },
        },
      },
      // Perf 2 round 1: failed terminally
      {
        attemptId: "a-p2-1" as AttemptId,
        caseId: perfCase2.id,
        logicalRound: 1,
        attempt: 1,
        status: "failed",
        startedAt: now,
        completedAt: now,
        inputSha256: sha,
      },
      // Perf 2 round 2: cancelled -> excludedNonTerminalUnitCount = 1
      {
        attemptId: "a-p2-r2" as AttemptId,
        caseId: perfCase2.id,
        logicalRound: 2,
        attempt: 1,
        status: "cancelled",
        startedAt: now,
        completedAt: now,
        inputSha256: sha,
      },
      // AIQ case -> ignored in performance aggregation
      {
        attemptId: "a-aiq-1" as AttemptId,
        caseId: aiqCase.id,
        logicalRound: 1,
        attempt: 1,
        status: "succeeded",
        startedAt: now,
        completedAt: now,
        inputSha256: sha,
      },
    ];

    const agg = aggregatePerformance(attempts, caseMap);
    expect(agg.eligibleTerminalUnitCount).toBe(2);
    expect(agg.successfulUnitCount).toBe(1);
    expect(agg.failedUnitCount).toBe(1);
    expect(agg.successRate).toBe(0.5);
    expect(agg.excludedRetryAttemptCount).toBe(1);
    expect(agg.excludedWarmupUnitCount).toBe(1);
    expect(agg.excludedNonTerminalUnitCount).toBe(1);
    expect(agg.ttftMs).toEqual({
      sampleCount: 1,
      mean: 100,
      p95: 100,
      min: 100,
      max: 100,
    });
    expect(agg.throughputTokensPerSecond.mean).toBe(40);
  });

  it("returns null successRate when eligibleTerminalUnitCount is 0", () => {
    const agg = aggregatePerformance([], new Map());
    expect(agg.successRate).toBeNull();
    expect(agg.ttftMs.mean).toBeNull();
    expect(agg.ttftMs.p95).toBeNull();
  });
});

describe("ProviderSnapshot projection and secret redaction", () => {
  it("never leaks secretRef, headers, or extra properties into ProviderSnapshot or ExportProviderProjection", () => {
    const providerWithExtras = {
      kind: "cloud" as const,
      vendor: "openai" as const,
      id: "prov-1" as ProviderId,
      displayName: "My OpenAI",
      model: "gpt-4o",
      secretRef: "sec-super-secret" as SecretRef,
      connection: { mode: "direct" as const },
      requestTimeoutMs: 30_000,
      nonSecretHeaders: { "OpenAI-Organization": "org-123" },
      // Simulate unexpected extra field at runtime
      leakedApiKey: "sk-should-never-appear",
    } as CloudProvider;

    const snapshot = toProviderSnapshot(providerWithExtras);
    const snapshotJson = JSON.stringify(snapshot);
    expect(snapshotJson).not.toContain("sec-super-secret");
    expect(snapshotJson).not.toContain("sk-should-never-appear");
    expect(snapshotJson).not.toContain("org-123");
    expect(snapshot).toEqual({
      id: "prov-1",
      kind: "cloud",
      displayName: "My OpenAI",
      model: "gpt-4o",
      connectionMode: "direct",
      vendor: "openai",
      endpointOrigin: "https://api.openai.com",
    });

    const exported = toExportProviderProjection(snapshot);
    expect(exported).toEqual({
      kind: "cloud",
      displayName: "My OpenAI",
      model: "gpt-4o",
      connectionMode: "direct",
      vendor: "openai",
    });
    expect(JSON.stringify(exported)).not.toContain("prov-1");
    expect(JSON.stringify(exported)).not.toContain("api.openai.com");
  });

  it("redacts exact resolved secrets and versioned credential patterns", () => {
    const secret = {
      ref: "sec-1" as SecretRef,
      value: "custom-secret-token-xyz",
    };
    const raw =
      "Echoed custom-secret-token-xyz and sk-proj-abcd1234efgh and AIzaSyD1234567890abcdef and Bearer mySecretToken999";
    const result = redactText(raw, [secret]);

    expect(result.redaction.ruleVersion).toBe(REDACTION_RULE_VERSION);
    expect(result.redaction.applied).toBe(true);
    expect(result.redaction.matchCount).toBe(4);
    expect(result.text).not.toContain("custom-secret-token-xyz");
    expect(result.text).not.toContain("sk-proj-abcd1234efgh");
    expect(result.text).not.toContain("AIzaSyD1234567890abcdef");
    expect(result.text).not.toContain("mySecretToken999");

    const redactedErr = redactRunError(
      {
        code: "authentication_failed",
        phase: "request",
        message: "Rejected key custom-secret-token-xyz",
        retryable: false,
      },
      [secret],
    );
    expect(redactedErr.message).toBe("Rejected key [REDACTED]");
  });

  it("projects LocalRuntimeProvider and OpenAICompatibleProvider snapshots cleanly", () => {
    const local: LocalRuntimeProvider = {
      kind: "local_runtime",
      id: "prov-loc" as ProviderId,
      displayName: "Local",
      model: "llama-3",
      runtime: "executorch",
      modelLocator: "file:///a",
      requestTimeoutMs: 10_000,
    };
    const localSnap = toProviderSnapshot(local);
    expect(localSnap).toEqual({
      id: "prov-loc",
      kind: "local_runtime",
      displayName: "Local",
      model: "llama-3",
      connectionMode: "local",
      localRuntime: "executorch",
    });
    expect(toExportProviderProjection(localSnap)).toEqual({
      kind: "local_runtime",
      displayName: "Local",
      model: "llama-3",
      connectionMode: "local",
      localRuntime: "executorch",
    });

    const compat: OpenAICompatibleProvider = {
      kind: "openai_compatible",
      id: "prov-compat" as ProviderId,
      displayName: "Compat",
      model: "qwen",
      baseUrl: "https://compat.example.com/v1",
      secretRef: "sec-c" as SecretRef,
      connection: { mode: "direct" },
      requestTimeoutMs: 10_000,
    };
    expect(toProviderSnapshot(compat)).toEqual({
      id: "prov-compat",
      kind: "openai_compatible",
      displayName: "Compat",
      model: "qwen",
      connectionMode: "direct",
      endpointOrigin: "https://compat.example.com",
    });
  });

  it("maps HTTP statuses, transport exceptions, Retry-After, backoff jitter, and endpoint URLs", () => {
    expect(parseRetryAfterMs("1.5")).toBe(1500);
    expect(parseRetryAfterMs("Mon, 27 Dec 2026 00:00:10 GMT", Date.parse("Mon, 27 Dec 2026 00:00:00 GMT"))).toBe(10000);
    expect(parseRetryAfterMs("invalid")).toBeUndefined();

    expect(mapHttpStatusToRunError(408).code).toBe("timeout");
    expect(mapHttpStatusToRunError(400).code).toBe("invalid_provider_response");
    expect(mapHttpStatusToRunError(302).code).toBe("unknown");

    const abortErr = Object.assign(new Error("Request aborted"), { name: "AbortError" });
    expect(mapTransportExceptionToRunError(abortErr).code).toBe("cancelled");

    const timeoutErr = Object.assign(new Error("Request timeout"), { name: "TimeoutError" });
    expect(mapTransportExceptionToRunError(timeoutErr).code).toBe("timeout");

    expect(mapTransportExceptionToRunError(new Error("socket hang up")).code).toBe(
      "network_interrupted",
    );

    const delayNoRetryAfter = computeRetryDelayMs(
      DEFAULT_RETRY_POLICY,
      2,
      { code: "timeout", phase: "request", message: "timeout", retryable: true },
      0.75,
    );
    expect(delayNoRetryAfter).toBe(2200);
    expect(
      isRetryableError(DEFAULT_RETRY_POLICY, {
        code: "cors_suspected",
        phase: "request",
        message: "cors",
        retryable: true,
      }),
    ).toBe(false);

    expect(validateEndpointUrl("https://user:pass@api.example.com").ok).toBe(false);
    expect(validateEndpointUrl("https://api.example.com?key=1").ok).toBe(false);
    expect(validateEndpointUrl("https://api.example.com#frag").ok).toBe(false);
    expect(validateEndpointUrl("http://[::1]:8080/v1").ok).toBe(true);
    expect(validateEndpointUrl("ftp://example.com").ok).toBe(false);
  });
});
