import { describe, expect, it } from "vitest";
import {
  encodeUtf8,
  runConnectivityCheck,
  type ClockPort,
  type CloudProvider,
  type HttpStreamResponse,
  type HttpTransport,
  type IsoDateTime,
  type LocalRuntimePort,
  type LocalRuntimeProvider,
  type OpenAICompatibleProvider,
  type ProviderId,
  type SecretRef,
  type SecretStorePort,
} from "../src/index";

function createFakeClock(stepMs = 50): ClockPort {
  let now = 1000;
  return {
    nowMonotonicMs() {
      const val = now;
      now += stepMs;
      return val;
    },
    nowIso() {
      return "2026-12-27T00:00:00.000Z" as IsoDateTime;
    },
    async sleep(ms) {
      now += ms;
    },
  };
}

function createSecretStore(
  map: Record<string, string>,
): SecretStorePort {
  return {
    async resolve(ref) {
      const value = map[ref];
      return value !== undefined ? { ref, value } : null;
    },
  };
}

async function* chunksFromStrings(parts: readonly string[]): AsyncIterable<Uint8Array> {
  for (const part of parts) {
    yield encodeUtf8(part);
  }
}

describe("runConnectivityCheck", () => {
  const baseProvider: CloudProvider = {
    kind: "cloud",
    vendor: "openai",
    id: "prov-1" as ProviderId,
    displayName: "OpenAI",
    model: "gpt-4o-mini",
    secretRef: "sec-openai" as SecretRef,
    connection: { mode: "direct" },
    requestTimeoutMs: 10_000,
  };

  it("rejects empty model, non-HTTPS remote URL, and unacknowledged CORS proxy", async () => {
    const transport: HttpTransport = {
      async stream() {
        throw new Error("Should not hit network on local validation failure");
      },
    };
    const secrets = createSecretStore({ "sec-openai": "sk-test-12345678" });

    const emptyModel = await runConnectivityCheck({
      provider: { ...baseProvider, model: "   " },
      clock: createFakeClock(),
      transport,
      secretStore: secrets,
    });
    expect(emptyModel.ok).toBe(false);
    if (!emptyModel.ok) {
      expect(emptyModel.error.causeCode).toBe("empty_model");
    }

    const nonHttps = await runConnectivityCheck({
      provider: { ...baseProvider, baseUrl: "http://api.example.com" },
      clock: createFakeClock(),
      transport,
      secretStore: secrets,
    });
    expect(nonHttps.ok).toBe(false);
    if (!nonHttps.ok) {
      expect(nonHttps.error.causeCode).toBe("invalid_url");
    }

    const untrustedProxy = await runConnectivityCheck({
      provider: {
        ...baseProvider,
        connection: {
          mode: "cors_proxy",
          proxyBaseUrl: "https://proxy.example.com",
          routeId: "openai",
          targetOrigin: "https://api.openai.com",
          trustAcknowledgedAt: "" as IsoDateTime,
        },
      },
      clock: createFakeClock(),
      transport,
      secretStore: secrets,
    });
    expect(untrustedProxy.ok).toBe(false);
    if (!untrustedProxy.ok) {
      expect(untrustedProxy.error.causeCode).toBe("proxy_trust_missing");
    }
  });

  it("allows http://localhost loopback and succeeds on valid streaming probe", async () => {
    const localCompat: OpenAICompatibleProvider = {
      kind: "openai_compatible",
      id: "prov-local-http" as ProviderId,
      displayName: "Local Server",
      model: "llama-3",
      baseUrl: "http://localhost:8080/v1",
      secretRef: "sec-local" as SecretRef,
      connection: { mode: "direct" },
      requestTimeoutMs: 10_000,
    };

    const transport: HttpTransport = {
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 200,
          headers: { "content-type": "text/event-stream" },
          body: chunksFromStrings([
            'data: {"id":"1","choices":[{"delta":{"content":"OK"},"finish_reason":null}]}\n\n',
            'data: {"id":"1","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
            'data: {"id":"1","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":1}}\n\n',
            "data: [DONE]\n\n",
          ]),
        };
      },
    };

    const res = await runConnectivityCheck({
      provider: localCompat,
      clock: createFakeClock(25),
      transport,
      secretStore: createSecretStore({ "sec-local": "sk-local-12345678" }),
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.connectionMode).toBe("direct");
      expect(res.httpStatus).toBe(200);
      expect(res.timeToFirstTokenMs).toBeGreaterThan(0);
      expect(res.tokenCountSource).toBe("provider_usage");
    }
  });

  it("maps 401, 429, and TypeError Failed to fetch to structured errors with redaction", async () => {
    const secrets = createSecretStore({
      "sec-openai": "sk-secret-echo-999999",
    });

    const res401 = await runConnectivityCheck({
      provider: baseProvider,
      clock: createFakeClock(),
      secretStore: secrets,
      transport: {
        async stream() {
          return {
            status: 401,
            headers: {},
            body: chunksFromStrings([
              '{"error":{"message":"Invalid key sk-secret-echo-999999"}}',
            ]),
          };
        },
      },
    });
    expect(res401.ok).toBe(false);
    if (!res401.ok) {
      expect(res401.error.code).toBe("authentication_failed");
      expect(res401.error.message).not.toContain("sk-secret-echo-999999");
      expect(res401.error.message).toContain("[REDACTED]");
    }

    const res429 = await runConnectivityCheck({
      provider: baseProvider,
      clock: createFakeClock(),
      secretStore: secrets,
      transport: {
        async stream() {
          return {
            status: 429,
            headers: { "retry-after": "5" },
            body: chunksFromStrings(['{"error":{"message":"Too many requests"}}']),
          };
        },
      },
    });
    expect(res429.ok).toBe(false);
    if (!res429.ok) {
      expect(res429.error.code).toBe("rate_limited");
      expect(res429.error.retryAfterMs).toBe(5000);
    }

    const resCors = await runConnectivityCheck({
      provider: baseProvider,
      clock: createFakeClock(),
      secretStore: secrets,
      transport: {
        async stream() {
          throw new TypeError("Failed to fetch");
        },
      },
    });
    expect(resCors.ok).toBe(false);
    if (!resCors.ok) {
      expect(resCors.error.code).toBe("cors_suspected");
      expect(resCors.error.retryable).toBe(false);
    }
  });

  it("supports LocalRuntimeProvider probe when port is injected and fails cleanly otherwise", async () => {
    const localProvider: LocalRuntimeProvider = {
      kind: "local_runtime",
      id: "prov-loc" as ProviderId,
      displayName: "Local",
      model: "phi-4",
      runtime: "llama.rn",
      modelLocator: "file:///phi4.gguf",
      requestTimeoutMs: 10_000,
    };

    const missingPort = await runConnectivityCheck({
      provider: localProvider,
      clock: createFakeClock(),
      transport: {
        async stream() {
          throw new Error("unused");
        },
      },
      secretStore: createSecretStore({}),
    });
    expect(missingPort.ok).toBe(false);
    if (!missingPort.ok) {
      expect(missingPort.error.code).toBe("provider_unavailable");
    }

    const localRuntime: LocalRuntimePort = {
      async *stream() {
        yield { type: "text_delta", text: "OK" };
        yield { type: "done", finishReason: "stop" };
      },
    };
    const ok = await runConnectivityCheck({
      provider: localProvider,
      clock: createFakeClock(10),
      transport: {
        async stream() {
          throw new Error("unused");
        },
      },
      secretStore: createSecretStore({}),
      localRuntime,
    });
    expect(ok.ok).toBe(true);
  });

  it("validates CORS proxy config, missing secrets, proxy streaming success and proxy errors", async () => {
    const proxyProvider: CloudProvider = {
      ...baseProvider,
      connection: {
        mode: "cors_proxy",
        proxyBaseUrl: "https://proxy.example.com",
        routeId: "openai-v1",
        targetOrigin: "https://api.openai.com",
        proxyTokenRef: "sec-proxy" as SecretRef,
        trustAcknowledgedAt: "2026-12-27T00:00:00.000Z" as IsoDateTime,
      },
    };

    const unusedTransport: HttpTransport = {
      async stream() {
        throw new Error("unused");
      },
    };

    // Missing upstream secret
    const missingUp = await runConnectivityCheck({
      provider: proxyProvider,
      clock: createFakeClock(),
      transport: unusedTransport,
      secretStore: createSecretStore({}),
    });
    expect(missingUp.ok).toBe(false);
    if (!missingUp.ok) expect(missingUp.error.code).toBe("authentication_failed");

    // Missing proxy token
    const missingProxyTok = await runConnectivityCheck({
      provider: proxyProvider,
      clock: createFakeClock(),
      transport: unusedTransport,
      secretStore: createSecretStore({ "sec-openai": "sk-up-12345678" }),
    });
    expect(missingProxyTok.ok).toBe(false);
    if (!missingProxyTok.ok) expect(missingProxyTok.error.causeCode).toBe("proxy_secret_not_found");

    // Proxy success
    const secrets = createSecretStore({
      "sec-openai": "sk-up-12345678",
      "sec-proxy": "px-tok-12345678",
    });
    const proxyOk = await runConnectivityCheck({
      provider: proxyProvider,
      clock: createFakeClock(15),
      secretStore: secrets,
      transport: {
        async stream(req) {
          expect(req.url).toBe("https://proxy.example.com/v1/stream/openai-v1");
          expect(req.headers["X-AIQMeter-Proxy-Token"]).toBe("px-tok-12345678");
          return {
            status: 200,
            headers: { "content-type": "text/event-stream" },
            body: chunksFromStrings([
              'data: {"id":"p1","choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\n',
              "data: [DONE]\n\n",
            ]),
          };
        },
      },
    });
    expect(proxyOk.ok).toBe(true);
    if (proxyOk.ok) expect(proxyOk.connectionMode).toBe("cors_proxy");

    // Proxy error body
    const proxyErr = await runConnectivityCheck({
      provider: proxyProvider,
      clock: createFakeClock(15),
      secretStore: secrets,
      transport: {
        async stream() {
          return {
            status: 429,
            headers: {},
            body: chunksFromStrings([
              JSON.stringify({
                code: "rate_limited",
                message: "Proxy rate limited",
                retryable: true,
                upstreamStatus: 429,
                requestId: "req-px-1",
              }),
            ]),
          };
        },
      },
    });
    expect(proxyErr.ok).toBe(false);
    if (!proxyErr.ok) {
      expect(proxyErr.error.code).toBe("rate_limited");
      expect(proxyErr.error.providerRequestId).toBe("req-px-1");
    }

    // Stream EOF without completion signal
    const eofFail = await runConnectivityCheck({
      provider: baseProvider,
      clock: createFakeClock(15),
      secretStore: secrets,
      transport: {
        async stream() {
          return {
            status: 200,
            headers: {},
            body: chunksFromStrings([
              'data: {"id":"p2","choices":[{"delta":{"content":"Hi"}}]}\n\n',
            ]),
          };
        },
      },
    });
    expect(eofFail.ok).toBe(false);
    if (!eofFail.ok) expect(eofFail.error.code).toBe("stream_protocol_error");
  });

  it("provides reasoning-model token headroom and ignores reasoning_content before visible delta", async () => {
    const secrets = createSecretStore({ "sec-openai": "sk-test-12345678" });
    let capturedBody: Record<string, unknown> | undefined;

    const result = await runConnectivityCheck({
      provider: baseProvider,
      clock: createFakeClock(25),
      secretStore: secrets,
      transport: {
        async stream(req) {
          capturedBody = JSON.parse(req.body ?? "{}") as Record<string, unknown>;
          return {
            status: 200,
            headers: { "content-type": "text/event-stream" },
            body: chunksFromStrings([
              'data: {"id":"p3","choices":[{"delta":{"reasoning_content":"Thinking briefly..."}}]}\n\n',
              'data: {"id":"p3","choices":[{"delta":{"content":"OK"}}]}\n\n',
              'data: {"id":"p3","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
              "data: [DONE]\n\n",
            ]),
          };
        },
      },
    });

    expect(typeof capturedBody?.["max_tokens"]).toBe("number");
    expect(Number(capturedBody?.["max_tokens"])).toBeGreaterThanOrEqual(64);
    expect(result.ok).toBe(true);
  });
});
