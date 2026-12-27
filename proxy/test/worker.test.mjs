import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleProxyRequest } from "../src/worker.ts";
import { validateTargetOrigin, timingSafeEqualString } from "../src/security.ts";

const ALLOWED_ORIGIN = "https://app.aiqmeter.example";
const BASE_ENV = {
  ALLOWED_ORIGINS: `${ALLOWED_ORIGIN}, https://staging.aiqmeter.example`,
};

function makeStreamRequest({
  routeId = "openai-chat",
  origin = ALLOWED_ORIGIN,
  method = "POST",
  upstreamKey = "sk-test-upstream-secret-999",
  proxyToken,
  extraHeaders = {},
  body = {
    targetOrigin: "https://api.openai.com",
    upstreamPath: "/v1/chat/completions",
    providerProtocol: "openai",
    body: {
      model: "demo-model",
      messages: [{ role: "user", content: "Reply with OK." }],
      stream: true,
      max_tokens: 8,
    },
  },
  rawBody,
} = {}) {
  const headers = new Headers();
  if (origin !== null) {
    headers.set("Origin", origin);
  }
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "text/event-stream");
  if (upstreamKey !== null) {
    headers.set("X-AIQMeter-Upstream-Key", upstreamKey);
  }
  if (proxyToken !== undefined) {
    headers.set("X-AIQMeter-Proxy-Token", proxyToken);
  }
  for (const [k, v] of Object.entries(extraHeaders)) {
    headers.set(k, v);
  }

  return new Request(`https://proxy.aiqmeter.example/v1/stream/${routeId}`, {
    method,
    headers,
    body: method === "OPTIONS" ? null : (rawBody ?? JSON.stringify(body)),
  });
}

describe("Web CORS Proxy v1 (ADR-005)", () => {
  it("allows OPTIONS CORS preflight for configured exact Origin and exposes required headers", async () => {
    const req = new Request("https://proxy.aiqmeter.example/v1/stream/openai-chat", {
      method: "OPTIONS",
      headers: { Origin: ALLOWED_ORIGIN },
    });

    const res = await handleProxyRequest(req, BASE_ENV);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
    assert.equal(res.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
    assert.equal(
      res.headers.get("Access-Control-Allow-Headers"),
      "Content-Type, Accept, X-AIQMeter-Proxy-Token, X-AIQMeter-Upstream-Key",
    );
    assert.equal(
      res.headers.get("Access-Control-Expose-Headers"),
      "X-AIQMeter-Request-Id, Retry-After",
    );
    assert.equal(res.headers.get("Access-Control-Allow-Credentials"), null);
    assert.equal(res.headers.get("Vary"), "Origin");
    assert.match(res.headers.get("X-AIQMeter-Request-Id") ?? "", /^req_[a-f0-9]+$/);
  });

  it("rejects OPTIONS preflight for unconfigured Origin and ignores wildcard '*'", async () => {
    const envWithWildcard = { ALLOWED_ORIGINS: "*, https://app.aiqmeter.example" };
    const req = new Request("https://proxy.aiqmeter.example/v1/stream/openai-chat", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });

    const res = await handleProxyRequest(req, envWithWildcard);
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
    const json = await res.json();
    assert.equal(json.code, "cors_origin_denied");
    assert.equal(json.retryable, false);
    assert.match(json.requestId, /^req_/);
  });

  it("returns 404 route_not_found for unknown routeId or invalid endpoint path", async () => {
    const unknownRouteReq = makeStreamRequest({ routeId: "does-not-exist" });
    const res1 = await handleProxyRequest(unknownRouteReq, BASE_ENV);
    assert.equal(res1.status, 404);
    const body1 = await res1.json();
    assert.equal(body1.code, "route_not_found");
    assert.equal(body1.retryable, false);
    assert.match(body1.requestId, /^req_/);

    const wrongPathReq = new Request("https://proxy.aiqmeter.example/v2/other", {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
      body: "{}",
    });
    const res2 = await handleProxyRequest(wrongPathReq, BASE_ENV);
    assert.equal(res2.status, 404);
    const body2 = await res2.json();
    assert.equal(body2.code, "route_not_found");
  });

  it("returns 400 invalid_request for malformed JSON, missing fields, or extra fields", async () => {
    const extraFieldReq = makeStreamRequest({
      body: {
        targetOrigin: "https://api.openai.com",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "openai",
        body: { model: "demo" },
        unexpectedField: true,
      },
    });
    const resExtra = await handleProxyRequest(extraFieldReq, BASE_ENV);
    assert.equal(resExtra.status, 400);
    const jsonExtra = await resExtra.json();
    assert.equal(jsonExtra.code, "invalid_request");
    assert.equal(jsonExtra.retryable, false);

    const missingFieldReq = makeStreamRequest({
      body: {
        targetOrigin: "https://api.openai.com",
        upstreamPath: "/v1/chat/completions",
        body: { model: "demo" },
      },
    });
    const resMissing = await handleProxyRequest(missingFieldReq, BASE_ENV);
    assert.equal(resMissing.status, 400);
    const jsonMissing = await resMissing.json();
    assert.equal(jsonMissing.code, "invalid_request");

    const invalidJsonReq = makeStreamRequest({ rawBody: "{not-json" });
    const resInvalidJson = await handleProxyRequest(invalidJsonReq, BASE_ENV);
    assert.equal(resInvalidJson.status, 400);
    const jsonInvalid = await resInvalidJson.json();
    assert.equal(jsonInvalid.code, "invalid_request");
  });

  it("returns 413 payload_too_large when request body exceeds MAX_BODY_BYTES", async () => {
    const oversizedReq = makeStreamRequest({
      body: {
        targetOrigin: "https://api.openai.com",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "openai",
        body: { prompt: "x".repeat(2048) },
      },
    });
    const res = await handleProxyRequest(oversizedReq, {
      ...BASE_ENV,
      MAX_BODY_BYTES: "512",
    });
    assert.equal(res.status, 413);
    const json = await res.json();
    assert.equal(json.code, "payload_too_large");
    assert.equal(json.retryable, false);
  });

  it("blocks SSRF private/loopback/link-local/metadata IPs, userinfo, query/fragment, and targetOrigin mismatch", async () => {
    const blockedOrigins = [
      "https://10.0.0.1",
      "https://172.16.0.1",
      "https://192.168.1.10",
      "https://169.254.169.254",
      "https://127.0.0.1",
      "http://127.0.0.1:8787",
      "http://localhost:8787",
      "https://[::1]",
      "https://[fc00::1]",
      "https://[fe80::1]",
      "https://[::ffff:127.0.0.1]",
      "https://[::ffff:169.254.169.254]",
      "https://user:pass@api.openai.com",
      "https://api.openai.com?foo=bar",
      "https://api.openai.com#frag",
      "http://api.openai.com",
      "https://metadata.google.internal",
    ];

    for (const badOrigin of blockedOrigins) {
      const check = validateTargetOrigin(badOrigin, { allowLoopbackDev: false });
      assert.equal(check.ok, false, `Expected ${badOrigin} to be blocked`);
    }

    // Request with private IP against openai-chat
    let fetched = false;
    const ssrfReq = makeStreamRequest({
      body: {
        targetOrigin: "https://169.254.169.254",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "openai",
        body: { model: "demo" },
      },
    });
    const ssrfRes = await handleProxyRequest(ssrfReq, BASE_ENV, async () => {
      fetched = true;
      return new Response("should not happen");
    });
    assert.equal(ssrfRes.status, 403);
    assert.equal(fetched, false);
    const ssrfJson = await ssrfRes.json();
    assert.equal(ssrfJson.code, "ssrf_blocked");

    // Valid public HTTPS origin, but mismatches route's allowedOrigin
    const mismatchReq = makeStreamRequest({
      body: {
        targetOrigin: "https://evil.example.com",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "openai",
        body: { model: "demo" },
      },
    });
    const mismatchRes = await handleProxyRequest(mismatchReq, BASE_ENV, async () => {
      fetched = true;
      return new Response("should not happen");
    });
    assert.equal(mismatchRes.status, 403);
    assert.equal(fetched, false);
    const mismatchJson = await mismatchRes.json();
    assert.equal(mismatchJson.code, "target_origin_not_allowed");

    // Path traversal blocked
    const traversalReq = makeStreamRequest({
      body: {
        targetOrigin: "https://api.openai.com",
        upstreamPath: "/v1/chat/completions/../../secret",
        providerProtocol: "openai",
        body: { model: "demo" },
      },
    });
    const traversalRes = await handleProxyRequest(traversalReq, BASE_ENV);
    assert.equal(traversalRes.status, 403);
    assert.equal((await traversalRes.json()).code, "upstream_path_not_allowed");
  });

  it("allows http://127.0.0.1 and http://localhost only when ALLOW_LOOPBACK_DEV=true", async () => {
    assert.equal(
      validateTargetOrigin("http://127.0.0.1:8787", { allowLoopbackDev: true }).ok,
      true,
    );
    assert.equal(
      validateTargetOrigin("http://localhost:8787", { allowLoopbackDev: true }).ok,
      true,
    );
    // Still blocks non-loopback HTTP even when ALLOW_LOOPBACK_DEV=true
    assert.equal(
      validateTargetOrigin("http://10.0.0.1:8787", { allowLoopbackDev: true }).ok,
      false,
    );
    assert.equal(
      validateTargetOrigin("http://api.openai.com", { allowLoopbackDev: true }).ok,
      false,
    );

    const customRoutes = JSON.stringify([
      {
        routeId: "local-dev",
        providerProtocol: "openai_compatible",
        allowedOrigin: "http://127.0.0.1:8787",
        allowedPathPrefixes: ["/v1/chat/completions"],
        upstreamAuthMode: "bearer",
      },
    ]);

    const req = makeStreamRequest({
      routeId: "local-dev",
      body: {
        targetOrigin: "http://127.0.0.1:8787",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "openai_compatible",
        body: { model: "local-model" },
      },
    });

    const res = await handleProxyRequest(
      req,
      {
        ...BASE_ENV,
        ALLOW_LOOPBACK_DEV: "true",
        CUSTOM_ROUTES_JSON: customRoutes,
      },
      async (url) => {
        assert.equal(url, "http://127.0.0.1:8787/v1/chat/completions");
        return new Response("data: [DONE]\n\n", {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      },
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "data: [DONE]\n\n");
  });

  it("enforces X-AIQMeter-Proxy-Token when PROXY_TOKEN is configured", async () => {
    assert.equal(timingSafeEqualString("secret-token", "secret-token"), true);
    assert.equal(timingSafeEqualString("secret-token", "secret-tokeN"), false);
    assert.equal(timingSafeEqualString("short", "longer-token"), false);

    const envWithToken = { ...BASE_ENV, PROXY_TOKEN: "ptok_super_secret_123" };

    // Missing token -> 401
    const resMissing = await handleProxyRequest(makeStreamRequest(), envWithToken);
    assert.equal(resMissing.status, 401);
    assert.equal((await resMissing.json()).code, "proxy_auth_failed");

    // Wrong token -> 401
    const resWrong = await handleProxyRequest(
      makeStreamRequest({ proxyToken: "ptok_wrong" }),
      envWithToken,
    );
    assert.equal(resWrong.status, 401);
    assert.equal((await resWrong.json()).code, "proxy_auth_failed");

    // Valid token -> 200
    const resValid = await handleProxyRequest(
      makeStreamRequest({ proxyToken: "ptok_super_secret_123" }),
      envWithToken,
      async () => new Response("data: ok\n\n", { status: 200 }),
    );
    assert.equal(resValid.status, 200);
  });

  it("injects protocol-specific upstream auth headers and strips client-supplied extra headers", async () => {
    const cases = [
      {
        routeId: "openai-chat",
        targetOrigin: "https://api.openai.com",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "openai",
        expectedHeader: ["authorization", "Bearer sk-key-openai"],
        upstreamKey: "sk-key-openai",
      },
      {
        routeId: "deepseek-chat",
        targetOrigin: "https://api.deepseek.com",
        upstreamPath: "/v1/chat/completions",
        providerProtocol: "deepseek",
        expectedHeader: ["authorization", "Bearer sk-key-deepseek"],
        upstreamKey: "sk-key-deepseek",
      },
      {
        routeId: "anthropic-messages",
        targetOrigin: "https://api.anthropic.com",
        upstreamPath: "/v1/messages",
        providerProtocol: "anthropic",
        expectedHeader: ["x-api-key", "sk-key-anthropic"],
        extraExpectedHeader: ["anthropic-version", "2023-06-01"],
        upstreamKey: "sk-key-anthropic",
      },
      {
        routeId: "google-gemini",
        targetOrigin: "https://generativelanguage.googleapis.com",
        upstreamPath: "/v1beta/models/gemini-2.5-flash:streamGenerateContent",
        providerProtocol: "google",
        expectedHeader: ["x-goog-api-key", "sk-key-google"],
        upstreamKey: "sk-key-google",
      },
    ];

    for (const tc of cases) {
      let capturedHeaders = null;
      let capturedRedirect = null;

      const req = makeStreamRequest({
        routeId: tc.routeId,
        upstreamKey: tc.upstreamKey,
        proxyToken: "ptok_123",
        extraHeaders: {
          Cookie: "session=should-not-forward",
          "X-Custom-Client-Header": "leak-attempt",
        },
        body: {
          targetOrigin: tc.targetOrigin,
          upstreamPath: tc.upstreamPath,
          providerProtocol: tc.providerProtocol,
          body: { stream: true },
        },
      });

      const res = await handleProxyRequest(
        req,
        { ...BASE_ENV, PROXY_TOKEN: "ptok_123" },
        async (_url, init) => {
          capturedHeaders = new Headers(init?.headers);
          capturedRedirect = init?.redirect;
          return new Response("data: ok\n\n", { status: 200 });
        },
      );

      assert.equal(res.status, 200);
      assert.equal(capturedRedirect, "manual");
      assert.equal(capturedHeaders.get(tc.expectedHeader[0]), tc.expectedHeader[1]);
      if (tc.extraExpectedHeader) {
        assert.equal(
          capturedHeaders.get(tc.extraExpectedHeader[0]),
          tc.extraExpectedHeader[1],
        );
      }
      assert.equal(capturedHeaders.get("x-aiqmeter-upstream-key"), null);
      assert.equal(capturedHeaders.get("x-aiqmeter-proxy-token"), null);
      assert.equal(capturedHeaders.get("cookie"), null);
      assert.equal(capturedHeaders.get("x-custom-client-header"), null);
    }
  });

  it("streams SSE chunks in exact order without buffering and sets no-store / X-Accel-Buffering headers", async () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const expectedChunks = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      "data: [DONE]\n\n",
    ];

    let pushNext;
    let index = 0;
    const upstreamStream = new ReadableStream({
      start(controller) {
        pushNext = () => {
          if (index < expectedChunks.length) {
            controller.enqueue(encoder.encode(expectedChunks[index]));
            index += 1;
          } else {
            controller.close();
          }
        };
        pushNext();
      },
    });

    const res = await handleProxyRequest(
      makeStreamRequest(),
      BASE_ENV,
      async () =>
        new Response(upstreamStream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream; charset=utf-8" },
        }),
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Accel-Buffering"), "no");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
    assert.match(res.headers.get("X-AIQMeter-Request-Id") ?? "", /^req_/);

    // Read chunk-by-chunk while upstream is still producing, proving zero full-body buffering
    const reader = res.body.getReader();
    const received = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received.push(decoder.decode(value));
      pushNext();
    }

    assert.deepEqual(received, expectedChunks);
  });

  it("maps upstream 429 to ADR-005 rate_limited JSON with retryable=true and Retry-After passthrough", async () => {
    const res = await handleProxyRequest(
      makeStreamRequest(),
      BASE_ENV,
      async () =>
        new Response(JSON.stringify({ error: { message: "Too many requests" } }), {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "12",
          },
        }),
    );

    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Retry-After"), "12");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);

    const json = await res.json();
    assert.equal(json.code, "rate_limited");
    assert.equal(json.retryable, true);
    assert.equal(json.upstreamStatus, 429);
    assert.match(json.requestId, /^req_/);
    assert.equal(json.requestId, res.headers.get("X-AIQMeter-Request-Id"));
  });

  it("maps upstream 401 to authentication_failed JSON with retryable=false", async () => {
    const res = await handleProxyRequest(
      makeStreamRequest(),
      BASE_ENV,
      async () => new Response("Unauthorized", { status: 401 }),
    );

    assert.equal(res.status, 401);
    const json = await res.json();
    assert.equal(json.code, "authentication_failed");
    assert.equal(json.retryable, false);
    assert.equal(json.upstreamStatus, 401);
    assert.match(json.requestId, /^req_/);
  });

  it("blocks upstream 3xx redirects without following or leaking Location", async () => {
    const res = await handleProxyRequest(
      makeStreamRequest(),
      BASE_ENV,
      async (_url, init) => {
        assert.equal(init?.redirect, "manual");
        return new Response(null, {
          status: 302,
          headers: { Location: "http://169.254.169.254/latest/meta-data/" },
        });
      },
    );

    assert.equal(res.status, 502);
    assert.equal(res.headers.get("Location"), null);
    const text = await res.text();
    assert.equal(text.includes("169.254.169.254"), false);
    const json = JSON.parse(text);
    assert.equal(json.code, "upstream_redirect_blocked");
    assert.equal(json.retryable, false);
    assert.equal(json.upstreamStatus, 302);
  });

  it("never echoes X-AIQMeter-Upstream-Key or X-AIQMeter-Proxy-Token in response body or headers", async () => {
    const secretUpstreamKey = "sk-live-DO-NOT-ECHO-1234567890";
    const secretProxyToken = "ptok-live-DO-NOT-ECHO-ABCDEF";

    const res = await handleProxyRequest(
      makeStreamRequest({
        upstreamKey: secretUpstreamKey,
        proxyToken: secretProxyToken,
      }),
      { ...BASE_ENV, PROXY_TOKEN: secretProxyToken },
      async () =>
        new Response(
          `Invalid API key provided: ${secretUpstreamKey} (token ${secretProxyToken})`,
          { status: 401 },
        ),
    );

    assert.equal(res.status, 401);
    const rawBody = await res.text();
    assert.equal(rawBody.includes(secretUpstreamKey), false);
    assert.equal(rawBody.includes(secretProxyToken), false);

    for (const [, value] of res.headers.entries()) {
      assert.equal(value.includes(secretUpstreamKey), false);
      assert.equal(value.includes(secretProxyToken), false);
    }
  });
});
