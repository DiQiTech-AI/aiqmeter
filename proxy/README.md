# AIQMeter Web CORS Proxy v1 (Cloudflare Worker Reference)

Lightweight, zero-dependency Cloudflare Worker reference proxy implementing the **ADR-005 Web CORS Proxy Trusted Route Contract** for AIQMeter Web builds.

When a model provider does not expose browser CORS headers, users can self-host this Worker and configure it explicitly as a trusted `cors_proxy` route in AIQMeter.

---

## Features & Contract (ADR-005)

- **Endpoint**: `POST /v1/stream/:routeId` (plus `OPTIONS` CORS preflight)
- **Trusted Route Registry** (`src/routes.ts`):
  - `openai-chat` → `https://api.openai.com` (`/v1/chat/completions`, `Authorization: Bearer ...`)
  - `anthropic-messages` → `https://api.anthropic.com` (`/v1/messages`, `x-api-key` + `anthropic-version`)
  - `google-gemini` → `https://generativelanguage.googleapis.com` (`/v1beta/models/`, `/v1/models/`, `x-goog-api-key`)
  - `deepseek-chat` → `https://api.deepseek.com` (`/chat/completions`, `/v1/chat/completions`, `Authorization: Bearer ...`)
  - Extensible via `CUSTOM_ROUTES_JSON`
- **Strict JSON Payload (4-field whitelist)**:
  Only `targetOrigin`, `upstreamPath`, `providerProtocol`, and `body` are accepted. Any missing or unknown fields are rejected with HTTP `400`.
- **Unbuffered SSE Streaming**:
  Streams upstream `ReadableStream` directly to the browser with `Cache-Control: no-store`, `X-Accel-Buffering: no`, and `X-AIQMeter-Request-Id`.
- **Structured Error Mapping**:
  Client validation errors and upstream non-2xx responses are mapped into:
  ```json
  {
    "code": "rate_limited",
    "message": "Upstream returned HTTP 429.",
    "retryable": true,
    "upstreamStatus": 429,
    "requestId": "req_..."
  }
  ```
  Upstream `Retry-After` headers are preserved and exposed via `Access-Control-Expose-Headers`.

---

## Deployment (Cloudflare Workers)

1. Copy the example Wrangler configuration:
   ```bash
   cd proxy
   cp wrangler.toml.example wrangler.toml
   ```

2. Edit `wrangler.toml` and set `ALLOWED_ORIGINS` to your exact AIQMeter Web origin(s), e.g.:
   ```toml
   ALLOWED_ORIGINS = "https://aiqmeter.your-domain.com"
   ```

3. (Recommended) Configure an optional proxy access token as an encrypted Cloudflare secret:
   ```bash
   npx wrangler secret put PROXY_TOKEN
   ```

4. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```

5. In AIQMeter Web Provider settings, select **CORS Proxy** mode, enter your deployed Worker base URL (e.g. `https://aiqmeter-cors-proxy.<subdomain>.workers.dev`), select the matching `routeId`, and acknowledge the proxy trust notice.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `ALLOWED_ORIGINS` | Yes | *(empty — denies all)* | Comma-separated exact `Origin` allowlist (e.g. `https://app.example.com,https://staging.example.com`). Wildcard `*` is rejected. |
| `PROXY_TOKEN` | No (Recommended) | *(disabled)* | Secret token required in `X-AIQMeter-Proxy-Token`. Verified using constant-time comparison. Set via `wrangler secret put PROXY_TOKEN`. |
| `CUSTOM_ROUTES_JSON` | No | *(none)* | JSON array of additional `ProxyRouteConfig` entries merged with built-in routes. Every custom `allowedOrigin` is validated against SSRF rules. |
| `ALLOW_LOOPBACK_DEV` | No | `"false"` | Set to `"true"` **only** for local development to allow `http://127.0.0.1` / `http://localhost` target origins. |
| `MAX_BODY_BYTES` | No | `"262144"` (256 KiB) | Maximum request body size in bytes (enforced on both `Content-Length` and actual streamed bytes). |
| `UPSTREAM_TIMEOUT_MS` | No | `"60000"` (60 s) | Upstream fetch abort timeout in milliseconds. |

---

## Security Boundaries & Trust Model

- **Zero Secret Logging / Zero Echo**: The proxy never logs `X-AIQMeter-Upstream-Key`, `X-AIQMeter-Proxy-Token`, `Authorization`, or request bodies. Upstream error bodies are cancelled and never echoed back to the client.
- **Explicit Trust Boundary**: Because the browser sends `X-AIQMeter-Upstream-Key` to the proxy so the proxy can authenticate to the upstream provider, **only use a proxy instance that you own and trust**.
- **Exact CORS Allowlist**: Never emits `Access-Control-Allow-Origin: *` or `Access-Control-Allow-Credentials`. Always sends `Vary: Origin`.
- **SSRF & Redirect Protection**:
  - Enforces `https:` (except `http://127.0.0.1` / `http://localhost` when `ALLOW_LOOPBACK_DEV=true`).
  - Blocks userinfo, query strings, fragments, path traversal (`..`), private IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.0.0/16`), loopback (`127.0.0.0/8`, `::1`), IPv6 ULA (`fc00::/7`), IPv6 link-local (`fe80::/10`), and IPv4-mapped IPv6 addresses.
  - Client `targetOrigin` is only a secondary check against the server-configured route's `allowedOrigin`.
  - Upstream fetches enforce `redirect: "manual"` and reject all `3xx` redirects (`upstream_redirect_blocked`).
- **Clean-Room Header Forwarding**: Arbitrary client headers (including `Cookie`, `X-Forwarded-For`, etc.) are never forwarded upstream.

---

## Contract Tests

Run the zero-dependency Node test suite from the repository root:

```bash
node --test proxy/test/worker.test.mjs
```
