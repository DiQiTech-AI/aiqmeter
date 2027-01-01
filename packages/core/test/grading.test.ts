import { describe, expect, it, vi } from "vitest";
import {
  encodeUtf8,
  evaluateWithJudge,
  gradeAttempt,
  regradeAttempts,
  sha256Hex,
  verifyObjectiveResponse,
  type AttemptId,
  type CaseAttemptResult,
  type CaseId,
  type CloudProvider,
  type HttpRequest,
  type HttpStreamResponse,
  type HttpTransport,
  type IsoDateTime,
  type JudgedAIQCase,
  type ObjectiveAIQCase,
  type ProviderId,
  type SecretRef,
  type SecretStorePort,
  type Sha256,
} from "../src/index";

function makeOpenAIStream(chunks: readonly string[]): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const text of chunks) {
        const line = `data: ${JSON.stringify({
          id: "chatcmpl-judge-1",
          choices: [{ delta: { content: text }, finish_reason: null }],
        })}\n\n`;
        yield encodeUtf8(line);
      }
      yield encodeUtf8(
        `data: ${JSON.stringify({
          id: "chatcmpl-judge-1",
          choices: [{ delta: {}, finish_reason: "stop" }],
        })}\n\n`,
      );
      yield encodeUtf8("data: [DONE]\n\n");
    },
  };
}

const JUDGE_PROVIDER: CloudProvider = {
  kind: "cloud",
  vendor: "openai",
  id: "judge-openai" as ProviderId,
  displayName: "Judge GPT",
  model: "gpt-4.1-mini",
  secretRef: "sec-judge" as SecretRef,
  connection: { mode: "direct" },
  requestTimeoutMs: 15000,
};

const SAMPLE_JUDGED_CASE: JudgedAIQCase = {
  id: "judge-case-1" as CaseId,
  version: 1,
  kind: "aiq",
  dimension: "logic_reasoning",
  title: "Causal Analysis",
  prompt: [{ role: "user", content: "Explain correlation vs causation." }],
  generation: { temperature: 0, maxOutputTokens: 256 },
  tags: ["logic"],
  timeoutMs: 30000,
  evaluation: {
    mode: "llm_judge",
    judgeProviderId: JUDGE_PROVIDER.id,
    rubric: {
      version: "rubric-v1",
      instructions: "Score accuracy and clarity.",
      requireEvidence: true,
      maxPoints: 10,
      criteria: [
        {
          id: "accuracy",
          title: "Accuracy",
          description: "Correct explanation",
          weight: 0.6,
          minScore: 0,
          maxScore: 5,
          anchors: { "0": "Wrong", "5": "Exact" },
        },
        {
          id: "clarity",
          title: "Clarity",
          description: "Clear structure",
          weight: 0.4,
          minScore: 1,
          maxScore: 5,
          anchors: { "1": "Confusing", "5": "Crystal clear" },
        },
      ],
    },
  },
};

function makeAttempt(
  caseId: CaseId,
  text: string,
  overrides: Partial<CaseAttemptResult> = {},
): CaseAttemptResult {
  return {
    attemptId: "att-1" as AttemptId,
    caseId,
    logicalRound: 1,
    attempt: 1,
    status: "succeeded",
    startedAt: "2026-12-27T10:00:00.000Z" as IsoDateTime,
    completedAt: "2026-12-27T10:00:01.000Z" as IsoDateTime,
    inputSha256: sha256Hex("prompt"),
    output: {
      text,
      finishReason: "stop",
      truncatedForStorage: false,
      sha256: sha256Hex(text),
      redaction: { ruleVersion: "redaction-v1.0.0", applied: false, matchCount: 0 },
    },
    ...overrides,
  };
}

describe("grading: objective verifiers", () => {
  it("handles exact_text with trim, caseSensitive, and multiple candidates", async () => {
    const pass = await verifyObjectiveResponse(
      {
        kind: "exact_text",
        expected: ["R-S-Q-P", "R,S,Q,P"],
        trim: true,
        caseSensitive: false,
      },
      "  r-s-q-p \n",
      10,
    );
    expect(pass.passed).toBe(true);
    expect(pass.pointsAwarded).toBe(10);

    const failCase = await verifyObjectiveResponse(
      {
        kind: "exact_text",
        expected: ["R-S-Q-P"],
        trim: true,
        caseSensitive: true,
      },
      "r-s-q-p",
      10,
    );
    expect(failCase.passed).toBe(false);
    expect(failCase.pointsAwarded).toBe(0);
  });

  it("handles regex safely and rejects ReDoS patterns", async () => {
    const pass = await verifyObjectiveResponse(
      { kind: "regex", pattern: "^OK:200 \\| RATE_LIMIT:429$" },
      "OK:200 | RATE_LIMIT:429",
      10,
    );
    expect(pass.passed).toBe(true);
    expect(pass.pointsAwarded).toBe(10);

    const passWithLeadingNewlines = await verifyObjectiveResponse(
      { kind: "regex", pattern: "^OK:200 \\| RATE_LIMIT:429$" },
      "\n\nOK:200 | RATE_LIMIT:429\n",
      10,
    );
    expect(passWithLeadingNewlines.passed).toBe(true);
    expect(passWithLeadingNewlines.pointsAwarded).toBe(10);

    const unsafe = await verifyObjectiveResponse(
      { kind: "regex", pattern: "(a+)+$" },
      "aaaaaa",
      10,
    );
    expect(unsafe.passed).toBe(false);
    expect(unsafe.pointsAwarded).toBe(0);
    expect(unsafe.explanation).toContain("unsafe");
  });

  it("handles numeric extraction with absolute and relative tolerance", async () => {
    const exact = await verifyObjectiveResponse(
      { kind: "numeric", expected: 170, absoluteTolerance: 0 },
      "First x = 15. Then y = 225 - 60 + 5. Final Answer: 170",
      10,
    );
    expect(exact.passed).toBe(true);
    expect(exact.extractedValue).toBe(170);

    const tolPass = await verifyObjectiveResponse(
      {
        kind: "numeric",
        expected: 0.3265,
        absoluteTolerance: 0.001,
        relativeTolerance: 0.01,
      },
      "Using Bayes theorem, we get \\boxed{19/58}.",
      10,
    );
    expect(tolPass.passed).toBe(true);

    const commaNum = await verifyObjectiveResponse(
      { kind: "numeric", expected: 299792458, absoluteTolerance: 0 },
      "The exact speed is 299,792,458 m/s.",
      10,
    );
    expect(commaNum.passed).toBe(true);
    expect(commaNum.extractedValue).toBe(299792458);

    const noNumber = await verifyObjectiveResponse(
      { kind: "numeric", expected: 42, absoluteTolerance: 0 },
      "No numbers here at all.",
      10,
    );
    expect(noNumber.passed).toBe(false);
    expect(noNumber.pointsAwarded).toBe(0);
  });

  it("handles json_deep_equal with fenced blocks and ignoredJsonPointers", async () => {
    const res = await verifyObjectiveResponse(
      {
        kind: "json_deep_equal",
        expected: {
          service: "aiqmeter",
          meta: { timestamp: "ignored-value", version: 1 },
          features: ["ttft", "aiq"],
        },
        ignoredJsonPointers: ["/meta/timestamp"],
      },
      'Here is the output:\n```json\n{"service":"aiqmeter","meta":{"timestamp":"2026-12-27","version":1},"features":["ttft","aiq"]}\n```',
      10,
    );
    expect(res.passed).toBe(true);
    expect(res.pointsAwarded).toBe(10);

    const mismatch = await verifyObjectiveResponse(
      {
        kind: "json_deep_equal",
        expected: { a: 1, b: [1, 2] },
      },
      '{"a":1,"b":[1,3]}',
      10,
    );
    expect(mismatch.passed).toBe(false);
    expect(mismatch.explanation).toContain("/b/1");
  });

  it("handles multiple_choice extraction robustly", async () => {
    const explicit = await verifyObjectiveResponse(
      { kind: "multiple_choice", acceptedOptionIds: ["B"] },
      "Option A is converse fallacy. Therefore, Answer: **B**.",
      10,
    );
    expect(explicit.passed).toBe(true);
    expect(explicit.extractedValue).toBe("B");

    const standalone = await verifyObjectiveResponse(
      { kind: "multiple_choice", acceptedOptionIds: ["C"] },
      "(c)",
      10,
    );
    expect(standalone.passed).toBe(true);
    expect(standalone.extractedValue).toBe("C");

    const wrong = await verifyObjectiveResponse(
      { kind: "multiple_choice", acceptedOptionIds: ["B"] },
      "Final Answer: D",
      10,
    );
    expect(wrong.passed).toBe(false);
    expect(wrong.pointsAwarded).toBe(0);
  });

  it("handles code_tests without faking pass when runner is omitted, and delegates when injected", async () => {
    const noRunner = await verifyObjectiveResponse(
      {
        kind: "code_tests",
        harnessId: "ts-vitest-v1",
        language: "typescript",
        timeoutMs: 5000,
      },
      "export const add = (a: number, b: number) => a + b;",
      10,
    );
    expect(noRunner.passed).toBe(false);
    expect(noRunner.pointsAwarded).toBe(0);
    expect(noRunner.explanation).toContain("not configured");

    const withRunner = await verifyObjectiveResponse(
      {
        kind: "code_tests",
        harnessId: "ts-vitest-v1",
        language: "typescript",
        timeoutMs: 5000,
      },
      "export const add = (a: number, b: number) => a + b;",
      10,
      {
        codeTestRunner: {
          run: () => ({
            passed: true,
            explanation: "All 5 unit tests passed.",
            extractedValue: { passedTests: 5 },
          }),
        },
      },
    );
    expect(withRunner.passed).toBe(true);
    expect(withRunner.pointsAwarded).toBe(10);

    const throwingRunner = await verifyObjectiveResponse(
      {
        kind: "code_tests",
        harnessId: "ts-vitest-v1",
        language: "typescript",
        timeoutMs: 5000,
      },
      "broken code",
      10,
      {
        codeTestRunner: {
          run: () => {
            throw new Error("Sandbox OOM");
          },
        },
      },
    );
    expect(throwingRunner.passed).toBe(false);
    expect(throwingRunner.explanation).toContain("Sandbox OOM");
  });

  it("covers additional objective edge cases (embedded JSON, last-line choice, numeric failures)", async () => {
    const embeddedJson = await verifyObjectiveResponse(
      {
        kind: "json_deep_equal",
        expected: { ok: true, items: [1, 2] },
      },
      'Result object is {"ok": true, "items": [1, 2]} thanks!',
      10,
    );
    expect(embeddedJson.passed).toBe(true);

    const badJson = await verifyObjectiveResponse(
      { kind: "json_deep_equal", expected: { a: 1 } },
      "not json at all",
      10,
    );
    expect(badJson.passed).toBe(false);

    const arrLenMismatch = await verifyObjectiveResponse(
      { kind: "json_deep_equal", expected: [1, 2] },
      "[1]",
      10,
    );
    expect(arrLenMismatch.passed).toBe(false);

    const missingKey = await verifyObjectiveResponse(
      { kind: "json_deep_equal", expected: { a: 1, b: 2 } },
      '{"a":1}',
      10,
    );
    expect(missingKey.passed).toBe(false);

    const lastLineChoice = await verifyObjectiveResponse(
      { kind: "multiple_choice", acceptedOptionIds: ["D"] },
      "Let us analyze each option carefully.\nD) Correct conclusion",
      10,
    );
    expect(lastLineChoice.passed).toBe(true);

    const emptyChoice = await verifyObjectiveResponse(
      { kind: "multiple_choice", acceptedOptionIds: ["A"] },
      "   ",
      10,
    );
    expect(emptyChoice.passed).toBe(false);

    const sciNumFail = await verifyObjectiveResponse(
      { kind: "numeric", expected: 100, absoluteTolerance: 0.5 },
      "1.5e2",
      10,
    );
    expect(sciNumFail.passed).toBe(false);
    expect(sciNumFail.extractedValue).toBe(150);
  });
});

describe("grading: LLM-as-a-Judge", () => {
  it("skips without making any secret or network calls when judgeConsentGranted is false", async () => {
    const resolveSpy = vi.fn(async () => ({
      ref: JUDGE_PROVIDER.secretRef,
      value: "sk-judge-secret-12345678",
    }));
    const streamSpy = vi.fn();

    const outcome = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Correlation does not imply causation.",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: false,
      deps: {
        secretStore: { resolve: resolveSpy },
        transport: { stream: streamSpy },
      },
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.evidence).toEqual({
        mode: "skipped",
        reason: "judge_consent_missing",
      });
    }
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(streamSpy).not.toHaveBeenCalled();
  });

  it("forces temperature 0, computes weighted score, saves sha256, and redacts secrets", async () => {
    let capturedRequest: HttpRequest | undefined;
    const judgeSecret = "sk-judge-supersecret-99999";

    const judgeJson = JSON.stringify({
      criteria: [
        {
          criterionId: "accuracy",
          score: 4, // (4-0)/(5-0) = 0.8 * 0.6 = 0.48
          evidence: [`Mentions reverse causality with token ${judgeSecret}`],
        },
        {
          criterionId: "clarity",
          score: 3, // (3-1)/(5-1) = 0.5 * 0.4 = 0.20
          evidence: ["Clear numbered explanation"],
        },
      ],
      rationale: `Solid answer; echoed key ${judgeSecret} must be scrubbed.`,
    });

    const transport: HttpTransport = {
      async stream(req: HttpRequest): Promise<HttpStreamResponse> {
        capturedRequest = req;
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: makeOpenAIStream([judgeJson.slice(0, 40), judgeJson.slice(40)]),
        };
      },
    };
    const secretStore: SecretStorePort = {
      async resolve(ref) {
        return { ref, value: judgeSecret };
      },
    };

    const outcome = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Reverse causality explains the alert correlation.",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: { transport, secretStore },
    });

    expect(capturedRequest).toBeDefined();
    const sentBody = JSON.parse(capturedRequest!.body!) as Record<string, unknown>;
    expect(sentBody["temperature"]).toBe(0);

    expect(outcome.ok).toBe(true);
    if (outcome.ok && outcome.evidence.mode === "llm_judge") {
      // (0.48 + 0.20) * 10 = 6.8
      expect(outcome.evidence.pointsAwarded).toBe(6.8);
      expect(outcome.evidence.maxPoints).toBe(10);
      expect(outcome.evidence.rawJudgeOutputSha256).toBe(sha256Hex(judgeJson));
      expect(outcome.evidence.rationale).not.toContain(judgeSecret);
      expect(outcome.evidence.rationale).toContain("[REDACTED]");
      expect(outcome.evidence.criteria[0]!.evidence[0]).not.toContain(judgeSecret);
      expect(outcome.evidence.judge.id).toBe(JUDGE_PROVIDER.id);
    }
  });

  it("returns RunError { code: 'judge_failed' } on invalid JSON or HTTP failure without assigning 0", async () => {
    const secretStore: SecretStorePort = {
      async resolve(ref) {
        return { ref, value: "sk-judge-secret-12345678" };
      },
    };

    const badJsonTransport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: makeOpenAIStream(["Not valid JSON at all"]),
        };
      },
    };

    const badJsonRes = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Some response",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: { transport: badJsonTransport, secretStore },
    });
    expect(badJsonRes.ok).toBe(false);
    if (!badJsonRes.ok) {
      expect(badJsonRes.error.code).toBe("judge_failed");
      expect(badJsonRes.error.phase).toBe("judge");
    }

    // Reasoning judge prose with bracketed ranges like [0, 5] or <think> tags before JSON object
    const proseWrappedTransport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: makeOpenAIStream([
            '<think>Scoring range is [0, 5] for each criterion.</think>\n',
            'Evaluation on scale [0, 5]:\n{"criteria":[{"criterionId":"accuracy","score":5,"evidence":["Exact"]},{"criterionId":"clarity","score":4,"evidence":["Clear"]}],"rationale":"Strong response."}',
          ]),
        };
      },
    };
    const proseWrappedRes = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Some response",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: { transport: proseWrappedTransport, secretStore },
    });
    expect(proseWrappedRes.ok).toBe(true);
    if (proseWrappedRes.ok && proseWrappedRes.evidence.mode === "llm_judge") {
      expect(proseWrappedRes.evidence.pointsAwarded).toBe(9);
    }

    const httpFailTransport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 503,
          headers: {},
          body: {
            async *[Symbol.asyncIterator]() {
              yield encodeUtf8('{"error":{"message":"Service unavailable"}}');
            },
          },
        };
      },
    };

    const httpFailRes = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Some response",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: { transport: httpFailTransport, secretStore },
    });
    expect(httpFailRes.ok).toBe(false);
    if (!httpFailRes.ok) {
      expect(httpFailRes.error.code).toBe("judge_failed");
      expect(httpFailRes.error.httpStatus).toBe(503);
    }
  });

  it("handles local runtime judge, missing secrets, incomplete streams, and invalid rubric payloads", async () => {
    const validJudgeJson = JSON.stringify({
      criteria: [
        { criterionId: "accuracy", score: 5, evidence: ["Spot on"] },
        { criterionId: "clarity", score: 5, evidence: ["Very clear"] },
      ],
      rationale: "Perfect answer.",
    });

    const localProvider = {
      kind: "local_runtime" as const,
      id: "local-judge" as ProviderId,
      displayName: "Local Judge",
      model: "llama-3",
      runtime: "llama.rn" as const,
      modelLocator: "/models/llama.gguf",
      requestTimeoutMs: 10000,
    };

    const localOk = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Good answer",
      judgeProvider: localProvider,
      judgeConsentGranted: true,
      deps: {
        transport: { stream: vi.fn() },
        secretStore: { resolve: vi.fn(async () => null) },
        localRuntime: {
          stream: () => ({
            async *[Symbol.asyncIterator]() {
              yield { type: "text_delta" as const, text: validJudgeJson };
              yield { type: "done" as const, finishReason: "stop" };
            },
          }),
        },
      },
    });
    expect(localOk.ok).toBe(true);
    if (localOk.ok && localOk.evidence.mode === "llm_judge") {
      expect(localOk.evidence.pointsAwarded).toBe(10);
    }

    // Local runtime missing -> unavailable
    const localMissing = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Good answer",
      judgeProvider: localProvider,
      judgeConsentGranted: true,
      deps: {
        transport: { stream: vi.fn() },
        secretStore: { resolve: vi.fn(async () => null) },
      },
    });
    expect(localMissing.ok).toBe(false);

    // Missing HTTP secret
    const noSecret = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Good answer",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: {
        transport: { stream: vi.fn() },
        secretStore: { resolve: vi.fn(async () => null) },
      },
    });
    expect(noSecret.ok).toBe(false);
    if (!noSecret.ok) {
      expect(noSecret.error.causeCode).toBe("authentication_failed");
    }

    // Incomplete stream (no [DONE])
    const noDone = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Good answer",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: {
        secretStore: {
          resolve: async (ref) => ({ ref, value: "sk-judge-secret-12345678" }),
        },
        transport: {
          async stream() {
            return {
              status: 200,
              headers: { "content-type": "text/event-stream" },
              body: {
                async *[Symbol.asyncIterator]() {
                  yield encodeUtf8(
                    `data: ${JSON.stringify({
                      choices: [{ delta: { content: validJudgeJson }, finish_reason: null }],
                    })}\n\n`,
                  );
                },
              },
            };
          },
        },
      },
    });
    expect(noDone.ok).toBe(false);
    if (!noDone.ok) {
      expect(noDone.error.causeCode).toBe("stream_protocol_error");
    }

    // Invalid rubric JSON payloads (out-of-range score, missing evidence)
    const outOfRange = await evaluateWithJudge({
      caseDef: SAMPLE_JUDGED_CASE,
      candidateOutputText: "Good answer",
      judgeProvider: JUDGE_PROVIDER,
      judgeConsentGranted: true,
      deps: {
        secretStore: {
          resolve: async (ref) => ({ ref, value: "sk-judge-secret-12345678" }),
        },
        transport: {
          async stream() {
            return {
              status: 200,
              headers: { "content-type": "text/event-stream" },
              body: makeOpenAIStream([
                JSON.stringify({
                  criteria: [
                    { criterionId: "accuracy", score: 99, evidence: ["x"] },
                    { criterionId: "clarity", score: 3, evidence: ["y"] },
                  ],
                  rationale: "Out of range",
                }),
              ]),
            };
          },
        },
      },
    });
    expect(outOfRange.ok).toBe(false);
  });
});

describe("grading: grader & regrade_only", () => {
  const objectiveCase: ObjectiveAIQCase = {
    id: "obj-1" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "mathematics",
    title: "Exact math",
    prompt: [{ role: "user", content: "2 + 2?" }],
    generation: { temperature: 0 },
    tags: ["math"],
    timeoutMs: 10000,
    evaluation: {
      mode: "objective",
      verifier: { kind: "numeric", expected: 4, absoluteTolerance: 0 },
      maxPoints: 10,
    },
  };

  it("reuses persisted output in regrade_only mode without calling candidate model", async () => {
    const attempt = makeAttempt(objectiveCase.id, "Final Answer: 4");
    const result = await gradeAttempt({
      caseDef: objectiveCase,
      attempt,
      judgeConsentGranted: false,
      mode: "regrade_only",
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.evidence.mode === "objective") {
      expect(result.evidence.passed).toBe(true);
      expect(result.evidence.pointsAwarded).toBe(10);
    }
  });

  it("rejects regrade_only when persisted output SHA-256 mismatches or is truncated", async () => {
    const tampered = makeAttempt(objectiveCase.id, "Final Answer: 4", {
      output: {
        text: "Final Answer: 4",
        truncatedForStorage: false,
        sha256: "f".repeat(64) as Sha256,
        redaction: { ruleVersion: "redaction-v1.0.0", applied: false, matchCount: 0 },
      },
    });

    const batch = await regradeAttempts({
      cases: [objectiveCase],
      attempts: [tampered],
      judgeConsentGranted: false,
    });
    expect(batch.errors.length).toBe(1);
    expect(batch.errors[0]!.causeCode).toBe("output_hash_mismatch");

    const truncated = makeAttempt(objectiveCase.id, "Final Answer: 4", {
      output: {
        text: "Final Answer: 4",
        truncatedForStorage: true,
        sha256: sha256Hex("Final Answer: 4"),
        redaction: { ruleVersion: "redaction-v1.0.0", applied: false, matchCount: 0 },
      },
    });
    const truncRes = await gradeAttempt({
      caseDef: objectiveCase,
      attempt: truncated,
      judgeConsentGranted: false,
      mode: "regrade_only",
    });
    expect(truncRes.ok).toBe(false);
    if (!truncRes.ok) {
      expect(truncRes.error.causeCode).toBe("output_truncated");
    }
  });

  it("handles performance skip, upstream failure skip, judge consent skip, and missing judge provider/deps", async () => {
    const perfCase = {
      id: "perf-1" as CaseId,
      version: 1,
      kind: "performance" as const,
      title: "Warmup",
      prompt: [{ role: "user" as const, content: "Hi" }],
      generation: { temperature: 0 },
      tags: ["perf"],
      timeoutMs: 10000,
      targetOutputTokens: 32,
      warmup: true,
    };

    const perfRes = await gradeAttempt({
      caseDef: perfCase,
      attempt: makeAttempt(perfCase.id, "hi"),
      judgeConsentGranted: true,
    });
    expect(perfRes.ok).toBe(true);
    if (perfRes.ok) {
      expect(perfRes.evidence).toEqual({ mode: "skipped", reason: "not_aiq_case" });
    }

    const failedAttempt = makeAttempt(objectiveCase.id, "4", { status: "failed" });
    const upstreamRes = await gradeAttempt({
      caseDef: objectiveCase,
      attempt: failedAttempt,
      judgeConsentGranted: true,
    });
    expect(upstreamRes.ok).toBe(true);
    if (upstreamRes.ok) {
      expect(upstreamRes.evidence).toEqual({ mode: "skipped", reason: "upstream_failed" });
    }

    const judgeNoConsent = await gradeAttempt({
      caseDef: SAMPLE_JUDGED_CASE,
      attempt: makeAttempt(SAMPLE_JUDGED_CASE.id, "Some explanation"),
      judgeConsentGranted: false,
    });
    expect(judgeNoConsent.ok).toBe(true);
    if (judgeNoConsent.ok) {
      expect(judgeNoConsent.evidence).toEqual({
        mode: "skipped",
        reason: "judge_consent_missing",
      });
    }

    const missingProvider = await gradeAttempt({
      caseDef: SAMPLE_JUDGED_CASE,
      attempt: makeAttempt(SAMPLE_JUDGED_CASE.id, "Some explanation"),
      judgeConsentGranted: true,
      judgeProviders: {},
    });
    expect(missingProvider.ok).toBe(false);
    if (!missingProvider.ok) {
      expect(missingProvider.error.causeCode).toBe("judge_provider_missing");
    }

    const missingDeps = await gradeAttempt({
      caseDef: SAMPLE_JUDGED_CASE,
      attempt: makeAttempt(SAMPLE_JUDGED_CASE.id, "Some explanation"),
      judgeConsentGranted: true,
      judgeProviders: { [JUDGE_PROVIDER.id]: JUDGE_PROVIDER },
    });
    expect(missingDeps.ok).toBe(false);
    if (!missingDeps.ok) {
      expect(missingDeps.error.causeCode).toBe("judge_deps_missing");
    }

    const unknownCaseBatch = await regradeAttempts({
      cases: [objectiveCase],
      attempts: [makeAttempt("nonexistent-case" as CaseId, "hello")],
      judgeConsentGranted: false,
    });
    expect(unknownCaseBatch.errors.length).toBe(1);
    expect(unknownCaseBatch.errors[0]!.code).toBe("dataset_invalid");
  });
});
