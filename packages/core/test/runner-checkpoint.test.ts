import { describe, expect, it } from "vitest";
import {
  createRunPlan,
  encodeUtf8,
  PerformanceBenchmarkRunner,
  type CancellationToken,
  type CaseId,
  type CheckpointCommitPayload,
  type CheckpointRepositoryPort,
  type ClockPort,
  type CloudProvider,
  type DatasetId,
  type HttpStreamResponse,
  type HttpTransport,
  type IsoDateTime,
  type PerformanceBenchmarkCase,
  type ProviderId,
  type RunCheckpoint,
  type RunId,
  type RunProgressEvent,
  type RunRepositoryPort,
  type RunResult,
  type SecretRef,
  type SecretStorePort,
  type TokenCounterPort,
} from "../src/index";

function createDeterministicClock() {
  let monotonic = 1000;
  let tick = 0;
  const sleeps: number[] = [];

  const clock: ClockPort = {
    nowMonotonicMs() {
      monotonic += 100;
      return monotonic;
    },
    nowIso() {
      tick += 1;
      const secs = String(tick).padStart(2, "0");
      return `2026-12-27T00:00:${secs}.000Z` as IsoDateTime;
    },
    async sleep(ms, signal) {
      if (signal?.isCancelled) {
        throw new Error("cancelled");
      }
      sleeps.push(ms);
      monotonic += ms;
    },
  };

  return { clock, sleeps };
}

function createCancellationSource() {
  let cancelled = false;
  const listeners = new Set<() => void>();
  const token: CancellationToken = {
    get isCancelled() {
      return cancelled;
    },
    onCancel(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    token,
    cancel() {
      cancelled = true;
      for (const l of listeners) l();
    },
  };
}

function createInMemoryRepos() {
  const runs = new Map<RunId, RunResult>();
  const checkpoints = new Map<RunId, RunCheckpoint>();
  const commits: CheckpointCommitPayload[] = [];

  const runRepository: RunRepositoryPort = {
    async saveRun(run) {
      runs.set(run.runId, run);
    },
    async getRun(runId) {
      return runs.get(runId) ?? null;
    },
    async listRuns() {
      return Array.from(runs.values());
    },
  };

  const checkpointRepository: CheckpointRepositoryPort = {
    async commitCheckpoint(payload) {
      commits.push(payload);
      checkpoints.set(payload.checkpoint.runId, payload.checkpoint);
      runs.set(payload.run.runId, payload.run);
    },
    async getCheckpoint(runId) {
      return checkpoints.get(runId) ?? null;
    },
  };

  return { runRepository, checkpointRepository, commits };
}

function makeOpenAISse(parts: readonly string[], outputTokens?: number): AsyncIterable<Uint8Array> {
  return (async function* () {
    for (const part of parts) {
      yield encodeUtf8(
        `data: {"id":"cmpl-1","choices":[{"delta":{"content":${JSON.stringify(part)}},"finish_reason":null}]}\n\n`,
      );
    }
    yield encodeUtf8(
      'data: {"id":"cmpl-1","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    );
    if (outputTokens !== undefined) {
      yield encodeUtf8(
        `data: {"id":"cmpl-1","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":${outputTokens}}}\n\n`,
      );
    }
    yield encodeUtf8("data: [DONE]\n\n");
  })();
}

const provider: CloudProvider = {
  kind: "cloud",
  vendor: "openai",
  id: "prov-openai" as ProviderId,
  displayName: "OpenAI",
  model: "gpt-4o-mini",
  secretRef: "sec-openai" as SecretRef,
  connection: { mode: "direct" },
  requestTimeoutMs: 30_000,
};

const secretStore: SecretStorePort = {
  async resolve(ref) {
    return { ref, value: "sk-live-secret-12345678" };
  },
};

const cases: readonly PerformanceBenchmarkCase[] = [
  {
    kind: "performance",
    id: "case-1" as CaseId,
    version: 1,
    title: "Short gen",
    prompt: [{ role: "user", content: "Write two words." }],
    generation: { maxOutputTokens: 32, temperature: 0 },
    tags: ["perf"],
    timeoutMs: 15_000,
    targetOutputTokens: 20,
    warmup: false,
  },
  {
    kind: "performance",
    id: "case-2" as CaseId,
    version: 1,
    title: "Medium gen",
    prompt: [{ role: "user", content: "Write three words." }],
    generation: { maxOutputTokens: 32, temperature: 0 },
    tags: ["perf"],
    timeoutMs: 15_000,
    targetOutputTokens: 20,
    warmup: false,
  },
];

describe("PerformanceBenchmarkRunner", () => {
  it("runs multi-round benchmark, retries 429 honoring Retry-After, redacts echoed secrets, and tracks metrics", async () => {
    const { clock, sleeps } = createDeterministicClock();
    const { runRepository, checkpointRepository } = createInMemoryRepos();
    let callCount = 0;

    const transport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        callCount += 1;
        if (callCount === 1) {
          return {
            status: 429,
            headers: { "retry-after": "2" },
            body: (async function* () {
              yield encodeUtf8('{"error":{"message":"Rate limit"}}');
            })(),
          };
        }
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: makeOpenAISse(
            ["Hello ", "sk-live-secret-12345678", " world"],
            20,
          ),
        };
      },
    };

    const plan = createRunPlan({
      runId: "run-1" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases,
      mode: { kind: "multi_round", logicalRounds: 2 },
      platform: "web",
      clock,
    });

    const events: RunProgressEvent[] = [];
    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport,
      secretStore,
      runRepository,
      checkpointRepository,
      random: () => 0.5,
    });

    const result = await runner.execute({
      plan,
      provider,
      cases,
      onProgress: (ev) => events.push(ev),
    });

    expect(result.status).toBe("completed");
    expect(sleeps).toEqual([2000]);
    expect(result.performance.eligibleTerminalUnitCount).toBe(4);
    expect(result.performance.successfulUnitCount).toBe(4);
    expect(result.performance.successRate).toBe(1);
    expect(result.performance.excludedRetryAttemptCount).toBe(1);
    expect(result.performance.ttftMs.sampleCount).toBe(4);
    expect(result.performance.throughputTokensPerSecond.sampleCount).toBe(4);

    // Ensure progress event sequences are strictly monotonically increasing
    for (let i = 1; i < events.length; i += 1) {
      expect(events[i]!.sequence).toBeGreaterThan(events[i - 1]!.sequence);
    }

    // Ensure secret echo was redacted in persisted output
    const succeededAttempt = result.attempts.find((a) => a.status === "succeeded");
    expect(succeededAttempt?.output?.text).not.toContain("sk-live-secret-12345678");
    expect(succeededAttempt?.output?.text).toContain("[REDACTED]");
    expect(succeededAttempt?.output?.redaction.applied).toBe(true);
  });

  it("does not retry 401 authentication_failed and halts immediately", async () => {
    const { clock, sleeps } = createDeterministicClock();
    let callCount = 0;

    const transport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        callCount += 1;
        return {
          status: 401,
          headers: {},
          body: (async function* () {
            yield encodeUtf8('{"error":{"message":"Bad API key"}}');
          })(),
        };
      },
    };

    const plan = createRunPlan({
      runId: "run-401" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases,
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "ios",
      clock,
    });

    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport,
      secretStore,
    });

    const result = await runner.execute({ plan, provider, cases });
    expect(callCount).toBe(1);
    expect(sleeps).toEqual([]);
    expect(result.status).toBe("failed");
    expect(result.terminalError?.code).toBe("authentication_failed");
  });

  it("persists checkpoint on cancellation and resumes via continue_pending without double-counting", async () => {
    const { clock } = createDeterministicClock();
    const { runRepository, checkpointRepository } = createInMemoryRepos();
    const cancelSource = createCancellationSource();
    let callCount = 0;

    const transport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        callCount += 1;
        if (callCount === 2) {
          // Cancel mid-stream on unit 2
          return {
            status: 200,
            headers: { "content-type": "text/event-stream" },
            body: (async function* () {
              yield encodeUtf8(
                'data: {"id":"c2","choices":[{"delta":{"content":"part"},"finish_reason":null}]}\n\n',
              );
              cancelSource.cancel();
              yield encodeUtf8(
                'data: {"id":"c2","choices":[{"delta":{"content":"2"},"finish_reason":"stop"}]}\n\n',
              );
            })(),
          };
        }
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: makeOpenAISse(["Hello ", "there"], 15),
        };
      },
    };

    const plan = createRunPlan({
      runId: "run-resume" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases,
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "android",
      clock,
    });

    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport,
      secretStore,
      runRepository,
      checkpointRepository,
    });

    const firstRun = await runner.execute({
      plan,
      provider,
      cases,
      signal: cancelSource.token,
    });

    expect(firstRun.status).toBe("cancelled");
    expect(firstRun.checkpoint).toBeDefined();
    expect(firstRun.checkpoint!.completedUnitKeys).toEqual(["case-1::1"]);
    expect(firstRun.checkpoint!.nextPendingUnitKey).toBe("case-2::1");
    expect(firstRun.performance.excludedNonTerminalUnitCount).toBe(1);

    const lastSeqBeforeResume =
      firstRun.progressLog[firstRun.progressLog.length - 1]!.sequence;

    // Resume without cancellation
    const resumedRun = await runner.execute({
      plan,
      provider,
      cases,
      resumeFrom: {
        previousRun: firstRun,
        checkpoint: firstRun.checkpoint!,
      },
    });

    expect(resumedRun.status).toBe("completed");
    // Only 3 HTTP calls total: unit 1 (done), unit 2 (cancelled), unit 2 (resumed)
    expect(callCount).toBe(3);
    expect(resumedRun.checkpoint?.completedUnitKeys).toEqual([
      "case-1::1",
      "case-2::1",
    ]);
    // Both units counted exactly once in terminal metrics
    expect(resumedRun.performance.eligibleTerminalUnitCount).toBe(2);
    expect(resumedRun.performance.successfulUnitCount).toBe(2);
    expect(resumedRun.performance.successRate).toBe(1);

    // Sequence numbers continued monotonically across resume
    const resumedNewEvents = resumedRun.progressLog.slice(
      firstRun.progressLog.length,
    );
    expect(resumedNewEvents[0]!.sequence).toBe(lastSeqBeforeResume + 1);
  });

  it("rejects resume when checkpoint stateHash does not match", async () => {
    const { clock } = createDeterministicClock();
    const plan = createRunPlan({
      runId: "run-tampered" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases,
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "web",
      clock,
    });

    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport: {
        async stream() {
          throw new Error("should not call transport");
        },
      },
      secretStore,
    });

    const fakePrev: RunResult = {
      schemaVersion: "1.0",
      runId: plan.runId,
      plan,
      status: "cancelled",
      startedAt: clock.nowIso(),
      attempts: [],
      performance: {
        eligibleTerminalUnitCount: 0,
        successfulUnitCount: 0,
        failedUnitCount: 0,
        successRate: null,
        ttftMs: { sampleCount: 0, mean: null, p95: null, min: null, max: null },
        throughputTokensPerSecond: {
          sampleCount: 0,
          mean: null,
          p95: null,
          min: null,
          max: null,
        },
        totalLatencyMs: {
          sampleCount: 0,
          mean: null,
          p95: null,
          min: null,
          max: null,
        },
        excludedRetryAttemptCount: 0,
        excludedWarmupUnitCount: 0,
        excludedNonTerminalUnitCount: 0,
      },
      progressLog: [],
    };

    const tamperedCheckpoint: RunCheckpoint = {
      runId: plan.runId,
      revision: 1,
      stateHash: "0".repeat(64) as typeof plan.comparisonConfig.generationParametersSha256,
      committedAttemptIds: [],
      completedUnitKeys: [],
      persistedAt: clock.nowIso(),
      resumeMode: "continue_pending",
    };

    const res = await runner.execute({
      plan,
      provider,
      cases,
      resumeFrom: { previousRun: fakePrev, checkpoint: tamperedCheckpoint },
    });

    expect(res.status).toBe("failed");
    expect(res.terminalError?.code).toBe("storage_failed");
  });

  it("falls back to TokenCounterPort when provider omits usage", async () => {
    const { clock } = createDeterministicClock();
    const tokenCounter: TokenCounterPort = {
      countOutputTokens(text) {
        return {
          output: text.split(/\s+/).length,
          source: "exact_tokenizer",
          scope: "visible_output",
          aggregateEligibility: "eligible_visible_output",
          tokenizerId: "test-tok",
        };
      },
    };

    const transport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: makeOpenAISse(["one ", "two ", "three"]),
        };
      },
    };

    const plan = createRunPlan({
      runId: "run-tok" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases: [cases[0]!],
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "web",
      clock,
    });

    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport,
      secretStore,
      tokenCounter,
    });

    const res = await runner.execute({ plan, provider, cases: [cases[0]!] });
    expect(res.status).toBe("completed");
    expect(res.attempts[0]?.performance?.tokenCounts).toMatchObject({
      output: 3,
      source: "exact_tokenizer",
      tokenizerId: "test-tok",
    });
    expect(res.performance.throughputTokensPerSecond.sampleCount).toBe(1);
  });

  it("handles completed_with_failures, local runtime execution, and missing secrets", async () => {
    const { clock } = createDeterministicClock();
    let idx = 0;
    const partialTransport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        idx += 1;
        if (idx === 1) {
          return {
            status: 200,
            headers: {},
            body: makeOpenAISse(["ok ", "done"], 10),
          };
        }
        return {
          status: 400,
          headers: {},
          body: (async function* () {
            yield encodeUtf8('{"error":{"message":"Bad request"}}');
          })(),
        };
      },
    };

    const plan = createRunPlan({
      runId: "run-partial" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases,
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "web",
      clock,
    });

    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport: partialTransport,
      secretStore,
    });
    const partial = await runner.execute({ plan, provider, cases });
    expect(partial.status).toBe("completed_with_failures");
    expect(partial.performance.successfulUnitCount).toBe(1);
    expect(partial.performance.failedUnitCount).toBe(1);
    expect(partial.performance.successRate).toBe(0.5);

    // Missing secret fails cleanly
    const missingSecretRunner = new PerformanceBenchmarkRunner({
      clock,
      transport: partialTransport,
      secretStore: { async resolve() { return null; } },
    });
    const noSec = await missingSecretRunner.execute({ plan, provider, cases });
    expect(noSec.status).toBe("failed");
    expect(noSec.terminalError?.code).toBe("authentication_failed");

    // LocalRuntime execution
    const localProvider = {
      kind: "local_runtime" as const,
      id: "prov-loc" as ProviderId,
      displayName: "Local",
      model: "llama",
      runtime: "llama.rn" as const,
      modelLocator: "file:///llama.gguf",
      requestTimeoutMs: 10_000,
    };
    const localPlan = createRunPlan({
      runId: "run-local" as RunId,
      provider: localProvider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases: [cases[0]!],
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "ios",
      clock,
    });
    const localRunner = new PerformanceBenchmarkRunner({
      clock,
      transport: partialTransport,
      secretStore,
      localRuntime: {
        async *stream() {
          yield { type: "text_delta", text: "hi " };
          yield { type: "text_delta", text: "there" };
          yield {
            type: "done",
            finishReason: "stop",
            tokenCounts: {
              output: 4,
              source: "exact_tokenizer",
              scope: "visible_output",
              aggregateEligibility: "eligible_visible_output",
            },
          };
        },
      },
    });
    const localRes = await localRunner.execute({
      plan: localPlan,
      provider: localProvider,
      cases: [cases[0]!],
    });
    expect(localRes.status).toBe("completed");
    expect(localRes.performance.successfulUnitCount).toBe(1);

    // CORS proxy mode and retry exhaustion on network_interrupted
    const proxyProvider: CloudProvider = {
      ...provider,
      connection: {
        mode: "cors_proxy",
        proxyBaseUrl: "https://proxy.example.com",
        routeId: "openai-1",
        targetOrigin: "https://api.openai.com",
        proxyTokenRef: "sec-proxy" as SecretRef,
        trustAcknowledgedAt: "2026-12-27T00:00:00.000Z" as IsoDateTime,
      },
    };
    const proxyPlan = createRunPlan({
      runId: "run-proxy-fail" as RunId,
      provider: proxyProvider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases: [cases[0]!],
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "web",
      retryPolicy: {
        maxAttemptsPerUnit: 2,
        initialBackoffMs: 100,
        maxBackoffMs: 500,
        jitterRatio: 0.1,
        retryableCodes: ["network_interrupted"],
      },
      clock,
    });
    let netCalls = 0;
    const netFailRunner = new PerformanceBenchmarkRunner({
      clock,
      transport: {
        async stream() {
          netCalls += 1;
          throw new Error("connection reset");
        },
      },
      secretStore,
    });
    const netRes = await netFailRunner.execute({
      plan: proxyPlan,
      provider: proxyProvider,
      cases: [cases[0]!],
    });
    expect(netCalls).toBe(2);
    expect(netRes.status).toBe("failed");
    expect(netRes.performance.failedUnitCount).toBe(1);
    expect(netRes.performance.excludedRetryAttemptCount).toBe(1);
  });

  it("honors provider.requestTimeoutMs when higher than case timeoutMs", async () => {
    const { clock } = createDeterministicClock();
    const slowProvider: CloudProvider = {
      ...provider,
      requestTimeoutMs: 180_000,
    };
    const plan = createRunPlan({
      runId: "run-timeout-override" as RunId,
      provider: slowProvider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases: [cases[0]!],
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "web",
      clock,
    });

    const observedTimeouts: number[] = [];
    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport: {
        async stream(req): Promise<HttpStreamResponse> {
          observedTimeouts.push(req.timeoutMs);
          return {
            status: 200,
            headers: { "content-type": "text/event-stream" },
            body: (async function* () {
              yield encodeUtf8(
                'data: {"id":"r1","choices":[{"delta":{"content":"ok"},"finish_reason":null}]}\n\n',
              );
              yield encodeUtf8(
                'data: {"id":"r1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":1,"total_tokens":5}}\n\ndata: [DONE]\n\n',
              );
            })(),
          };
        },
      },
      secretStore,
    });

    const result = await runner.execute({
      plan,
      provider: slowProvider,
      cases: [cases[0]!],
    });
    expect(result.status).toBe("completed");
    expect(observedTimeouts).toEqual([180_000]);
  });

  it("derives exact visible output throughput when reasoning_tokens is separately reported", async () => {
    const { clock } = createDeterministicClock();
    const plan = createRunPlan({
      runId: "run-reasoning-sep" as RunId,
      provider,
      datasetId: "ds-1" as DatasetId,
      datasetVersion: "1.0.0",
      cases: [cases[0]!],
      mode: { kind: "quick", logicalRounds: 1 },
      platform: "web",
      clock,
    });

    const runner = new PerformanceBenchmarkRunner({
      clock,
      transport: {
        async stream(): Promise<HttpStreamResponse> {
          return {
            status: 200,
            headers: { "content-type": "text/event-stream" },
            body: (async function* () {
              yield encodeUtf8(
                'data: {"id":"r2","choices":[{"delta":{"reasoning_content":"Thinking..."},"finish_reason":null}]}\n\n',
              );
              yield encodeUtf8(
                'data: {"id":"r2","choices":[{"delta":{"content":"Hello "},"finish_reason":null}]}\n\n',
              );
              yield encodeUtf8(
                'data: {"id":"r2","choices":[{"delta":{"content":"world"},"finish_reason":null}]}\n\n',
              );
              yield encodeUtf8(
                'data: {"id":"r2","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
              );
              yield encodeUtf8(
                'data: {"id":"r2","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":321,"completion_tokens_details":{"reasoning_tokens":78}}}\n\ndata: [DONE]\n\n',
              );
            })(),
          };
        },
      },
      secretStore,
    });

    const result = await runner.execute({
      plan,
      provider,
      cases: [cases[0]!],
    });
    expect(result.status).toBe("completed");
    expect(result.performance.ttftMs.mean).not.toBeNull();
    expect(result.performance.throughputTokensPerSecond.mean).not.toBeNull();
    const perfSample = result.attempts[0]?.performance;
    expect(perfSample?.tokenCounts.output).toBe(243);
    expect(perfSample?.tokenCounts.reasoning).toBe(78);
    expect(perfSample?.tokenCounts.aggregateEligibility).toBe(
      "eligible_visible_output",
    );
  });
});
