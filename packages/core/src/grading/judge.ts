import { mapTransportExceptionToRunError } from "../engine/errors";
import { redactText, toProviderSnapshot } from "../engine/redaction";
import type { CancellationToken } from "../ports/clock";
import type { SecretStorePort } from "../ports/secrets";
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
import type {
  GenerationParameters,
  JudgedAIQCase,
  JudgeRubric,
  PromptMessage,
} from "../types/benchmark";
import type { Provider, SecretMaterial } from "../types/provider";
import type {
  JudgeCriterionScore,
  JudgeEvaluationEvidence,
  RunError,
  SkippedEvaluationEvidence,
} from "../types/run";
import { extractJsonValue } from "./objective";

export interface JudgeDependencies {
  readonly transport: HttpTransport;
  readonly secretStore: SecretStorePort;
  readonly localRuntime?: LocalRuntimePort;
}

export interface JudgeCaseInput {
  readonly caseDef: JudgedAIQCase;
  readonly candidateOutputText: string;
  readonly judgeProvider: Provider;
  readonly judgeConsentGranted: boolean;
  readonly deps: JudgeDependencies;
  readonly signal?: CancellationToken;
  readonly extraSecretsToRedact?: readonly (SecretMaterial | string)[];
  /** Number of decimal places for pointsAwarded rounding (default: 4). */
  readonly roundingDecimals?: number;
}

export type JudgeCaseOutcome =
  | {
      readonly ok: true;
      readonly evidence: JudgeEvaluationEvidence | SkippedEvaluationEvidence;
    }
  | {
      readonly ok: false;
      readonly error: RunError;
    };

function roundHalfUpDecimal(value: number, decimals: number): number {
  const safeDecimals = Math.max(0, Math.min(10, Math.floor(decimals)));
  const factor = Math.pow(10, safeDecimals);
  const scaled = Number((value * factor).toPrecision(15));
  return Math.floor(scaled + 0.5) / factor;
}

function makeJudgeError(
  message: string,
  options: {
    readonly retryable?: boolean;
    readonly httpStatus?: number;
    readonly providerRequestId?: string;
    readonly causeCode?: string;
    readonly secrets?: readonly (SecretMaterial | string)[];
  } = {},
): RunError {
  const redactedMessage = redactText(message, options.secrets ?? []).text;
  return {
    code: "judge_failed",
    phase: "judge",
    message: redactedMessage,
    retryable: options.retryable ?? false,
    ...(options.httpStatus !== undefined
      ? { httpStatus: options.httpStatus }
      : {}),
    ...(options.providerRequestId !== undefined
      ? { providerRequestId: options.providerRequestId }
      : {}),
    ...(options.causeCode !== undefined ? { causeCode: options.causeCode } : {}),
  };
}

/**
 * Builds the deterministic structured-JSON evaluation prompt for LLM-as-a-Judge.
 */
export function buildJudgePrompt(
  caseDef: JudgedAIQCase,
  candidateOutputText: string,
): readonly PromptMessage[] {
  const rubric = caseDef.evaluation.rubric;
  const criteriaSpec = rubric.criteria
    .map((c) => {
      const anchorLines = Object.entries(c.anchors)
        .map(([scoreKey, desc]) => `    - ${scoreKey}: ${desc}`)
        .join("\n");
      return (
        `- criterionId: "${c.id}" (${c.title})\n` +
        `  description: ${c.description}\n` +
        `  scoreRange: [${c.minScore}, ${c.maxScore}], weight: ${c.weight}\n` +
        (anchorLines.length > 0 ? `  anchors:\n${anchorLines}` : "")
      );
    })
    .join("\n");

  const originalPrompt = caseDef.prompt
    .map((m) => `[${m.role}]: ${m.content}`)
    .join("\n");

  const systemMessage: PromptMessage = {
    role: "system",
    content:
      "You are an impartial, deterministic benchmark judge. " +
      "Evaluate the candidate model response strictly against the provided rubric. " +
      "Return ONLY a single valid JSON object with no markdown or extra text using this exact schema:\n" +
      '{"criteria":[{"criterionId":"string","score":number,"evidence":["string"]}],"rationale":"string"}\n' +
      "Every criterion in the rubric must appear exactly once with a numeric score within [minScore, maxScore].",
  };

  const userMessage: PromptMessage = {
    role: "user",
    content:
      `Rubric Version: ${rubric.version}\n` +
      `Instructions: ${rubric.instructions}\n` +
      `Require Evidence: ${rubric.requireEvidence ? 'yes (every criterion MUST include at least one non-empty string in "evidence" — quote the response or briefly state what was missing, NEVER return an empty array [])' : "optional"}\n\n` +
      `Criteria:\n${criteriaSpec}\n\n` +
      `Original Benchmark Prompt:\n${originalPrompt}\n\n` +
      `Candidate Model Output:\n${candidateOutputText}`,
  };

  return [systemMessage, userMessage];
}

interface ParsedJudgePayload {
  readonly criteria: readonly JudgeCriterionScore[];
  readonly rationale: string;
}

function stripInlineThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extracts the Judge JSON object robustly even when local/thinking models emit
 * `<think>...</think>` tags or prose containing bracketed ranges like `[0, 5]`
 * before the final JSON object.
 */
function extractJudgeJsonObject(
  rawJudgeText: string,
):
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string } {
  const cleaned = stripInlineThinkBlocks(rawJudgeText);
  if (cleaned.length === 0) {
    return { ok: false, reason: "Judge response did not contain valid JSON." };
  }

  // 1. Direct JSON parse when the entire response is JSON
  try {
    const direct: unknown = JSON.parse(cleaned);
    if (isPlainObject(direct)) {
      return { ok: true, value: direct };
    }
    return { ok: false, reason: "Judge JSON root must be an object." };
  } catch {
    // Continue to fenced-block and balanced-object scanning
  }

  const objectCandidates: Record<string, unknown>[] = [];

  // 2. Scan fenced code blocks for JSON objects
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const match of cleaned.matchAll(fenceRegex)) {
    const candidate = match[1]?.trim();
    if (!candidate) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isPlainObject(parsed)) {
        objectCandidates.push(parsed);
      }
    } catch {
      // Ignore invalid fenced block
    }
  }

  // 3. Scan balanced top-level `{ ... }` blocks (skipping prose `[0, 5]` arrays)
  for (let start = 0; start < cleaned.length; start += 1) {
    if (cleaned[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let end = start; end < cleaned.length; end += 1) {
      const ch = cleaned[end]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const slice = cleaned.slice(start, end + 1);
          try {
            const parsed: unknown = JSON.parse(slice);
            if (isPlainObject(parsed)) {
              objectCandidates.push(parsed);
              start = end;
            }
          } catch {
            // Try next opening brace
          }
          break;
        }
      }
    }
  }

  if (objectCandidates.length > 0) {
    // Prefer the last object containing a `criteria` key (final rubric verdict)
    for (let i = objectCandidates.length - 1; i >= 0; i -= 1) {
      const obj = objectCandidates[i]!;
      if ("criteria" in obj) {
        return { ok: true, value: obj };
      }
    }
    return { ok: true, value: objectCandidates[objectCandidates.length - 1]! };
  }

  const fallback = extractJsonValue(cleaned);
  if (fallback.ok) {
    if (isPlainObject(fallback.value)) {
      return { ok: true, value: fallback.value };
    }
    return { ok: false, reason: "Judge JSON root must be an object." };
  }

  return { ok: false, reason: "Judge response did not contain valid JSON." };
}

/**
 * Parses and validates the Judge model's JSON response against the rubric.
 */
export function parseJudgeResponse(
  rawJudgeText: string,
  rubric: JudgeRubric,
):
  | { readonly ok: true; readonly payload: ParsedJudgePayload }
  | { readonly ok: false; readonly reason: string } {
  const extracted = extractJudgeJsonObject(rawJudgeText);
  if (!extracted.ok) {
    return { ok: false, reason: extracted.reason };
  }

  const record = extracted.value;
  const rawCriteria = record["criteria"];
  const rawRationale = record["rationale"];

  if (!Array.isArray(rawCriteria)) {
    return { ok: false, reason: "Judge JSON missing 'criteria' array." };
  }
  if (typeof rawRationale !== "string" || rawRationale.trim().length === 0) {
    return {
      ok: false,
      reason: "Judge JSON missing non-empty 'rationale' string.",
    };
  }

  const byId = new Map<string, Record<string, unknown>>();
  for (const item of rawCriteria) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return { ok: false, reason: "Each judge criterion entry must be an object." };
    }
    const entry = item as Record<string, unknown>;
    const id = entry["criterionId"];
    if (typeof id !== "string" || id.length === 0) {
      return { ok: false, reason: "Judge criterion entry missing 'criterionId'." };
    }
    if (byId.has(id)) {
      return { ok: false, reason: `Duplicate judge criterionId "${id}".` };
    }
    byId.set(id, entry);
  }

  const criteriaScores: JudgeCriterionScore[] = [];
  for (const rubricCriterion of rubric.criteria) {
    const entry = byId.get(rubricCriterion.id);
    if (!entry) {
      return {
        ok: false,
        reason: `Judge JSON missing required criterion "${rubricCriterion.id}".`,
      };
    }

    const score = entry["score"];
    if (typeof score !== "number" || !Number.isFinite(score)) {
      return {
        ok: false,
        reason: `Judge criterion "${rubricCriterion.id}" has non-numeric score.`,
      };
    }

    if (score < rubricCriterion.minScore || score > rubricCriterion.maxScore) {
      return {
        ok: false,
        reason: `Judge criterion "${rubricCriterion.id}" score ${score} is outside [${rubricCriterion.minScore}, ${rubricCriterion.maxScore}].`,
      };
    }

    const rawEvidence = entry["evidence"];
    let evidenceList: string[] = [];
    if (rawEvidence !== undefined) {
      if (
        !Array.isArray(rawEvidence) ||
        !rawEvidence.every((e) => typeof e === "string")
      ) {
        return {
          ok: false,
          reason: `Judge criterion "${rubricCriterion.id}" evidence must be an array of strings.`,
        };
      }
      evidenceList = rawEvidence.map((e) => e.trim()).filter((e) => e.length > 0);
    }

    if (rubric.requireEvidence && evidenceList.length === 0) {
      return {
        ok: false,
        reason: `Judge criterion "${rubricCriterion.id}" requires non-empty evidence.`,
      };
    }

    criteriaScores.push({
      criterionId: rubricCriterion.id,
      score,
      minScore: rubricCriterion.minScore,
      maxScore: rubricCriterion.maxScore,
      evidence: evidenceList,
    });
  }

  return {
    ok: true,
    payload: {
      criteria: criteriaScores,
      rationale: rawRationale.trim(),
    },
  };
}

/**
 * Computes weighted Judge points per docs/ARCHITECTURE.md §2.1:
 * normalizedCriterion = (score - minScore) / (maxScore - minScore)
 * pointsAwarded = rubric.maxPoints * sum(weight * normalizedCriterion) / sum(weight)
 */
export function computeJudgePointsAwarded(
  rubric: JudgeRubric,
  criteriaScores: readonly JudgeCriterionScore[],
  roundingDecimals = 4,
): number {
  const scoreMap = new Map<string, JudgeCriterionScore>();
  for (const cs of criteriaScores) {
    scoreMap.set(cs.criterionId, cs);
  }

  let weightedSum = 0;
  let totalWeight = 0;

  for (const criterion of rubric.criteria) {
    if (criterion.weight < 0 || criterion.maxScore <= criterion.minScore) {
      throw new Error(
        `Invalid rubric criterion "${criterion.id}" weight or score range.`,
      );
    }
    const scored = scoreMap.get(criterion.id);
    if (!scored) {
      throw new Error(`Missing score for rubric criterion "${criterion.id}".`);
    }
    const normalized =
      (scored.score - criterion.minScore) /
      (criterion.maxScore - criterion.minScore);
    weightedSum += criterion.weight * normalized;
    totalWeight += criterion.weight;
  }

  if (totalWeight <= 0) {
    throw new Error("Rubric total criterion weight must be greater than 0.");
  }

  const rawPoints = rubric.maxPoints * (weightedSum / totalWeight);
  return roundHalfUpDecimal(rawPoints, roundingDecimals);
}

async function readStreamToText(
  body: AsyncIterable<Uint8Array>,
): Promise<string> {
  const decoder = new Utf8StreamDecoder();
  let text = "";
  for await (const chunk of body) {
    text += decoder.decode(chunk);
  }
  text += decoder.flush();
  return text;
}

/**
 * Executes LLM-as-a-Judge evaluation for a JudgedAIQCase.
 * - Enforces explicit judgeConsentGranted === true before touching secrets or network.
 * - Forces temperature: 0 and structured JSON output.
 * - Computes weighted score, SHA-256 of raw judge response, and redacts rationale & evidence.
 * - Returns structured RunError { code: "judge_failed" } on failure (never guesses or assigns 0).
 */
export async function evaluateWithJudge(
  input: JudgeCaseInput,
): Promise<JudgeCaseOutcome> {
  // Hard consent gate: never resolve secrets or dispatch any request without consent.
  if (input.judgeConsentGranted !== true) {
    return {
      ok: true,
      evidence: {
        mode: "skipped",
        reason: "judge_consent_missing",
      },
    };
  }

  const rubric = input.caseDef.evaluation.rubric;
  const messages = buildJudgePrompt(input.caseDef, input.candidateOutputText);
  const judgeGeneration: GenerationParameters = {
    temperature: 0,
    maxOutputTokens: 4096,
    responseFormat: "json_object",
  };

  const resolvedSecrets: (SecretMaterial | string)[] = [
    ...(input.extraSecretsToRedact ?? []),
  ];

  const runtime = resolveProviderRuntime(
    input.judgeProvider,
    input.deps.localRuntime,
    "judge",
  );
  if (runtime.kind === "unavailable") {
    return {
      ok: false,
      error: makeJudgeError(runtime.error.message, {
        retryable: false,
        ...(runtime.error.causeCode !== undefined
          ? { causeCode: runtime.error.causeCode }
          : {}),
        secrets: resolvedSecrets,
      }),
    };
  }

  let rawJudgeText = "";

  if (runtime.kind === "local") {
    const localProvider = input.judgeProvider;
    if (localProvider.kind !== "local_runtime") {
      return {
        ok: false,
        error: makeJudgeError("Mismatched local runtime provider.", {
          causeCode: "invalid_provider",
          secrets: resolvedSecrets,
        }),
      };
    }
    try {
      let sawDone = false;
      for await (const event of runtime.runtime.stream({
        provider: localProvider,
        messages,
        generation: judgeGeneration,
        timeoutMs: localProvider.requestTimeoutMs,
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      })) {
        if (event.type === "text_delta") {
          rawJudgeText += event.text;
        } else if (event.type === "done") {
          sawDone = true;
        }
      }
      if (!sawDone) {
        return {
          ok: false,
          error: makeJudgeError(
            "Local judge runtime stream ended without completion event.",
            {
              retryable: true,
              causeCode: "stream_protocol_error",
              secrets: resolvedSecrets,
            },
          ),
        };
      }
    } catch (err: unknown) {
      const mapped = mapTransportExceptionToRunError(err, "judge");
      return {
        ok: false,
        error: makeJudgeError(mapped.message, {
          retryable: mapped.retryable,
          causeCode: mapped.code,
          secrets: resolvedSecrets,
        }),
      };
    }
  } else {
    const httpProvider = input.judgeProvider;
    if (httpProvider.kind === "local_runtime") {
      return {
        ok: false,
        error: makeJudgeError("Mismatched HTTP judge provider.", {
          causeCode: "invalid_provider",
          secrets: resolvedSecrets,
        }),
      };
    }

    const upstreamSecret = await input.deps.secretStore.resolve(
      httpProvider.secretRef,
    );
    if (!upstreamSecret || upstreamSecret.value.length === 0) {
      return {
        ok: false,
        error: makeJudgeError("Judge provider secret could not be resolved.", {
          retryable: false,
          causeCode: "authentication_failed",
          secrets: resolvedSecrets,
        }),
      };
    }
    resolvedSecrets.push(upstreamSecret);

    let proxyToken: SecretMaterial | undefined;
    if (
      httpProvider.connection.mode === "cors_proxy" &&
      httpProvider.connection.proxyTokenRef !== undefined
    ) {
      const resolvedProxy = await input.deps.secretStore.resolve(
        httpProvider.connection.proxyTokenRef,
      );
      if (!resolvedProxy || resolvedProxy.value.length === 0) {
        return {
          ok: false,
          error: makeJudgeError("Judge CORS proxy token could not be resolved.", {
            retryable: false,
            causeCode: "authentication_failed",
            secrets: resolvedSecrets,
          }),
        };
      }
      proxyToken = resolvedProxy;
      resolvedSecrets.push(resolvedProxy);
    }

    const upstream = runtime.adapter.buildUpstreamRequest({
      provider: httpProvider,
      apiKey: upstreamSecret.value,
      messages,
      generation: judgeGeneration,
    });

    const httpRequest: HttpRequest =
      httpProvider.connection.mode === "cors_proxy"
        ? buildCorsProxyHttpRequest({
            config: httpProvider.connection,
            upstream,
            upstreamKey: upstreamSecret,
            ...(proxyToken !== undefined ? { proxyToken } : {}),
            timeoutMs: httpProvider.requestTimeoutMs,
            ...(input.signal !== undefined ? { signal: input.signal } : {}),
          })
        : {
            method: "POST",
            url: `${upstream.targetOrigin}${upstream.upstreamPath}`,
            headers: upstream.headers,
            body: JSON.stringify(upstream.body),
            timeoutMs: httpProvider.requestTimeoutMs,
            ...(input.signal !== undefined ? { signal: input.signal } : {}),
          };

    try {
      const response = await input.deps.transport.stream(httpRequest);
      if (response.status < 200 || response.status >= 300) {
        const errBody = await readStreamToText(response.body);
        const providerErr =
          httpProvider.connection.mode === "cors_proxy"
            ? parseCorsProxyError(
                response.status,
                errBody,
                response.headers,
                "judge",
              )
            : runtime.adapter.parseHttpError(
                response.status,
                errBody,
                response.headers,
              );
        return {
          ok: false,
          error: makeJudgeError(providerErr.message, {
            retryable: providerErr.retryable,
            ...(providerErr.httpStatus !== undefined
              ? { httpStatus: providerErr.httpStatus }
              : {}),
            ...(providerErr.providerRequestId !== undefined
              ? { providerRequestId: providerErr.providerRequestId }
              : {}),
            causeCode: providerErr.code,
            secrets: resolvedSecrets,
          }),
        };
      }

      const utf8 = new Utf8StreamDecoder();
      const sse = new SseStreamParser();
      const parser = runtime.adapter.createStreamParser();
      let sawDone = false;

      for await (const chunk of response.body) {
        const decoded = utf8.decode(chunk);
        const sseEvents = sse.push(decoded);
        for (const sseEvent of sseEvents) {
          const parsedEvents = parser.pushEvent(sseEvent);
          for (const pe of parsedEvents) {
            if (pe.type === "visible_delta") {
              rawJudgeText += pe.text;
            } else if (pe.type === "done") {
              sawDone = true;
            } else if (pe.type === "error") {
              return {
                ok: false,
                error: makeJudgeError(pe.error.message, {
                  retryable: pe.error.retryable,
                  causeCode: pe.error.code,
                  secrets: resolvedSecrets,
                }),
              };
            }
          }
        }
      }

      const trailingText = utf8.flush();
      const trailingSse = [
        ...(trailingText.length > 0 ? sse.push(trailingText) : []),
        ...sse.flush(),
      ];
      for (const sseEvent of trailingSse) {
        for (const pe of parser.pushEvent(sseEvent)) {
          if (pe.type === "visible_delta") {
            rawJudgeText += pe.text;
          } else if (pe.type === "done") {
            sawDone = true;
          } else if (pe.type === "error") {
            return {
              ok: false,
              error: makeJudgeError(pe.error.message, {
                retryable: pe.error.retryable,
                causeCode: pe.error.code,
                secrets: resolvedSecrets,
              }),
            };
          }
        }
      }

      for (const pe of parser.finish()) {
        if (pe.type === "visible_delta") {
          rawJudgeText += pe.text;
        } else if (pe.type === "done") {
          sawDone = true;
        } else if (pe.type === "error") {
          return {
            ok: false,
            error: makeJudgeError(pe.error.message, {
              retryable: pe.error.retryable,
              causeCode: pe.error.code,
              secrets: resolvedSecrets,
            }),
          };
        }
      }

      if (!sawDone) {
        return {
          ok: false,
          error: makeJudgeError(
            "Judge stream terminated without protocol completion signal.",
            {
              retryable: true,
              causeCode: "stream_protocol_error",
              secrets: resolvedSecrets,
            },
          ),
        };
      }
    } catch (err: unknown) {
      const mapped = mapTransportExceptionToRunError(err, "judge");
      return {
        ok: false,
        error: makeJudgeError(mapped.message, {
          retryable: mapped.retryable,
          causeCode: mapped.code,
          secrets: resolvedSecrets,
        }),
      };
    }
  }

  const rawJudgeOutputSha256 = sha256Hex(rawJudgeText);
  const parsed = parseJudgeResponse(rawJudgeText, rubric);
  if (!parsed.ok) {
    return {
      ok: false,
      error: makeJudgeError(parsed.reason, {
        retryable: false,
        causeCode: "invalid_judge_json",
        secrets: resolvedSecrets,
      }),
    };
  }

  let pointsAwarded: number;
  try {
    pointsAwarded = computeJudgePointsAwarded(
      rubric,
      parsed.payload.criteria,
      input.roundingDecimals ?? 4,
    );
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "Failed to compute judge score.";
    return {
      ok: false,
      error: makeJudgeError(msg, {
        retryable: false,
        causeCode: "invalid_rubric",
        secrets: resolvedSecrets,
      }),
    };
  }

  const redactedCriteria: JudgeCriterionScore[] = parsed.payload.criteria.map(
    (item) => ({
      criterionId: item.criterionId,
      score: item.score,
      minScore: item.minScore,
      maxScore: item.maxScore,
      evidence: item.evidence.map(
        (ev) => redactText(ev, resolvedSecrets).text,
      ),
    }),
  );

  const redactedRationale = redactText(
    parsed.payload.rationale,
    resolvedSecrets,
  ).text;

  const evidence: JudgeEvaluationEvidence = {
    mode: "llm_judge",
    pointsAwarded,
    maxPoints: rubric.maxPoints,
    rubricVersion: rubric.version,
    judge: toProviderSnapshot(input.judgeProvider),
    criteria: redactedCriteria,
    rationale: redactedRationale,
    rawJudgeOutputSha256,
  };

  return { ok: true, evidence };
}
