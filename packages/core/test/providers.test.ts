import { describe, expect, it } from "vitest";
import {
  anthropicAdapter,
  buildCorsProxyHttpRequest,
  deepseekAdapter,
  getCloudProviderAdapter,
  googleAdapter,
  openaiAdapter,
  openaiCompatibleAdapter,
  parseCorsProxyError,
  resolveProviderRuntime,
  SseStreamParser,
  type CloudProvider,
  type CorsProxyConfig,
  type IsoDateTime,
  type LocalRuntimePort,
  type LocalRuntimeProvider,
  type OpenAICompatibleProvider,
  type ProviderId,
  type SecretRef,
} from "../src/index";

function runSseFixture(
  rawSse: string,
  parser: ReturnType<typeof openaiAdapter.createStreamParser>,
) {
  const sse = new SseStreamParser();
  const events = [...sse.push(rawSse), ...sse.flush()];
  const out = [];
  for (const ev of events) {
    out.push(...parser.pushEvent(ev));
  }
  out.push(...parser.finish());
  return out;
}

const baseMessages = [
  { role: "system" as const, content: "Be concise." },
  { role: "user" as const, content: "Say hi." },
];

describe("OpenAI, DeepSeek, and OpenAI-Compatible adapters", () => {
  const openaiProvider: CloudProvider = {
    kind: "cloud",
    vendor: "openai",
    id: "prov-openai" as ProviderId,
    displayName: "OpenAI GPT",
    model: "gpt-4o-mini",
    secretRef: "sec-openai" as SecretRef,
    connection: { mode: "direct" },
    requestTimeoutMs: 30_000,
    nonSecretHeaders: { "X-Client-Name": "AIQMeter" },
  };

  it("builds OpenAI streaming request with usage enabled", () => {
    const req = openaiAdapter.buildUpstreamRequest({
      provider: openaiProvider,
      apiKey: "sk-test-1234567890",
      messages: baseMessages,
      generation: {
        temperature: 0,
        maxOutputTokens: 32,
        topP: 0.9,
        seed: 7,
        stop: ["END"],
        responseFormat: "json_object",
      },
    });

    expect(req.protocol).toBe("openai");
    expect(req.targetOrigin).toBe("https://api.openai.com");
    expect(req.upstreamPath).toBe("/v1/chat/completions");
    expect(req.headers["Authorization"]).toBe("Bearer sk-test-1234567890");
    expect(req.headers["X-Client-Name"]).toBe("AIQMeter");
    expect(req.body).toMatchObject({
      model: "gpt-4o-mini",
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 32,
      temperature: 0,
      top_p: 0.9,
      seed: 7,
      stop: ["END"],
      response_format: { type: "json_object" },
    });
  });

  it("parses normal OpenAI SSE stream with finish_reason, usage, and [DONE]", () => {
    const sse = [
      'data: {"id":"chatcmpl-1","choices":[{"delta":{"role":"assistant","content":""},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[{"delta":{"content":"Hello"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[{"delta":{"content":" world"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\n',
      "data: [DONE]\n\n",
    ].join("");

    const events = runSseFixture(sse, openaiAdapter.createStreamParser());
    expect(events).toEqual([
      { type: "visible_delta", text: "Hello" },
      { type: "visible_delta", text: " world" },
      {
        type: "usage",
        tokenCounts: {
          input: 10,
          output: 2,
          source: "provider_usage",
          scope: "visible_output",
          aggregateEligibility: "eligible_visible_output",
        },
      },
      {
        type: "done",
        finishReason: "stop",
        responseId: "chatcmpl-1",
        tokenCounts: {
          input: 10,
          output: 2,
          source: "provider_usage",
          scope: "visible_output",
          aggregateEligibility: "eligible_visible_output",
        },
      },
    ]);
  });

  it("reports stream_protocol_error on EOF without [DONE] or [DONE] without finish_reason", () => {
    const eofOnly = runSseFixture(
      'data: {"id":"c1","choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\n',
      openaiAdapter.createStreamParser(),
    );
    expect(eofOnly[eofOnly.length - 1]).toMatchObject({
      type: "error",
      error: { code: "stream_protocol_error", phase: "stream" },
    });

    const doneWithoutFinish = runSseFixture(
      'data: {"id":"c1","choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n',
      openaiAdapter.createStreamParser(),
    );
    expect(doneWithoutFinish[doneWithoutFinish.length - 1]).toMatchObject({
      type: "error",
      error: { code: "stream_protocol_error", phase: "stream" },
    });
  });

  it("DeepSeek excludes reasoning_content from visible deltas and marks usage as includes_reasoning", () => {
    const deepseekProvider: CloudProvider = {
      ...openaiProvider,
      vendor: "deepseek",
      model: "deepseek-reasoner",
    };
    const req = getCloudProviderAdapter(deepseekProvider).buildUpstreamRequest({
      provider: deepseekProvider,
      apiKey: "sk-deepseek-12345678",
      messages: baseMessages,
      generation: { maxOutputTokens: 64 },
    });
    expect(req.targetOrigin).toBe("https://api.deepseek.com");
  });

  it("preserves versioned OpenAI-compatible paths such as Zhipu /api/paas/v4, Volcengine /api/v3, and DashScope /compatible-mode/v1", () => {
    const cases: readonly { readonly baseUrl: string; readonly expectedPath: string }[] = [
      {
        baseUrl: "https://open.bigmodel.cn/api/paas/v4",
        expectedPath: "/api/paas/v4/chat/completions",
      },
      {
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        expectedPath: "/api/v3/chat/completions",
      },
      {
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        expectedPath: "/compatible-mode/v1/chat/completions",
      },
      {
        baseUrl: "https://api.moonshot.cn/v1/",
        expectedPath: "/v1/chat/completions",
      },
    ];

    for (const item of cases) {
      const compat: OpenAICompatibleProvider = {
        kind: "openai_compatible",
        id: "prov-compat" as ProviderId,
        displayName: "Compat",
        model: "test-model",
        baseUrl: item.baseUrl,
        secretRef: "sec-compat" as SecretRef,
        connection: { mode: "direct" },
        requestTimeoutMs: 30_000,
      };
      const built = openaiCompatibleAdapter.buildUpstreamRequest({
        provider: compat,
        apiKey: "sk-compat-1234",
        messages: baseMessages,
        generation: { maxOutputTokens: 32 },
      });
      expect(built.upstreamPath).toBe(item.expectedPath);
    }
  });

  it("DeepSeek reasoning_content exclusion continues to hold", () => {
    const deepseekProvider: CloudProvider = {
      ...openaiProvider,
      vendor: "deepseek",
      model: "deepseek-reasoner",
    };
    const req = getCloudProviderAdapter(deepseekProvider).buildUpstreamRequest({
      provider: deepseekProvider,
      apiKey: "sk-deepseek-12345678",
      messages: baseMessages,
      generation: { maxOutputTokens: 64 },
    });
    expect(req.targetOrigin).toBe("https://api.deepseek.com");

    const sse = [
      'data: {"id":"ds-1","choices":[{"delta":{"reasoning_content":"Let me think..."},"finish_reason":null}]}\n\n',
      'data: {"id":"ds-1","choices":[{"delta":{"content":"42"},"finish_reason":null}]}\n\n',
      'data: {"id":"ds-1","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"id":"ds-1","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":20,"completion_tokens_details":{"reasoning_tokens":18}}}\n\n',
      "data: [DONE]\n\n",
    ].join("");

    const events = runSseFixture(sse, deepseekAdapter.createStreamParser());
    const deltas = events.filter((e) => e.type === "visible_delta");
    expect(deltas).toEqual([{ type: "visible_delta", text: "42" }]);
    const done = events.find((e) => e.type === "done");
    expect(done).toMatchObject({
      type: "done",
      tokenCounts: {
        scope: "includes_reasoning",
        aggregateEligibility: "excluded_includes_reasoning",
      },
    });
  });

  it("OpenAI-Compatible uses custom baseUrl and organization header", () => {
    const compatProvider: OpenAICompatibleProvider = {
      kind: "openai_compatible",
      id: "prov-compat" as ProviderId,
      displayName: "Local vLLM",
      model: "qwen2.5",
      baseUrl: "http://localhost:8000/v1",
      organization: "org-demo",
      secretRef: "sec-compat" as SecretRef,
      connection: { mode: "direct" },
      requestTimeoutMs: 15_000,
    };

    const req = openaiCompatibleAdapter.buildUpstreamRequest({
      provider: compatProvider,
      apiKey: "sk-local-12345678",
      messages: baseMessages,
      generation: {},
    });
    expect(req.targetOrigin).toBe("http://localhost:8000");
    expect(req.upstreamPath).toBe("/v1/chat/completions");
    expect(req.headers["OpenAI-Organization"]).toBe("org-demo");
  });

  it("maps HTTP 401, 429, and 503 errors properly", () => {
    const err401 = openaiAdapter.parseHttpError(
      401,
      '{"error":{"message":"Invalid API key","code":"invalid_api_key"}}',
      { "x-request-id": "req-401" },
    );
    expect(err401).toMatchObject({
      code: "authentication_failed",
      retryable: false,
      httpStatus: 401,
      providerRequestId: "req-401",
    });

    const err429 = openaiAdapter.parseHttpError(
      429,
      '{"error":{"message":"Rate limit reached"}}',
      { "retry-after": "2" },
    );
    expect(err429).toMatchObject({
      code: "rate_limited",
      retryable: true,
      httpStatus: 429,
      retryAfterMs: 2000,
    });

    const err503 = openaiAdapter.parseHttpError(503, "Service Unavailable", {});
    expect(err503).toMatchObject({
      code: "provider_unavailable",
      retryable: true,
      httpStatus: 503,
    });
  });
});

describe("Anthropic adapter", () => {
  const anthropicProvider: CloudProvider = {
    kind: "cloud",
    vendor: "anthropic",
    id: "prov-claude" as ProviderId,
    displayName: "Claude",
    model: "claude-sonnet-4-5",
    secretRef: "sec-claude" as SecretRef,
    connection: { mode: "direct" },
    requestTimeoutMs: 30_000,
  };

  it("builds Messages API request with system extraction and x-api-key", () => {
    const req = anthropicAdapter.buildUpstreamRequest({
      provider: anthropicProvider,
      apiKey: "sk-ant-1234567890",
      messages: baseMessages,
      generation: { maxOutputTokens: 16, temperature: 0 },
    });
    expect(req.targetOrigin).toBe("https://api.anthropic.com");
    expect(req.upstreamPath).toBe("/v1/messages");
    expect(req.headers["x-api-key"]).toBe("sk-ant-1234567890");
    expect(req.headers["anthropic-version"]).toBe("2023-06-01");
    expect(req.body).toMatchObject({
      model: "claude-sonnet-4-5",
      system: "Be concise.",
      max_tokens: 16,
      stream: true,
      messages: [{ role: "user", content: "Say hi." }],
    });
  });

  it("excludes thinking_delta, emits text_delta, extracts usage, and finishes on message_stop", () => {
    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_01","usage":{"input_tokens":14}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm..."}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi!"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ].join("");

    const events = runSseFixture(sse, anthropicAdapter.createStreamParser());
    expect(events.filter((e) => e.type === "visible_delta")).toEqual([
      { type: "visible_delta", text: "Hi!" },
    ]);
    expect(events.find((e) => e.type === "done")).toMatchObject({
      type: "done",
      finishReason: "end_turn",
      responseId: "msg_01",
      tokenCounts: {
        input: 14,
        output: 5,
        source: "provider_usage",
        scope: "includes_reasoning",
        aggregateEligibility: "excluded_includes_reasoning",
      },
    });
  });

  it("maps Anthropic event: error and EOF without message_stop", () => {
    const errEvents = runSseFixture(
      'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n',
      anthropicAdapter.createStreamParser(),
    );
    expect(errEvents[0]).toMatchObject({
      type: "error",
      error: { code: "provider_unavailable", retryable: true },
    });

    const eofEvents = runSseFixture(
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\n',
      anthropicAdapter.createStreamParser(),
    );
    expect(eofEvents[eofEvents.length - 1]).toMatchObject({
      type: "error",
      error: { code: "stream_protocol_error" },
    });
  });
});

describe("Google Gemini adapter", () => {
  const googleProvider: CloudProvider = {
    kind: "cloud",
    vendor: "google",
    id: "prov-gemini" as ProviderId,
    displayName: "Gemini",
    model: "gemini-2.5-flash",
    secretRef: "sec-gemini" as SecretRef,
    connection: { mode: "direct" },
    requestTimeoutMs: 30_000,
  };

  it("builds streamGenerateContent request with x-goog-api-key header (never in URL)", () => {
    const req = googleAdapter.buildUpstreamRequest({
      provider: googleProvider,
      apiKey: "AIzaSyTestKey1234567890",
      messages: baseMessages,
      generation: { maxOutputTokens: 20, temperature: 0 },
    });
    expect(req.targetOrigin).toBe("https://generativelanguage.googleapis.com");
    expect(req.upstreamPath).toBe(
      "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    expect(req.upstreamPath).not.toContain("AIza");
    expect(req.headers["x-goog-api-key"]).toBe("AIzaSyTestKey1234567890");
  });

  it("excludes thought=true parts, emits visible text, and completes on finishReason + EOF", () => {
    const sse = [
      'data: {"responseId":"gem-1","candidates":[{"content":{"parts":[{"text":"internal","thought":true}]}}]}\n\n',
      'data: {"responseId":"gem-1","candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}\n\n',
      'data: {"responseId":"gem-1","candidates":[{"content":{"parts":[{"text":" Gemini"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":3}}\n\n',
    ].join("");

    const events = runSseFixture(sse, googleAdapter.createStreamParser());
    expect(events.filter((e) => e.type === "visible_delta")).toEqual([
      { type: "visible_delta", text: "Hello" },
      { type: "visible_delta", text: " Gemini" },
    ]);
    expect(events[events.length - 1]).toMatchObject({
      type: "done",
      finishReason: "STOP",
      responseId: "gem-1",
      tokenCounts: { input: 8, output: 3, source: "provider_usage" },
    });
  });

  it("fails on EOF without finishReason or blocked promptFeedback", () => {
    const noFinish = runSseFixture(
      'data: {"candidates":[{"content":{"parts":[{"text":"cut off"}]}}]}\n\n',
      googleAdapter.createStreamParser(),
    );
    expect(noFinish[noFinish.length - 1]).toMatchObject({
      type: "error",
      error: { code: "stream_protocol_error" },
    });

    const blocked = runSseFixture(
      'data: {"promptFeedback":{"blockReason":"SAFETY"}}\n\n',
      googleAdapter.createStreamParser(),
    );
    expect(blocked[0]).toMatchObject({
      type: "error",
      error: { code: "invalid_provider_response", causeCode: "SAFETY" },
    });
  });
});

describe("CORS Proxy and LocalRuntime registry", () => {
  it("wraps upstream request into ADR-005 4-field JSON contract with secret headers", () => {
    const proxyConfig: CorsProxyConfig = {
      mode: "cors_proxy",
      proxyBaseUrl: "https://proxy.example.com",
      routeId: "openai-prod",
      targetOrigin: "https://api.openai.com",
      proxyTokenRef: "sec-proxy" as SecretRef,
      trustAcknowledgedAt: "2026-12-27T00:00:00.000Z" as IsoDateTime,
    };

    const httpReq = buildCorsProxyHttpRequest({
      config: proxyConfig,
      upstream: {
        protocol: "openai",
        targetOrigin: "https://api.openai.com",
        upstreamPath: "/v1/chat/completions",
        headers: { Authorization: "Bearer should-not-be-copied" },
        body: { model: "gpt-4o-mini", stream: true },
      },
      upstreamKey: { ref: "sec-up" as SecretRef, value: "sk-upstream-secret" },
      proxyToken: { ref: "sec-proxy" as SecretRef, value: "px-token-secret" },
      timeoutMs: 10_000,
    });

    expect(httpReq.url).toBe("https://proxy.example.com/v1/stream/openai-prod");
    expect(httpReq.headers["X-AIQMeter-Upstream-Key"]).toBe("sk-upstream-secret");
    expect(httpReq.headers["X-AIQMeter-Proxy-Token"]).toBe("px-token-secret");
    expect(httpReq.headers["Authorization"]).toBeUndefined();

    const parsedBody = JSON.parse(httpReq.body!) as Record<string, unknown>;
    expect(Object.keys(parsedBody).sort()).toEqual([
      "body",
      "providerProtocol",
      "targetOrigin",
      "upstreamPath",
    ]);
  });

  it("maps ADR-005 CORS proxy JSON error body to RunError", () => {
    const err = parseCorsProxyError(
      429,
      JSON.stringify({
        code: "rate_limited",
        message: "Upstream returned HTTP 429.",
        retryable: true,
        upstreamStatus: 429,
        requestId: "req_01KD8Q2ZR7",
      }),
      { "retry-after": "3" },
    );

    expect(err).toEqual({
      code: "rate_limited",
      phase: "request",
      message: "Upstream returned HTTP 429.",
      retryable: true,
      httpStatus: 429,
      retryAfterMs: 3000,
      providerRequestId: "req_01KD8Q2ZR7",
    });
  });

  it("returns provider_unavailable for LocalRuntimeProvider without LocalRuntimePort", () => {
    const localProvider: LocalRuntimeProvider = {
      kind: "local_runtime",
      id: "prov-local" as ProviderId,
      displayName: "Local Llama",
      model: "llama-3.2-3b",
      runtime: "llama.rn",
      modelLocator: "file:///models/llama.gguf",
      requestTimeoutMs: 60_000,
    };

    const unavailable = resolveProviderRuntime(localProvider);
    expect(unavailable).toMatchObject({
      kind: "unavailable",
      error: { code: "provider_unavailable", retryable: false },
    });

    const stubRuntime: LocalRuntimePort = {
      async *stream() {
        yield { type: "text_delta", text: "ok" };
        yield { type: "done", finishReason: "stop" };
      },
    };
    const available = resolveProviderRuntime(localProvider, stubRuntime);
    expect(available.kind).toBe("local");
  });

  it("handles malformed JSON, stream error frames, HTTP errors, and URL edge cases across providers", () => {
    // OpenAI malformed JSON & stream error frame
    const badJson = runSseFixture("data: {not-json\n\n", openaiAdapter.createStreamParser());
    expect(badJson[0]).toMatchObject({ type: "error", error: { code: "stream_protocol_error" } });

    const rateLimitFrame = runSseFixture(
      'data: {"error":{"message":"slow down","code":"rate_limit_exceeded"}}\n\n',
      openaiAdapter.createStreamParser(),
    );
    expect(rateLimitFrame[0]).toMatchObject({
      type: "error",
      error: { code: "rate_limited", retryable: true },
    });

    // Anthropic auth error, rate limit error, malformed JSON, HTTP error
    const anthAuth = runSseFixture(
      'event: error\ndata: {"type":"error","error":{"type":"authentication_error","message":"bad key"}}\n\n',
      anthropicAdapter.createStreamParser(),
    );
    expect(anthAuth[0]).toMatchObject({
      type: "error",
      error: { code: "authentication_failed", retryable: false },
    });

    const anthRate = runSseFixture(
      'event: error\ndata: {"type":"error","error":{"type":"rate_limit_error","message":"limit"}}\n\n',
      anthropicAdapter.createStreamParser(),
    );
    expect(anthRate[0]).toMatchObject({
      type: "error",
      error: { code: "rate_limited", retryable: true },
    });

    const anthBad = runSseFixture("data: {bad\n\n", anthropicAdapter.createStreamParser());
    expect(anthBad[0]).toMatchObject({ type: "error", error: { code: "stream_protocol_error" } });

    expect(
      anthropicAdapter.parseHttpError(400, '{"error":{"message":"bad req","type":"invalid_request_error"}}', {}),
    ).toMatchObject({ code: "invalid_provider_response", httpStatus: 400 });

    // Google error payload, malformed JSON, HTTP error
    const googErr = runSseFixture(
      'data: {"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}\n\n',
      googleAdapter.createStreamParser(),
    );
    expect(googErr[0]).toMatchObject({
      type: "error",
      error: { code: "rate_limited", httpStatus: 429 },
    });

    const googBad = runSseFixture("data: {bad\n\n", googleAdapter.createStreamParser());
    expect(googBad[0]).toMatchObject({ type: "error", error: { code: "stream_protocol_error" } });

    expect(
      googleAdapter.parseHttpError(504, '{"error":{"message":"timeout"}}', {}),
    ).toMatchObject({ code: "timeout", retryable: true, httpStatus: 504 });

    // CORS proxy non-JSON fallback error
    expect(parseCorsProxyError(502, "Bad Gateway", { "x-request-id": "req-502" })).toMatchObject({
      code: "provider_unavailable",
      httpStatus: 502,
      providerRequestId: "req-502",
    });

    // Anthropic & Google full generation params and assistant role mapping
    const anthReq = anthropicAdapter.buildUpstreamRequest({
      provider: {
        kind: "cloud",
        vendor: "anthropic",
        id: "p-a" as ProviderId,
        displayName: "A",
        model: "claude",
        baseUrl: "https://custom.anthropic.example.com/v1",
        apiVersion: "2024-01-01",
        secretRef: "s" as SecretRef,
        connection: { mode: "direct" },
        requestTimeoutMs: 5000,
        nonSecretHeaders: { "X-Client-Name": "AIQ" },
      },
      apiKey: "sk-ant-12345678",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
      ],
      generation: { topP: 0.8, stop: ["STOP"] },
    });
    expect(anthReq.headers["anthropic-version"]).toBe("2024-01-01");
    expect(anthReq.body).toMatchObject({ top_p: 0.8, stop_sequences: ["STOP"] });

    const googReq = googleAdapter.buildUpstreamRequest({
      provider: {
        kind: "cloud",
        vendor: "google",
        id: "p-g" as ProviderId,
        displayName: "G",
        model: "gemini-2.5",
        baseUrl: "https://custom.google.example.com/v1",
        secretRef: "s" as SecretRef,
        connection: { mode: "direct" },
        requestTimeoutMs: 5000,
        nonSecretHeaders: { "X-Client-Name": "AIQ" },
      },
      apiKey: "AIzaTest12345678901234",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
      ],
      generation: { topP: 0.9, seed: 42, stop: ["END"], responseFormat: "json_object" },
    });
    expect(googReq.body).toMatchObject({
      generationConfig: {
        topP: 0.9,
        seed: 42,
        stopSequences: ["END"],
        responseMimeType: "application/json",
      },
    });
  });
});
