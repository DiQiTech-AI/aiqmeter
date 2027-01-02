import type { CancellationToken, ClockPort } from "../ports/clock";
import type {
  CheckpointRepositoryPort,
  RunRepositoryPort,
} from "../ports/repositories";
import type { SecretStorePort } from "../ports/secrets";
import type { TokenCounterPort } from "../ports/token-counter";
import type {
  HttpRequest,
  HttpTransport,
  LocalRuntimePort,
} from "../ports/transport";
import {
  buildCorsProxyHttpRequest,
  parseCorsProxyError,
} from "../providers/cors-proxy";
import { resolveProviderRuntime } from "../providers/registry";
import { sha256Hex } from "../providers/sha256";
import { SseStreamParser } from "../providers/sse";
import { Utf8StreamDecoder } from "../providers/utf8";
import type { BenchmarkCase } from "../types/benchmark";
import type {
  AttemptId,
  CaseId,
  DatasetId,
  Provider,
  RunId,
  SecretMaterial,
  Sha256,
} from "../types/provider";
import type {
  CaseAttemptResult,
  RawModelOutput,
  RetryPolicy,
  RunCheckpoint,
  RunError,
  RunMode,
  RunPlan,
  RunProgressEvent,
  RunResult,
  RunStatus,
  TokenCounts,
} from "../types/run";
import {
  computeRetryDelayMs,
  DEFAULT_RETRY_POLICY,
  isRetryableError,
  mapTransportExceptionToRunError,
} from "./errors";
import { aggregatePerformance, computePerformanceSample } from "./metrics";
import { redactRunError, redactText, toProviderSnapshot } from "./redaction";

export interface RunnerDependencies {
  readonly clock: ClockPort;
  readonly transport: HttpTransport;
  readonly secretStore: SecretStorePort;
  readonly tokenCounter?: TokenCounterPort;
  readonly checkpointRepository?: CheckpointRepositoryPort;
  readonly runRepository?: RunRepositoryPort;
  readonly localRuntime?: LocalRuntimePort;
  /** Optional deterministic random provider returning [0, 1] for retry jitter. */
  readonly random?: () => number;
}

export interface CreateRunPlanInput {
  readonly runId: RunId;
  readonly provider: Provider;
  readonly datasetId: DatasetId;
  readonly datasetVersion: string;
  readonly cases: readonly BenchmarkCase[];
  readonly mode: RunMode;
  readonly platform: RunPlan["platform"];
  readonly retryPolicy?: RetryPolicy;
  readonly judgeConsentGranted?: boolean;
  readonly clock: ClockPort;
}

export interface ExecuteRunInput {
  readonly plan: RunPlan;
  readonly provider: Provider;
  readonly cases: readonly BenchmarkCase[];
  readonly signal?: CancellationToken;
  readonly onProgress?: (event: RunProgressEvent) => void;
  readonly resumeFrom?: {
    readonly previousRun: RunResult;
    readonly checkpoint: RunCheckpoint;
  };
}

interface LogicalUnit {
  readonly unitKey: string;
  readonly caseDef: BenchmarkCase;
  readonly logicalRound: number;
}

export function buildUnitKey(caseId: CaseId, logicalRound: number): string {
  return `${caseId}::${logicalRound}`;
}

export function createRunPlan(input: CreateRunPlanInput): RunPlan {
  const genSnapshot = input.cases.map((c) => ({
    id: c.id,
    version: c.version,
    generation: c.generation,
  }));
  const generationParametersSha256 = sha256Hex(JSON.stringify(genSnapshot));

  return {
    runId: input.runId,
    provider: toProviderSnapshot(input.provider),
    datasetId: input.datasetId,
    datasetVersion: input.datasetVersion,
    mode: input.mode,
    platform: input.platform,
    comparisonConfig: {
      generationParametersSha256,
      warmupPolicy: "exclude_marked_warmup",
    },
    retryPolicy: input.retryPolicy ?? DEFAULT_RETRY_POLICY,
    caseIds: input.cases.map((c) => c.id),
    judgeConsentGranted: input.judgeConsentGranted ?? false,
    createdAt: input.clock.nowIso(),
  };
}

export function computeCheckpointStateHash(
  plan: RunPlan,
  committedAttemptIds: readonly AttemptId[],
  completedUnitKeys: readonly string[],
): Sha256 {
  return sha256Hex(
    JSON.stringify({
      runId: plan.runId,
      datasetId: plan.datasetId,
      datasetVersion: plan.datasetVersion,
      generationParametersSha256:
        plan.comparisonConfig.generationParametersSha256,
      caseIds: plan.caseIds,
      mode: plan.mode,
      committedAttemptIds,
      completedUnitKeys,
    }),
  );
}

async function readStreamToText(body: AsyncIterable<Uint8Array>): Promise<string> {
  const decoder = new Utf8StreamDecoder();
  let text = "";
  for await (const chunk of body) {
    text += decoder.decode(chunk);
  }
  text += decoder.flush();
  return text;
}

export class PerformanceBenchmarkRunner {
  private readonly clock: ClockPort;
  private readonly transport: HttpTransport;
  private readonly secretStore: SecretStorePort;
  private readonly tokenCounter: TokenCounterPort | undefined;
  private readonly checkpointRepository: CheckpointRepositoryPort | undefined;
  private readonly runRepository: RunRepositoryPort | undefined;
  private readonly localRuntime: LocalRuntimePort | undefined;
  private readonly random: () => number;

  constructor(deps: RunnerDependencies) {
    this.clock = deps.clock;
    this.transport = deps.transport;
    this.secretStore = deps.secretStore;
    this.tokenCounter = deps.tokenCounter;
    this.checkpointRepository = deps.checkpointRepository;
    this.runRepository = deps.runRepository;
    this.localRuntime = deps.localRuntime;
    this.random = deps.random ?? (() => 0.5);
  }

  async execute(input: ExecuteRunInput): Promise<RunResult> {
    const { plan, provider, cases, signal, onProgress, resumeFrom } = input;
    const caseMap = new Map<CaseId, BenchmarkCase>();
    for (const c of cases) {
      caseMap.set(c.id, c);
    }

    const units: LogicalUnit[] = [];
    for (let round = 1; round <= plan.mode.logicalRounds; round += 1) {
      for (const caseId of plan.caseIds) {
        const caseDef = caseMap.get(caseId);
        if (caseDef) {
          units.push({
            unitKey: buildUnitKey(caseId, round),
            caseDef,
            logicalRound: round,
          });
        }
      }
    }

    const attempts: CaseAttemptResult[] = resumeFrom
      ? [...resumeFrom.previousRun.attempts]
      : [];
    const progressLog: RunProgressEvent[] = resumeFrom
      ? [...resumeFrom.previousRun.progressLog]
      : [];
    const completedUnitKeys: string[] = resumeFrom
      ? [...resumeFrom.checkpoint.completedUnitKeys]
      : [];
    const completedUnitKeySet = new Set<string>(completedUnitKeys);

    let sequence = progressLog.reduce(
      (max, ev) => (ev.sequence > max ? ev.sequence : max),
      0,
    );
    let revision = resumeFrom ? resumeFrom.checkpoint.revision : 0;
    const startedAt = resumeFrom
      ? resumeFrom.previousRun.startedAt
      : this.clock.nowIso();

    const emit = (
      eventWithoutSeq:
        | Omit<Extract<RunProgressEvent, { type: "run_started" }>, "sequence" | "at">
        | Omit<Extract<RunProgressEvent, { type: "unit_started" }>, "sequence" | "at">
        | Omit<Extract<RunProgressEvent, { type: "stream_progress" }>, "sequence" | "at">
        | Omit<Extract<RunProgressEvent, { type: "unit_completed" }>, "sequence" | "at">
        | Omit<Extract<RunProgressEvent, { type: "retry_scheduled" }>, "sequence" | "at">
        | Omit<Extract<RunProgressEvent, { type: "checkpoint_saved" }>, "sequence" | "at">
        | Omit<Extract<RunProgressEvent, { type: "run_finished" }>, "sequence" | "at">,
    ): void => {
      sequence += 1;
      const fullEvent = {
        ...eventWithoutSeq,
        sequence,
        at: this.clock.nowIso(),
      } as RunProgressEvent;
      progressLog.push(fullEvent);
      onProgress?.(fullEvent);
    };

    const buildRunResult = (
      status: RunStatus,
      checkpoint?: RunCheckpoint,
      terminalError?: RunError,
    ): RunResult => {
      const performance = aggregatePerformance(attempts, caseMap);
      const isTerminal =
        status === "completed" ||
        status === "completed_with_failures" ||
        status === "cancelled" ||
        status === "failed";
      return {
        schemaVersion: "1.0",
        runId: plan.runId,
        plan,
        status,
        startedAt,
        ...(isTerminal ? { completedAt: this.clock.nowIso() } : {}),
        attempts: [...attempts],
        performance,
        progressLog: [...progressLog],
        ...(checkpoint !== undefined ? { checkpoint } : {}),
        ...(terminalError !== undefined ? { terminalError } : {}),
      };
    };

    // Validate checkpoint integrity if resuming
    if (resumeFrom) {
      const expectedHash = computeCheckpointStateHash(
        plan,
        resumeFrom.checkpoint.committedAttemptIds,
        resumeFrom.checkpoint.completedUnitKeys,
      );
      if (expectedHash !== resumeFrom.checkpoint.stateHash) {
        const integrityError: RunError = {
          code: "storage_failed",
          phase: "persistence",
          message:
            "Checkpoint stateHash mismatch; refusing to resume modified run state.",
          retryable: false,
          causeCode: "checkpoint_hash_mismatch",
        };
        emit({ type: "run_finished", runId: plan.runId, status: "failed" });
        const failedRun = buildRunResult(
          "failed",
          resumeFrom.checkpoint,
          integrityError,
        );
        await this.runRepository?.saveRun(failedRun);
        return failedRun;
      }
    }

    if (!resumeFrom) {
      emit({
        type: "run_started",
        runId: plan.runId,
        totalLogicalUnits: units.length,
      });
    }

    let latestCheckpoint: RunCheckpoint | undefined = resumeFrom?.checkpoint;
    let resolvedSecrets: SecretMaterial[] = [];

    const commitCheckpoint = async (
      status: RunStatus,
      latestAttempt?: CaseAttemptResult,
    ): Promise<RunCheckpoint> => {
      revision += 1;
      const committedAttemptIds = attempts.map((a) => a.attemptId);
      const nextPending = units.find(
        (u) => !completedUnitKeySet.has(u.unitKey),
      )?.unitKey;
      const checkpoint: RunCheckpoint = {
        runId: plan.runId,
        revision,
        stateHash: computeCheckpointStateHash(
          plan,
          committedAttemptIds,
          completedUnitKeys,
        ),
        committedAttemptIds,
        completedUnitKeys: [...completedUnitKeys],
        ...(nextPending !== undefined ? { nextPendingUnitKey: nextPending } : {}),
        persistedAt: this.clock.nowIso(),
        resumeMode: "continue_pending",
      };
      latestCheckpoint = checkpoint;
      const snapshotRun = buildRunResult(status, checkpoint);
      if (this.checkpointRepository) {
        await this.checkpointRepository.commitCheckpoint({
          run: snapshotRun,
          checkpoint,
          ...(latestAttempt !== undefined ? { latestAttempt } : {}),
        });
      }
      emit({
        type: "checkpoint_saved",
        runId: plan.runId,
        revision: checkpoint.revision,
      });
      return checkpoint;
    };

    const resolvedRuntime = resolveProviderRuntime(
      provider,
      this.localRuntime,
      "request",
    );
    if (resolvedRuntime.kind === "unavailable") {
      emit({ type: "run_finished", runId: plan.runId, status: "failed" });
      const failedRun = buildRunResult(
        "failed",
        latestCheckpoint,
        resolvedRuntime.error,
      );
      await this.runRepository?.saveRun(failedRun);
      return failedRun;
    }

    // Resolve secrets once in memory before running HTTP requests
    let apiKeyMaterial: SecretMaterial | undefined;
    let proxyTokenMaterial: SecretMaterial | undefined;

    if (provider.kind !== "local_runtime") {
      const resolvedKey = await this.secretStore.resolve(provider.secretRef);
      if (!resolvedKey || resolvedKey.value.trim().length === 0) {
        const authErr: RunError = {
          code: "authentication_failed",
          phase: "request",
          message: "API key could not be resolved from SecretStore.",
          retryable: false,
          causeCode: "secret_not_found",
        };
        emit({ type: "run_finished", runId: plan.runId, status: "failed" });
        const failedRun = buildRunResult("failed", latestCheckpoint, authErr);
        await this.runRepository?.saveRun(failedRun);
        return failedRun;
      }
      apiKeyMaterial = resolvedKey;
      resolvedSecrets.push(resolvedKey);

      if (
        provider.connection.mode === "cors_proxy" &&
        provider.connection.proxyTokenRef !== undefined
      ) {
        const resolvedProxy = await this.secretStore.resolve(
          provider.connection.proxyTokenRef,
        );
        if (!resolvedProxy || resolvedProxy.value.trim().length === 0) {
          const authErr: RunError = {
            code: "authentication_failed",
            phase: "request",
            message: "CORS proxy token could not be resolved from SecretStore.",
            retryable: false,
            causeCode: "proxy_secret_not_found",
          };
          emit({ type: "run_finished", runId: plan.runId, status: "failed" });
          const failedRun = buildRunResult("failed", latestCheckpoint, authErr);
          await this.runRepository?.saveRun(failedRun);
          return failedRun;
        }
        proxyTokenMaterial = resolvedProxy;
        resolvedSecrets.push(resolvedProxy);
      }
    }

    let cancelled = false;
    let fatalAuthError: RunError | undefined;

    for (const unit of units) {
      if (completedUnitKeySet.has(unit.unitKey)) {
        continue;
      }

      if (signal?.isCancelled) {
        cancelled = true;
        break;
      }

      // Determine starting attempt number for this unit (supports resumed units that had prior attempts)
      const priorAttemptsForUnit = attempts.filter(
        (a) =>
          a.caseId === unit.caseDef.id && a.logicalRound === unit.logicalRound,
      );
      let attemptNumber =
        priorAttemptsForUnit.reduce((max, a) => Math.max(max, a.attempt), 0) + 1;
      const maxAttempts = Math.max(1, plan.retryPolicy.maxAttemptsPerUnit);
      let unitAttemptCountInSession = 0;

      while (unitAttemptCountInSession < maxAttempts) {
        unitAttemptCountInSession += 1;
        const currentAttempt = attemptNumber;
        const attemptId =
          `${plan.runId}:${unit.caseDef.id}:r${unit.logicalRound}:a${currentAttempt}` as AttemptId;
        const inputSha256 = sha256Hex(
          JSON.stringify({
            prompt: unit.caseDef.prompt,
            generation: unit.caseDef.generation,
          }),
        );

        emit({
          type: "unit_started",
          runId: plan.runId,
          caseId: unit.caseDef.id,
          logicalRound: unit.logicalRound,
          attempt: currentAttempt,
        });

        const outcome = await this.executeSingleAttempt({
          plan,
          provider,
          resolvedRuntime,
          apiKeyMaterial,
          proxyTokenMaterial,
          resolvedSecrets,
          unit,
          attemptId,
          attemptNumber: currentAttempt,
          inputSha256,
          signal,
          onStreamProgress: (receivedBytes, visibleCharacterCount, ttftMs) => {
            emit({
              type: "stream_progress",
              runId: plan.runId,
              caseId: unit.caseDef.id,
              logicalRound: unit.logicalRound,
              receivedBytes,
              visibleCharacterCount,
              ...(ttftMs !== undefined ? { timeToFirstTokenMs: ttftMs } : {}),
            });
          },
        });

        attempts.push(outcome);

        if (outcome.status === "cancelled") {
          cancelled = true;
          await commitCheckpoint("cancelled", outcome);
          break;
        }

        if (outcome.status === "succeeded") {
          completedUnitKeys.push(unit.unitKey);
          completedUnitKeySet.add(unit.unitKey);
          emit({
            type: "unit_completed",
            runId: plan.runId,
            attemptId: outcome.attemptId,
            completedLogicalUnits: completedUnitKeys.length,
          });
          await commitCheckpoint("running", outcome);
          break;
        }

        // Failed attempt
        const err = outcome.error;
        if (err?.code === "authentication_failed") {
          // ADR-006: clear resolved secrets immediately and do not retry
          resolvedSecrets = [];
          apiKeyMaterial = undefined;
          proxyTokenMaterial = undefined;
          fatalAuthError = err;
          completedUnitKeys.push(unit.unitKey);
          completedUnitKeySet.add(unit.unitKey);
          emit({
            type: "unit_completed",
            runId: plan.runId,
            attemptId: outcome.attemptId,
            completedLogicalUnits: completedUnitKeys.length,
          });
          await commitCheckpoint("failed", outcome);
          break;
        }

        const canRetry =
          err !== undefined &&
          unitAttemptCountInSession < maxAttempts &&
          isRetryableError(plan.retryPolicy, err);

        if (canRetry) {
          const nextAttempt = currentAttempt + 1;
          const delayMs = computeRetryDelayMs(
            plan.retryPolicy,
            unitAttemptCountInSession,
            err,
            this.random(),
          );
          emit({
            type: "retry_scheduled",
            runId: plan.runId,
            caseId: unit.caseDef.id,
            logicalRound: unit.logicalRound,
            nextAttempt,
            delayMs,
            error: err,
          });

          try {
            await this.clock.sleep(delayMs, signal);
          } catch {
            cancelled = true;
            await commitCheckpoint("cancelled");
            break;
          }

          if (signal?.isCancelled) {
            cancelled = true;
            await commitCheckpoint("cancelled");
            break;
          }

          attemptNumber = nextAttempt;
          continue;
        }

        // Exhausted retries or non-retryable error -> unit reaches terminal failed state
        completedUnitKeys.push(unit.unitKey);
        completedUnitKeySet.add(unit.unitKey);
        emit({
          type: "unit_completed",
          runId: plan.runId,
          attemptId: outcome.attemptId,
          completedLogicalUnits: completedUnitKeys.length,
        });
        await commitCheckpoint("running", outcome);
        break;
      }

      if (cancelled || fatalAuthError) {
        break;
      }
    }

    // Clear in-memory secret references before returning
    resolvedSecrets = [];
    apiKeyMaterial = undefined;
    proxyTokenMaterial = undefined;

    let finalStatus: RunStatus;
    if (cancelled) {
      finalStatus = "cancelled";
    } else if (fatalAuthError) {
      finalStatus = "failed";
    } else {
      const unitFinalStatuses = new Map<string, CaseAttemptResult["status"]>();
      for (const a of attempts) {
        unitFinalStatuses.set(buildUnitKey(a.caseId, a.logicalRound), a.status);
      }
      let succeededCount = 0;
      let failedCount = 0;
      for (const status of unitFinalStatuses.values()) {
        if (status === "succeeded") succeededCount += 1;
        else if (status === "failed") failedCount += 1;
      }
      if (failedCount === 0) {
        finalStatus = "completed";
      } else if (succeededCount > 0) {
        finalStatus = "completed_with_failures";
      } else {
        finalStatus = "failed";
      }
    }

    emit({
      type: "run_finished",
      runId: plan.runId,
      status: finalStatus,
    });

    const finalResult = buildRunResult(
      finalStatus,
      latestCheckpoint,
      fatalAuthError,
    );
    await this.runRepository?.saveRun(finalResult);
    return finalResult;
  }

  private async executeSingleAttempt(params: {
    readonly plan: RunPlan;
    readonly provider: Provider;
    readonly resolvedRuntime: Exclude<
      ReturnType<typeof resolveProviderRuntime>,
      { readonly kind: "unavailable" }
    >;
    readonly apiKeyMaterial: SecretMaterial | undefined;
    readonly proxyTokenMaterial: SecretMaterial | undefined;
    readonly resolvedSecrets: readonly SecretMaterial[];
    readonly unit: LogicalUnit;
    readonly attemptId: AttemptId;
    readonly attemptNumber: number;
    readonly inputSha256: Sha256;
    readonly signal: CancellationToken | undefined;
    readonly onStreamProgress: (
      receivedBytes: number,
      visibleCharacterCount: number,
      ttftMs?: number,
    ) => void;
  }): Promise<CaseAttemptResult> {
    const {
      plan,
      provider,
      resolvedRuntime,
      apiKeyMaterial,
      proxyTokenMaterial,
      resolvedSecrets,
      unit,
      attemptId,
      attemptNumber,
      inputSha256,
      signal,
      onStreamProgress,
    } = params;

    const startedAt = this.clock.nowIso();
    const startMonotonicMs = this.clock.nowMonotonicMs();
    const timeoutMs = Math.max(unit.caseDef.timeoutMs, provider.requestTimeoutMs);

    let rawTextBuffer = "";
    let receivedBytes = 0;
    let firstVisibleDeltaMs: number | undefined;
    let lastVisibleDeltaMs: number | undefined;
    let visibleDeltaCount = 0;
    let finishReason: string | undefined;
    let providerResponseId: string | undefined;
    let providerTokenCounts: TokenCounts | undefined;
    let streamingSupported = true;

    const buildRedactedOutput = (): RawModelOutput | undefined => {
      if (rawTextBuffer.length === 0 && finishReason === undefined) {
        return undefined;
      }
      const { text, redaction } = redactText(rawTextBuffer, resolvedSecrets);
      return {
        text,
        ...(finishReason !== undefined ? { finishReason } : {}),
        ...(providerResponseId !== undefined ? { providerResponseId } : {}),
        truncatedForStorage: false,
        sha256: sha256Hex(text),
        redaction,
      };
    };

    try {
      if (
        resolvedRuntime.kind === "local" &&
        provider.kind === "local_runtime"
      ) {
        let sawDone = false;
        for await (const ev of resolvedRuntime.runtime.stream({
          provider,
          messages: unit.caseDef.prompt,
          generation: unit.caseDef.generation,
          timeoutMs,
          ...(signal !== undefined ? { signal } : {}),
        })) {
          if (signal?.isCancelled) {
            return {
              attemptId,
              caseId: unit.caseDef.id,
              logicalRound: unit.logicalRound,
              attempt: attemptNumber,
              status: "cancelled",
              startedAt,
              completedAt: this.clock.nowIso(),
              inputSha256,
              error: {
                code: "cancelled",
                phase: "stream",
                message: "Run cancelled by user.",
                retryable: false,
              },
            };
          }
          if (ev.type === "text_delta" && ev.text.length > 0) {
            const nowMs = this.clock.nowMonotonicMs();
            if (firstVisibleDeltaMs === undefined) {
              firstVisibleDeltaMs = nowMs;
            }
            lastVisibleDeltaMs = nowMs;
            visibleDeltaCount += 1;
            rawTextBuffer += ev.text;
            receivedBytes += ev.text.length;
            onStreamProgress(
              receivedBytes,
              rawTextBuffer.length,
              Math.max(0, firstVisibleDeltaMs - startMonotonicMs),
            );
          } else if (ev.type === "done") {
            sawDone = true;
            finishReason = ev.finishReason;
            if (ev.tokenCounts) {
              providerTokenCounts = ev.tokenCounts;
            }
          }
        }

        if (!sawDone) {
          const err: RunError = {
            code: "stream_protocol_error",
            phase: "stream",
            message: "Local runtime stream ended without done event.",
            retryable: true,
          };
          const output = buildRedactedOutput();
          return {
            attemptId,
            caseId: unit.caseDef.id,
            logicalRound: unit.logicalRound,
            attempt: attemptNumber,
            status: "failed",
            startedAt,
            completedAt: this.clock.nowIso(),
            inputSha256,
            ...(output !== undefined ? { output } : {}),
            error: err,
          };
        }
      } else if (
        resolvedRuntime.kind === "http" &&
        provider.kind !== "local_runtime" &&
        apiKeyMaterial !== undefined
      ) {
        const adapter = resolvedRuntime.adapter;
        const upstream = adapter.buildUpstreamRequest({
          provider,
          apiKey: apiKeyMaterial.value,
          messages: unit.caseDef.prompt,
          generation: unit.caseDef.generation,
        });

        const httpRequest: HttpRequest =
          provider.connection.mode === "cors_proxy"
            ? buildCorsProxyHttpRequest({
                config: provider.connection,
                upstream,
                upstreamKey: apiKeyMaterial,
                ...(proxyTokenMaterial !== undefined
                  ? { proxyToken: proxyTokenMaterial }
                  : {}),
                timeoutMs,
                ...(signal !== undefined ? { signal } : {}),
              })
            : {
                method: "POST",
                url: `${upstream.targetOrigin}${upstream.upstreamPath}`,
                headers: upstream.headers,
                body: JSON.stringify(upstream.body),
                timeoutMs,
                ...(signal !== undefined ? { signal } : {}),
              };

        const response = await this.transport.stream(httpRequest);
        streamingSupported = response.streamingSupported !== false;

        if (response.status < 200 || response.status >= 300) {
          const errorBody = await readStreamToText(response.body);
          const rawErr =
            provider.connection.mode === "cors_proxy"
              ? parseCorsProxyError(
                  response.status,
                  errorBody,
                  response.headers,
                  "request",
                )
              : adapter.parseHttpError(
                  response.status,
                  errorBody,
                  response.headers,
                );
          return {
            attemptId,
            caseId: unit.caseDef.id,
            logicalRound: unit.logicalRound,
            attempt: attemptNumber,
            status: "failed",
            startedAt,
            completedAt: this.clock.nowIso(),
            inputSha256,
            error: redactRunError(rawErr, resolvedSecrets),
          };
        }

        const utf8Decoder = new Utf8StreamDecoder();
        const sseParser = new SseStreamParser();
        const streamParser = adapter.createStreamParser();
        let streamError: RunError | undefined;
        let sawDone = false;

        const handleProviderEvents = (
          events: ReturnType<typeof streamParser.pushEvent>,
        ): boolean => {
          for (const ev of events) {
            if (ev.type === "visible_delta") {
              const nowMs = this.clock.nowMonotonicMs();
              if (firstVisibleDeltaMs === undefined) {
                firstVisibleDeltaMs = nowMs;
              }
              lastVisibleDeltaMs = nowMs;
              visibleDeltaCount += 1;
              rawTextBuffer += ev.text;
              onStreamProgress(
                receivedBytes,
                rawTextBuffer.length,
                streamingSupported
                  ? Math.max(0, firstVisibleDeltaMs - startMonotonicMs)
                  : undefined,
              );
            } else if (ev.type === "usage") {
              providerTokenCounts = ev.tokenCounts;
            } else if (ev.type === "done") {
              sawDone = true;
              if (ev.finishReason !== undefined) finishReason = ev.finishReason;
              if (ev.responseId !== undefined) providerResponseId = ev.responseId;
              if (ev.tokenCounts !== undefined) providerTokenCounts = ev.tokenCounts;
            } else if (ev.type === "error") {
              streamError = ev.error;
              return false;
            }
          }
          return true;
        };

        for await (const chunk of response.body) {
          if (signal?.isCancelled) {
            return {
              attemptId,
              caseId: unit.caseDef.id,
              logicalRound: unit.logicalRound,
              attempt: attemptNumber,
              status: "cancelled",
              startedAt,
              completedAt: this.clock.nowIso(),
              inputSha256,
              error: {
                code: "cancelled",
                phase: "stream",
                message: "Run cancelled during stream.",
                retryable: false,
              },
            };
          }
          receivedBytes += chunk.byteLength;
          const decoded = utf8Decoder.decode(chunk);
          const sseEvents = sseParser.push(decoded);
          for (const sseEvent of sseEvents) {
            if (!handleProviderEvents(streamParser.pushEvent(sseEvent))) {
              break;
            }
          }
          if (streamError) break;
        }

        if (!streamError) {
          const trailingDecoded = utf8Decoder.flush();
          const trailingEvents = [
            ...sseParser.push(trailingDecoded),
            ...sseParser.flush(),
          ];
          for (const sseEvent of trailingEvents) {
            if (!handleProviderEvents(streamParser.pushEvent(sseEvent))) {
              break;
            }
          }
        }

        if (!streamError) {
          handleProviderEvents(streamParser.finish());
        }

        if (streamError || !sawDone) {
          const finalErr = redactRunError(
            streamError ?? {
              code: "stream_protocol_error",
              phase: "stream",
              message: "Stream ended without a valid completion signal.",
              retryable: true,
            },
            resolvedSecrets,
          );
          const output = buildRedactedOutput();
          return {
            attemptId,
            caseId: unit.caseDef.id,
            logicalRound: unit.logicalRound,
            attempt: attemptNumber,
            status: "failed",
            startedAt,
            completedAt: this.clock.nowIso(),
            inputSha256,
            ...(output !== undefined ? { output } : {}),
            error: finalErr,
          };
        }
      }

      const endMonotonicMs = this.clock.nowMonotonicMs();
      let tokenCounts: TokenCounts = providerTokenCounts ?? {
        source: "unavailable",
        scope: "unknown",
        aggregateEligibility: "excluded_unknown",
      };

      // When a reasoning model explicitly reports separate reasoning_tokens alongside
      // completion_tokens and emitted visible content, derive exact visible-only output tokens
      // so throughput accurately reflects visible output speed without counting thinking tokens.
      if (
        tokenCounts.aggregateEligibility === "excluded_includes_reasoning" &&
        tokenCounts.output !== undefined &&
        tokenCounts.reasoning !== undefined &&
        tokenCounts.reasoning >= 0 &&
        tokenCounts.output > tokenCounts.reasoning &&
        rawTextBuffer.length > 0
      ) {
        tokenCounts = {
          ...tokenCounts,
          output: tokenCounts.output - tokenCounts.reasoning,
          scope: "visible_output",
          aggregateEligibility: "eligible_visible_output",
        };
      }

      if (
        (tokenCounts.output === undefined || tokenCounts.source === "unavailable") &&
        this.tokenCounter !== undefined &&
        rawTextBuffer.length > 0
      ) {
        tokenCounts = await this.tokenCounter.countOutputTokens(
          rawTextBuffer,
          plan.provider,
        );
      }

      const performance = computePerformanceSample({
        logicalRound: unit.logicalRound,
        attempt: attemptNumber,
        requestStartedAt: startedAt,
        startMonotonicMs,
        endMonotonicMs,
        ...(firstVisibleDeltaMs !== undefined ? { firstVisibleDeltaMs } : {}),
        ...(lastVisibleDeltaMs !== undefined ? { lastVisibleDeltaMs } : {}),
        visibleDeltaCount,
        tokenCounts,
        streamingSupported,
      });

      const output = buildRedactedOutput();

      return {
        attemptId,
        caseId: unit.caseDef.id,
        logicalRound: unit.logicalRound,
        attempt: attemptNumber,
        status: "succeeded",
        startedAt,
        completedAt: this.clock.nowIso(),
        inputSha256,
        ...(output !== undefined ? { output } : {}),
        performance,
        ...(unit.caseDef.kind === "performance"
          ? {
              evaluation: {
                mode: "skipped" as const,
                reason: "not_aiq_case" as const,
              },
            }
          : {}),
      };
    } catch (err) {
      const mapped = redactRunError(
        mapTransportExceptionToRunError(err, "stream"),
        resolvedSecrets,
      );
      const status = mapped.code === "cancelled" ? "cancelled" : "failed";
      const output = status === "failed" ? buildRedactedOutput() : undefined;
      return {
        attemptId,
        caseId: unit.caseDef.id,
        logicalRound: unit.logicalRound,
        attempt: attemptNumber,
        status,
        startedAt,
        completedAt: this.clock.nowIso(),
        inputSha256,
        ...(output !== undefined ? { output } : {}),
        error: mapped,
      };
    }
  }
}
