# AIQMeter v2.0 Architecture & Delivery Plan

**Decision baseline · 2027-01-02 · `v2.0` at `98b0d41` · owner `cto_v2`**

Keep all delivery on `v2.0`. Freeze `main`, the v1 store submissions and production deployments. This plan takes PRD §4 scope from the assignment because the checkout contains no separate tracked PRD. [The existing architecture](ARCHITECTURE.md) governs ADR-002 through ADR-006. The changes below are v2 contracts. Paths marked as new are proposed.

| Sequence | Decision | Reason to gate the next step |
| --- | --- | --- |
| V2-M1 | Pin immutable dataset content to every new run. | Recovery, fair comparison and public eligibility all need the same identity. |
| V2-M2 | Publish opt-in aggregates through a dedicated Worker and Supabase PostgreSQL with RLS. | Verify the privacy boundary before enabling writes. |
| V2-M3 | Ship direct local server selection first, then opt-in native GGUF builds. | Keep Web, Expo Go and the standard build independent of native inference. |
| V2-M4 | Qualify upgrades, privacy, platform builds and rollback together. | Release each surface only with evidence from its actual target. |

Keep `apps/mobile → @aiqmeter/core` one-way. Core owns deterministic validation, comparison, scoring, projections and protocol handling in ES2022. Adapters own files, network, credentials, clocks, databases and native code. Expo Router screens compose features. Share pure contracts with the Worker through the Core public entry point. Never import app code into the Worker or give it a provider credential.

## V2-M1 · Custom datasets

### Storage and identity

[DatasetRepositoryPort](../packages/core/src/ports/repositories.ts) exposes only `getDataset(id, version?)` and `listDatasets()`. [CoreRuntime](../apps/mobile/src/services/core-runtime.ts) currently constructs a one-element repository from `DEFAULT_BENCHMARK_DATASET`. The [Web](../apps/mobile/src/adapters/history.web.ts) and [native](../apps/mobile/src/adapters/history.native.ts) history adapters store runs and checkpoints. Neither implements dataset writes.

* Keep that read port. Add an app `DatasetLibrary` extending it with `insert(validatedDataset)`, `remove(ref)`, `getActive()` and `setActive(ref)`. Use `DatasetRef = { id: DatasetId, version: string, sha256: Sha256 }`. Compose read-only built-ins with `adapters/datasets/` implementations via `createCoreRuntime`. Require explicit versions for execution. A versionless lookup with several matches returns null.
* Create separate schema-v1 `aiqmeter_datasets` IndexedDB and `aiqmeter_datasets.db` SQLite stores. Keep `datasets(id, version, sha256, payload, importedAt)` with composite primary key and singleton `active` ref together. Insert, compare-and-delete and change selection transactionally. Use an IndexedDB readwrite transaction or SQLite transaction and bound values. Avoid migrating history or duplicating active state in prefs. On quota, migration or parse failure preserve existing data, show recovery/export guidance and keep built-ins usable.
* Reserve all built-in IDs across versions. Same custom ID/version and digest is an idempotent import. Different content under an occupied key requires a new version. After deletion, an old run still requires its original digest. Never relink by name, case ID or version alone. Revalidate persisted content and recompute its digest before use.

### Import and manage

1. **Benchmark → Datasets → Import JSON** opens File and Paste tabs. Web uses a single `<input type="file" accept=".json,application/json">` and bounded byte reads. Native uses [expo-document-picker](https://docs.expo.dev/versions/latest/sdk/document-picker/) with `multiple: false`, `copyToCacheDirectory: true` and `expo-file-system`. Read only the picked copy, clean it in `finally`, treat cancel as no change. Both support manual multiline paste, with no automatic clipboard reads. Add these Expo dependencies in M1.
2. **Validate** locally. Proposed import limits are 2 MiB UTF-8, 500 cases, depth 32 and 64 KiB per prompt. Check reported file size first, enforce actual bytes as read, strip one BOM and reject malformed UTF-8. Use a bounded JSON parser with source offsets and duplicate-key detection before recursive validation. Reject dangerous dictionary keys and unknown schema fields before Zod can strip them. Limit IDs to 1–96 ASCII letters, digits, dot, dash and underscore. Enforce positive bounded timeouts (≤300 s) and max output (≤8192 tokens when supplied). Never silently rewrite generation options.
3. In new Core `datasets/import.ts` call [validateDataset](../packages/core/src/datasets/validator.ts) with `allowedHarnesses: []` for imports. It checks `aiqmeter.dataset` / `1.0`, nonempty cases, unique case and criterion IDs, objective points, rubric weights/ranges, harnesses, regex safety and optional integrity. No imported code runs. Keep `isSafeRegexPattern` (512-character and 1000 quantifier bounds, flags and syntax checks). Its heuristics cannot guarantee bounded execution. For v2 accept imported regex only from a parsed linear subset of anchors, literals and simple character classes with fixed repeats, expanded length ≤512 and flags limited to `i` and `m`. Reject all other constructs before grading. Cap regex input at 64 KiB and fail oversized attempts explicitly. Preserve reviewed built-in verifiers.
4. On failure show a count and first 50 issues with one-based line/column, path, code and localized remedy. Map Zod paths such as `cases[2].evaluation.verifier.pattern` to token spans, use the parent for missing fields, and show path only when unmappable. Select an issue to focus the editable text. Keep it in memory for correction, clear on cancel, never log it. No partial imports.
5. On success use `computeDatasetIntegrityDigest` on the validated value. It hashes UTF-8 canonical JSON with sorted object keys, preserved array order and top-level `integrity` excluded. Reject a declared mismatch. Attach `{algorithm:"sha256", digest}` if absent. Show `summarizeDataset` counts, missing dimensions, judge requirements, license and digest before **Save** or **Save and select**. The hash verifies content consistency only.
6. **Library** lists built-in/custom, name, ID, version, case counts and active marker. Inspect opens read-only prompts, generation, warmup, verifier/rubric and digest. **Download template** supplies a validated editable one-case example with a fresh custom ID and no integrity. **Export JSON** includes integrity and explicitly warns that prompts and expected answers are included. Use Web Blob download and revoke the URL. On native share a temporary JSON file via `expo-sharing` with cleanup after handoff. Existing `features/export/share-io.native.ts` shares text. Keep dataset export separate from redacted run export.
7. **Delete** is custom-only. Show linked run count and consequences, block active execution using that ref, require confirmation, then remove content and reset the selected ref to built-in atomically if needed. Keep history intact. Deleted datasets leave descriptive cards and a **Reimport matching JSON** action for recovery. Recheck refs on focus and before start for changes in another tab.

### Run, recover and compare

[BenchmarkWorkbenchScreen](../apps/mobile/src/app/benchmark/index.tsx) gets a selector above suite mode. Replace both default constants in [useBenchmarkWorkbench](../apps/mobile/src/state/benchmark-store.ts) with the resolved selection. Recompute summary, cases and planned calls for 1/3/5 rounds. Disable missing suites and require both kinds for Full. Warn that missing dimensions or skipped judge rounds prevent a total. Show the candidate destination before sending prompts. Reset judge consent on dataset or judge change. Imported judge IDs are labels mapped only to the explicitly selected judge. Never resolve credentials from imported text.

| Boundary | Required change |
| --- | --- |
| [Benchmark orchestration](../apps/mobile/src/features/benchmark/orchestrator.ts) | Pass the captured ref in `ExecuteBenchmarkInput`. Lock selection during execution. Replace `resolveDataset`'s silent default fallback with `dataset_invalid` for missing or mismatched refs. Reject incomplete or duplicate case resolution and restore plan order. In `listRecoverableRuns`, resolve each run separately. Continue and regrade must verify that same ref before any call. Keep output hash checks for regrade. |
| [RunPlan](../packages/core/src/types/run.ts) and [runner](../packages/core/src/engine/runner.ts) | Require `datasetSha256` in new `CreateRunPlanInput`, copy to plan and include in `computeCheckpointStateHash`. Preserve the current ordered `{id,version,generation}` generation hash independently. Update demo creation and fixtures. Read old plans with an optional field. For digestless history allow display/export only, label identity unverified and require a fresh run for ranking, submission or recovery. Never rewrite old checkpoint hashes. |
| [Reports](../apps/mobile/src/app/reports/index.tsx) | Replace the merged case-ID map with lookup by full ref then case ID. On missing content show stored IDs and scores without attaching another dataset's prompts. Show version and short digest with full copy action. |
| [Compare](../apps/mobile/src/app/compare/index.tsx) | Move both comparability checks into one pure Core function returning reason codes per metric. Today AIQ checks ID/version and performance checks run separately. Apply the shared checks below before rendering any overlay, ranked bar, delta or winner. |

**ADR-002 decision table** applies across all selected runs, with at least two required.

| Metric | Required evidence |
| --- | --- |
| Every comparison | Identical ID, version, present matching digest, equal unique case sets (compare sorted arrays, avoid delimiter joins), planned logical rounds and generation hash. |
| AIQ radar and ranking | Shared checks plus equal algorithm version and weights, every score `eligible === true` with finite non-null total. |
| Latency and TTFT | Shared checks plus same known platform, connection mode and warmup policy, with valid samples for the displayed metric. Performance-only runs need no AIQ score. |
| TPS | Latency methodology plus matching token precision/source and reasoning scope. Use only terminal successful non-warmup performance units with eligible visible counts. Exclude mixed or unknown profiles. |

On mismatch show specific reasons and side-by-side raw cards marked **Not directly comparable**. Missing metrics display N/A. Mark each P95 with fewer than 20 valid samples as insufficient for stability conclusions. Never compute a score in the UI.

## V2-M2 · Anonymous public AIQ leaderboard

### Service boundary

Create a new npm workspace `leaderboard/` with an independently deployed Worker at **https://aiqmeter-api.diqitech.ai**. A route on the existing host saves DNS and deployment setup but shares a credential-bearing service's configuration, logs and rollback. [proxy/src/worker.ts](../proxy/src/worker.ts) handles `/v1/stream/:routeId`, upstream keys and optional proxy tokens. [routes.ts](../proxy/src/routes.ts), [security.ts](../proxy/src/security.ts) and [wrangler.toml](../proxy/wrangler.toml) restrict origins, targets and paths. Leave **https://aiqmeter-proxy.diqitech.ai** unchanged. No forwarding between services.

Use the existing Supabase account for managed PostgreSQL. The isolated Worker owns consent checks, validation, rate limits and publication. PostgreSQL owns uniqueness, retention data and percentile computation. This adds a cross-service request and a privileged secret. Keep database traffic to a single projected insert on the normal submission path, an hourly rollup and cached snapshot reads. No leaderboard accounts, raw public reads or client SDK access to Supabase.

Store `SUPABASE_SERVICE_ROLE_KEY` only in the leaderboard Worker's environment-specific secret binding. [Supabase service credentials bypass RLS](https://supabase.com/docs/guides/getting-started/api-keys). Isolate the project from unrelated data and rotate the key independently. Use a dedicated server client against a fixed `SUPABASE_URL`, with session persistence and refresh disabled. Construct fresh requests for allowlisted Data API operations. Never forward inbound headers, cookies, IPs, access tokens or request bodies. Never expose the key to `proxy/`, Expo, the site, public environment variables, source control or logs.

[Core export](../packages/core/src/export/leaderboard.ts) already checks consent and eligibility and builds the [v1 DTO and port](../packages/core/src/types/score.ts). It carries a free-form model, whole performance and score objects, app version, timestamps, nonce and a client-computed fingerprint. It omits dataset SHA-256 and comparable run configuration. Keep v1 local for compatibility. Add `LeaderboardSubmissionV2`, a closed runtime decoder, `buildLeaderboardSubmissionV2` and `LeaderboardSubmissionPortV2.submit(dto)` with the existing result union. Construct every field explicitly. Neither v1, `RunResult`, nor [the report exporter](../packages/core/src/export/exporter.ts) is a network payload.

### Consent and wire contract

In Reports offer **Submit anonymously** only for qualifying runs, with an explanation for disabled states. Build a local preview listing all metrics, profile, model, retention and the public aggregation threshold. Require a fresh unchecked consent box and **Confirm upload** per run. Judge consent and sharing are independent. Cancel makes no request. No background retries, telemetry, prefetch of write tokens or automatic upload. Save only local submission state for that run. Explain that there is no user identity for later lookup or individual recall.

After confirmation, `POST /v2/tickets` with an empty body returns `{ticket, expiresIn:300}`. Use a Worker-signed random single-use ticket with expiry, no client attributes. Send it only as `X-AIQMeter-Ticket` on `POST /v2/submissions`. Require UTF-8 JSON ≤4096 bytes measured while reading. The following example defines **all** required keys including nested keys. Reject extra or duplicate keys, missing fields, coercions and non-finite values.

```json
{
  "schemaVersion": "2.0",
  "submissionId": "17418646-62ba-47db-8cda-642febed1ac8",
  "consent": { "granted": true, "policyVersion": "lb-1" },
  "modelId": 1,
  "profileId": 1,
  "datasetId": "aiqmeter-default-v1",
  "datasetVersion": "1.0.0",
  "datasetSha256": "af54a5eeee9d715438177a797455c6d7ce947eea43c9845682c23f41ec468f9d",
  "generationSha256": "1616172da07b7498c7bb203047af36ac1dd1674de8a5c36458285f51e6604334",
  "algorithmVersion": "aiq-v1.0.0",
  "eligible": true,
  "totalAIQ": 80,
  "dimensions": {
    "logic_reasoning": 80,
    "mathematics": 80,
    "coding": 80,
    "instruction_following": 80,
    "factuality": 80
  },
  "platform": "web",
  "route": "direct",
  "ttftMs": 410,
  "tps": 36.5,
  "tokenSource": "provider_usage"
}
```

* All strings are shown literals except the per-run random lowercase UUIDv4, `platform ∈ {web,ios,android}`, `route ∈ {direct,cors_proxy}` and the token enum below. The client generates an independent submission ID once and reuses it for explicit retries. No durable client ID. Never send keys, tokens from providers, prompts, outputs, arbitrary labels, device details, identifiers of local objects, URLs, judge text, timestamps, case records, IP or endpoint/device fingerprints.
* Start with a version-controlled catalog shared by Core and Worker. Proposed model IDs 1 and 2 map exactly to cloud OpenAI `gpt-4.1` and DeepSeek `deepseek-chat` in `services/provider-service.ts`. Enforce vendor/model pairs and approved routes locally. No arbitrary aliases, demo runs, custom servers or local paths. Confirm catalog availability before launch. Add entries through reviewed releases only.
* Profile 1 fixes the exact dataset and generation hashes above, Full, quick (one round), ordered 17 built-in cases, `exclude_marked_warmup`, five equally weighted dimensions and a single catalog judge (model 1) across all five judged cases. The hashes were reproduced with `summarizeDataset` and `createRunPlan` at the baseline. Pin values independently in the server catalog. New combinations get new profile IDs and separate aggregates. The client checks completed status, provenance, plan, terminal attempts, judge evidence and recomputed Core score. Unknown history and missing evidence fail closed. The Worker checks profile literals and allowlists without receiving case data. Publish the judge identity in methodology and flag self-judging when candidate and judge coincide.
* Require both true flags, exact policy and algorithm, five unrounded normalized scores in [0,100], and a total in [0,100] exactly matching [Core scoring](../packages/core/src/scoring/aiq.ts) `roundHalfUp(sum(dimension * 0.2), 2)` in Core dimension order. Profile 1 has one measured performance unit after warmup. Use `performance.ttftMs.mean` and `performance.throughputTokensPerSecond.mean` only for sample count 1 and valid streaming. TTFT is null or integer milliseconds rounded to nearest in [0,300000]. TPS is null or a positive number ≤100000 rounded to two decimals. Non-null TPS requires TTFT and `tokenSource` of `provider_usage` or `exact_tokenizer` with eligible visible output. Otherwise both TPS and source are null. Missing metrics contribute no speed sample.

### Abuse controls and data lifetime

1. Accept browser writes only from `https://aiqmeter.diqitech.ai`, reads there and from `https://diqitech.ai`. Use allowlisted preflight, `Vary: Origin`, no credentials, no referrer and no redirects. Native requests may lack Origin. Enforce the same server rules regardless of CORS. Reject cookies, authorization and proxy key headers. Disable request/body tracing, access-log exports and identifier-bearing exceptions. Keep aggregate status counters. Disclose transient edge IP processing and verify hosting log retention before enabling ingestion. Application storage and payloads contain zero PII.
2. Limit ticket issuance to 5/min and submissions to 10/min per transient edge key derived from the trusted connecting IP with a rotating minute key. Never persist, log or send IPs or derived rate-limit keys to Supabase. [Worker rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) are approximate per location and shared networks can hit them. Verify signature and expiry, then enforce one accepted insert per ticket globally with a unique digest. No embedded client secret. Put validation, insert and scheduled refresh behind separate handlers in `leaderboard/src/worker.ts`.
3. After validation hash the random submission UUID, ticket and canonical closed body separately with SHA-256. Use the submission hash as the receipt. Insert into `lb_samples` once, relying on both unique constraints. On a uniqueness conflict compare stored hashes server-side. An identical retry returns the same receipt without adding weight. Reject changed content under the same ID and spent tickets for different submissions. Request a fresh ticket only on explicit retry after expiry. Return 201/200 `{accepted:true,receiptId}`, 400/413/422 invalid, 403 consent/ticket, 409 conflict, 429 with Retry-After, 503 unavailable. Use fixed error codes and localized messages. Never echo input or database errors. All POST responses are no-store.
4. Reject impossible ranges and contradictory fields. Flag sudden volume spikes or extreme shifts for review using cohort counts and medians. Freeze publication of affected cohorts pending review, retain the prior dated snapshot only within its expiry. These checks cannot prove a client ran the model or prevent coordinated fabrication. Label results **self-reported**, with `n` counting runs, never people.

### Supabase PostgreSQL schema and RLS

Apply the following blocks together in a transaction under `leaderboard/supabase/migrations/` on PostgreSQL 15+. Keep one project per environment. The Worker maps the checked dataset digest, generation hash, algorithm, judge, rounds and consent version to immutable profile 1. Changing a catalog ID or profile requires a reviewed migration and matching Worker release. Store only the projection below. The database supplies the receipt hour. No raw payload column is permitted on samples.

```sql
CREATE TABLE public.lb_samples (
  submission_hash text PRIMARY KEY CHECK (submission_hash ~ '^[0-9a-f]{64}$'),
  ticket_hash text NOT NULL UNIQUE CHECK (ticket_hash ~ '^[0-9a-f]{64}$'),
  body_hash text NOT NULL CHECK (body_hash ~ '^[0-9a-f]{64}$'),
  received_hour timestamptz NOT NULL DEFAULT date_trunc('hour', now(), 'UTC'),
  profile_id smallint NOT NULL CHECK (profile_id = 1),
  model_id smallint NOT NULL CHECK (model_id IN (1, 2)),
  platform text NOT NULL CHECK (platform IN ('web', 'ios', 'android')),
  route text NOT NULL CHECK (route IN ('direct', 'cors_proxy')),
  total_aiq numeric(5,2) NOT NULL CHECK (total_aiq BETWEEN 0 AND 100),
  logic_reasoning double precision NOT NULL CHECK (logic_reasoning BETWEEN 0 AND 100),
  mathematics double precision NOT NULL CHECK (mathematics BETWEEN 0 AND 100),
  coding double precision NOT NULL CHECK (coding BETWEEN 0 AND 100),
  instruction_following double precision NOT NULL CHECK (instruction_following BETWEEN 0 AND 100),
  factuality double precision NOT NULL CHECK (factuality BETWEEN 0 AND 100),
  ttft_ms integer CHECK (ttft_ms BETWEEN 0 AND 300000),
  tps numeric(8,2) CHECK (tps > 0 AND tps <= 100000),
  token_source text CHECK (token_source IN ('provider_usage', 'exact_tokenizer')),
  CHECK ((tps IS NULL) = (token_source IS NULL)),
  CHECK (tps IS NULL OR ttft_ms IS NOT NULL)
);
CREATE INDEX lb_samples_hour ON public.lb_samples (received_hour);

CREATE TABLE public.lb_snapshot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  as_of_hour timestamptz NOT NULL,
  rows_json jsonb NOT NULL CHECK (jsonb_typeof(rows_json) = 'array')
);

ALTER TABLE public.lb_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lb_snapshot ENABLE ROW LEVEL SECURITY;
CREATE POLICY block_client_samples ON public.lb_samples
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY block_client_snapshot ON public.lb_snapshot
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.lb_samples, public.lb_snapshot
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.lb_samples TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.lb_snapshot TO service_role;
```

The [RLS policies](https://supabase.com/docs/guides/database/postgres/row-level-security) deny client reads and mutations even if table grants drift. Leave client grants revoked and create no public write RPC or owner-privileged view. Restrict access to the aggregate view too. Only the Worker publishes a checked snapshot. Keep these objects out of Realtime publications.

### Aggregation and read surfaces

At UTC hour H PostgreSQL computes the preceding 720 **closed** hours in one statement. Expand each run into six capability metrics plus available speed samples. Null grouping keys pool capability across platforms and routes. TTFT is split by platform and route, TPS also by token source. The Worker receives one aggregate result even for an empty window.

```sql
CREATE VIEW public.lb_rollup WITH (security_invoker = true) AS
WITH bounds AS (
  SELECT date_trunc('hour', now(), 'UTC') AS h
), metrics AS (
  SELECT s.profile_id, s.model_id, m.metric, m.platform, m.route,
         m.source, m.val
  FROM public.lb_samples AS s
  CROSS JOIN bounds AS b
  CROSS JOIN LATERAL (VALUES
    ('aiq', s.total_aiq::double precision, NULL, NULL, NULL),
    ('logic_reasoning', s.logic_reasoning, NULL, NULL, NULL),
    ('mathematics', s.mathematics, NULL, NULL, NULL),
    ('coding', s.coding, NULL, NULL, NULL),
    ('instruction_following', s.instruction_following, NULL, NULL, NULL),
    ('factuality', s.factuality, NULL, NULL, NULL),
    ('ttft', s.ttft_ms::double precision, s.platform, s.route, NULL),
    ('tps', s.tps::double precision, s.platform, s.route, s.token_source)
  ) AS m(metric, val, platform, route, source)
  WHERE s.received_hour >= b.h - interval '720 hours'
    AND s.received_hour < b.h AND m.val IS NOT NULL
), stats AS (
  SELECT profile_id, model_id, metric, platform, route, source,
         count(*) AS n, avg(val) AS mean,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY val) AS p50,
         CASE WHEN metric IN ('ttft', 'tps') AND count(*) >= 20
              THEN percentile_cont(0.95) WITHIN GROUP (ORDER BY val)
         END AS p95
  FROM metrics
  GROUP BY profile_id, model_id, metric, platform, route, source
  HAVING count(*) >= 5
)
SELECT b.h AS as_of_hour,
       COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM stats AS s), '[]'::jsonb)
         AS groups_json
FROM bounds AS b;

REVOKE ALL ON public.lb_rollup FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.lb_rollup TO service_role;
```

Use [continuous percentiles](https://www.postgresql.org/docs/current/functions-aggregate.html) for the public distribution across runs. For inputs 1 through 20, P50 is 10.5 and P95 is 19.05. Local per-run reports keep their existing nearest-rank calculation. Each group needs five valid samples, and speed P95 stays null until 20. No arbitrary time slices or raw drilldowns. Round display numbers only after aggregation.

The hourly scheduled Worker reads `lb_rollup` once, checks group completeness and outliers, maps capability P50 to median and builds only the response fields below. Upsert the singleton snapshot in one transaction, serialize refreshes and discard older results. Abort publication on error or timeout. Serve the last approved snapshot for at most two hours from its cutoff, then return unavailable. Bound cache lifetime by that expiry. Purge samples older than the window in bounded batches on a separate hourly cleanup path even if publication fails. Monitor job duration, row counts, storage and database egress.

`GET /v2/leaderboard` reads only the published snapshot and returns `{schemaVersion:"2.0",asOfHour,windowHours:720,rows}` with rows `{profileId,modelId,n,aiq,dimensions,ttft,tps}`. AIQ and each named dimension hold `{median,mean}`. Speed arrays hold `{platform,route,n,p50,p95}` plus source for TPS. Suppressed P95 is null. Cache for five minutes with ETag. Sort by median AIQ descending, break ties by model ID within a profile.

New `apps/mobile/src/app/leaderboard/index.tsx` and a read-only section in `site/index.html` consume only this GET. Show methodology, as-of, 30-day window, n, dimension details, comparable speed filters, loading, insufficient data, offline and stale states. Add bilingual strings to the existing `site/app.js` translation flow, style in `site/styles.css`, render labels through text nodes. Add home navigation and link the submission receipt to the public view without putting the receipt ID in the URL. No site submit form. Update [app privacy](PRIVACY_POLICY.md), [site privacy](../site/privacy.html) and store disclosures before enabling uploads. The v1 policy promises no history upload. Review Supabase log and backup retention alongside edge processing before launch.

## V2-M3 · Two ways to run locally

### Tier A — direct OpenAI-compatible servers

**Providers → Find local models** initiates discovery. Desktop means the existing Web app on a computer. Explain that loopback is the current device. On a phone offer **Connect to my computer** with one user-entered trusted LAN origin, including port. No background discovery, subnet enumeration, cloud relay or proxy fallback.

1. In new `features/discovery/` probe only loopback defaults on click, or just the entered origin. Candidate URLs are `http://127.0.0.1:<port>/v1/models` for [oMLX 8000](https://github.com/jundot/omlx), [Ollama 11434](https://docs.ollama.com/api/openai-compatibility) and [LM Studio 1234](https://lmstudio.ai/docs/developer/openai-compat/models). Port labels are hints. Normalize once to origin plus `/v1`. For LAN require HTTPS and a trusted certificate to preserve [validateEndpointUrl](../packages/core/src/providers/protocol.ts). Reject userinfo, query, fragments, unexpected paths and redirects. Support explicit loopback port override.
2. Use a dedicated bounded GET adapter with cancellation from `adapters/transport-shared.ts`. Three parallel requests maximum, 2 s absolute deadline each, 256 KiB response cap, no cookies, keys, referrer, history or request body. Cancel on dismissal or new search and ignore stale results. Current transport timeouts reset on activity. Require a hard deadline through body consumption. Parse a 200 JSON `data` array of objects with nonempty printable `id` ≤128 characters, up to 200 entries. Deduplicate by origin and ID. Render plain text. Distinguish empty, malformed, timed out, protected (401/403) and unreachable servers.
3. **Choose origin → Choose model → Test → Save** sends a disclosed connectivity prompt only to the selected server. For protected servers allow manual model entry or an explicit retry with a newly entered origin-scoped key. Follow ADR-003 storage and clear credentials on origin change. Never try cloud keys. Surface Web CORS, mixed-content and local-network permission guidance without diagnosing an opaque fetch error as a specific cause. Offer trusted HTTPS, server-side origin configuration, manual setup or native retry. Respect iOS local-network permission and Android network policy. Never globally relax cleartext rules.
4. Reuse `openai_compatible` with `connection.mode = "direct"` and [openai-compatible.ts](../packages/core/src/providers/openai-compatible.ts) for streaming. Bypass Web proxy auto-selection in `services/provider-service.ts`. Today `ProviderBase.secretRef`, runner, connectivity and judge require a secret and `buildOpenAIChatRequest` always sets Bearer. Add a discriminated direct-local branch to `OpenAICompatibleProvider` with `auth:"none"`, validated local target, no secret ref, organization or custom headers. Existing keyed providers remain keyed. Narrow the request input and resolve credentials centrally for all three call sites. Omit Authorization entirely for that branch, update readiness, eviction and delete logic, and enforce redirect refusal in both fetch adapters. Never store a placeholder key. Preserve SSE and ADR-004 streaming checks.

### Tier B — native mobile GGUF

[LocalRuntimeProvider](../packages/core/src/types/provider.ts) already carries `kind:"local_runtime"`, runtime, model, locator, options and timeout. [LocalRuntimePort](../packages/core/src/ports/transport.ts) accepts provider, messages, generation, timeout and optional cancellation. [resolveProviderRuntime](../packages/core/src/providers/registry.ts) routes to it or returns non-retryable `provider_unavailable` with `local_runtime_not_configured`. Runner, [connectivity](../packages/core/src/engine/connectivity.ts) and [judge](../packages/core/src/grading/judge.ts) have local paths. App assembly lacks the port and the provider service currently maps local models to generic compatible configuration.

**Build boundary.** Add `CoreRuntime.localRuntime?` and inject it into all three paths, including resume and regrade. New `adapters/local-runtime/` defines a pure bridge interface and unsupported stub. Web, standard native, default CI and Expo Go always resolve the stub. The stub leaves the port unset. Keep the real implementation and its own typecheck outside the mobile TS include in new `apps/mobile/native-gguf/`. Use a dedicated opt-in native build profile with pinned native dependency, config plugin/autolinking and matching binary. In a disposable build checkout only, the profile installs the pinned dependency into the mobile app before prebuild. Keep a checked dependency manifest and integrity pin under `native-gguf/` and reject unexpected versions. Keep it out of default dependencies and default plugin evaluation.

Extend the existing Expo Metro resolver for one bridge specifier, preserving default resolution elsewhere. Select the real file **only** for opted-in iOS/Android bundles with dependency present and a matching native build. TypeScript sees the stub interface in default builds. No default barrel, plugin or emitted stub references `llama.rn`. A runtime conditional around a literal import alone can still force resolution. In the real bridge, verify native capability and version before lazy loading on first use. Catch binding failures, disable the picker and explain the required build. Isolate update channels/runtime versions. Never send a native-only bundle to Expo Go. Fail the enabled build gate if the real bridge cannot load.

**Model lifecycle.** Providers → On-device models shows a bundled, reviewed manifest. Each record has immutable `id, revision, displayName, licenseUrl, httpsUrl, sizeBytes, sha256, quantization, chatTemplate, maxContext, kvBytesPerToken, scratchBytes, minRamBytes, minBridgeVersion`. Allow only approved HTTPS hosts, licenses and tested GGUF variants. Display license, size, disk and memory estimate before explicit download. No auto-download or user-controlled executable paths.

* State transitions are available → downloading → verifying → installed → loading → ready → running → releasing. Cancel or failure returns to the last safe state. Stream to a private non-backed-up `.part` file with progress and bounded writes. Require free disk ≥ remaining bytes + 256 MiB. Resume only with matching ETag, range and offset, otherwise restart. Check exact size, GGUF header and streaming SHA-256 over the whole file before atomic rename. Remove corrupt files, reconcile interrupted installs on launch and recheck integrity on load. Delete after unload, including partial files, and mark referencing providers unavailable.
* Save only `runtime:"llama.rn"`, a manifest ID and revision in `modelLocator`, public model label and bounded options alongside required provider fields. Resolve paths internally. Do not expose paths through endpoint labels, snapshots, errors or export. Provide a dedicated editor and readiness state. Distinguish local execution from a remote judge and require explicit consent before any output leaves the device.
* Before load require physical RAM ≥ `minRamBytes` and `sizeBytes + contextTokens × kvBytesPerToken + scratchBytes` ≤ the smaller of 60% of physical RAM and reported available process headroom minus 256 MiB. Treat these as conservative initial budgets. Use a native headroom probe, reject unknown budgets, validate the prompt plus output fits context, and offer a smaller context/model. Profile actual peaks on both platforms. One context and one generation at a time. Preload outside measured execution, report cold load separately and release on idle, background or memory pressure.

**Streaming and cancellation.** Wrap [llama.rn](https://github.com/mybigday/llama.rn) behind `load / generate / stop / release`. Map `initLlama`, context completion callbacks, [stopCompletion](https://github.com/mybigday/llama.rn/blob/main/src/index.ts) and context release at the pinned version. Apply the manifest chat template and generation settings, reject unsupported parameters before running. The app adapter implements `stream(request): AsyncIterable<LocalRuntimeEvent>` with a bounded async queue and generation ID. Emit ordered visible `text_delta` events and exactly one `done` on success. Filter reasoning and control metadata. Preserve text spacing, start TTFT at first visible content using the monotonic clock. Report only trustworthy token counts with source, scope and eligibility. Never count callbacks as tokens. If incremental delivery cannot be guaranteed, disable speed measurement for that backend before starting a performance suite.

Check `isCancelled` before load and subscribe via `onCancel` before any async work. User cancel, timeout, consumer return, overflow, background and memory warning share an idempotent stop path. Invalidate the generation, close the queue with the appropriate typed error, request stop, await native settlement, then release under the context lock. Drop late callbacks and never emit success after stop. Clear timers and unsubscribe in `finally`. If stop hangs, quarantine the context and require restart. Never free live memory. Keep cancellation non-retryable, distinguish timeout, and never checkpoint a partial output as successful. Resume only from the last committed logical unit.

## V2-M1 → V2-M4 · Delivery and ownership

**One writer and one independent reader.** The proposed future writer is `dev` (agy, `gemini-4-neon-medium`). The parallel reviewer is `test` (opencode, local omlx, `Qwen4-35B-A3B-oQ8e-mtp`) with an empty write set in every milestone. Tester reviews pinned revisions and supplied CI artifacts, returns reproduction steps and evidence in the report, and never writes fixtures, snapshots, caches or fixes. Dev owns tests and all generated build work in disposable CI. CTO owns only this plan. CEO reviews evidence and approves separately. No new ownership is granted by this document.

### Proposed write sets

Paths below are repo-relative. For readability `C/` expands to `packages/core/src/`, `T/` to `packages/core/test/`, and `A/` to `apps/mobile/src/`. Expand these prefixes before recording claims. A trailing `/**` claims a subtree. Each path belongs to one row. The dev integration row is a single serialized responsibility across milestones, including every shared edit and dependency change. Do not hand those paths to feature workers.

| Owner / window | Exclusive paths |
| --- | --- |
| dev · integration throughout | `package.json`, `package-lock.json`, `apps/mobile/package.json`, `apps/mobile/app.config.ts`, `apps/mobile/metro.config.js`, `apps/mobile/eas.json`, `C/index.ts`, `C/types/run.ts`, `C/engine/runner.ts`, `T/runner-checkpoint.test.ts`, `A/services/core-runtime.ts`, `A/features/benchmark/orchestrator.ts`, `A/state/benchmark-store.ts`, `A/app/_layout.tsx`, `A/app/index.tsx`, `A/app/benchmark/index.tsx`, `A/app/reports/index.tsx`, `A/i18n/index.tsx`, `apps/mobile/test/**` |
| dev · V2-M1 | `C/datasets/import.ts`, `C/datasets/index.ts`, `C/comparison/**`, `C/grading/objective.ts`, `T/datasets.test.ts`, `T/comparison.test.ts`, `A/services/demo-data.ts`, `A/adapters/datasets/**`, `A/features/datasets/**`, `A/app/datasets/**`, `A/app/compare/index.tsx` |
| dev · V2-M2 | `leaderboard/**`, `C/export/leaderboard-v2.ts`, `C/export/index.ts`, `C/types/score.ts`, `C/types/index.ts`, `T/leaderboard-v2.test.ts`, `A/features/leaderboard/**`, `A/app/leaderboard/index.tsx`, `site/index.html`, `site/app.js`, `site/styles.css`, `site/privacy.html`, `docs/PRIVACY_POLICY.md`, `docs/STORE_RELEASE_CHECKLIST.md` |
| dev · V2-M3 A and B | `C/types/provider.ts`, `C/providers/**`, `C/ports/transport.ts`, `C/engine/connectivity.ts`, `C/engine/errors.ts`, `C/grading/judge.ts`, `T/providers.test.ts`, `T/connectivity.test.ts`, `T/grading.test.ts`, `T/local-runtime.test.ts`, `A/services/provider-service.ts`, `A/app/providers/index.tsx`, `A/adapters/transport.web.ts`, `A/adapters/transport.native.ts`, `A/adapters/local-runtime/**`, `A/features/discovery/**`, `A/features/models/**`, `apps/mobile/native-gguf/**` |
| dev · V2-M4 QA | No new paths. Route fixes back to the owning row and rerun the affected gate. |
| test · every window | Read-only across all rows, including proxy regression evidence. No files. |

The V2-M2 `leaderboard/**` claim includes the Worker, `leaderboard/supabase/config.toml`, `leaderboard/supabase/migrations/**` and `leaderboard/supabase/tests/database/**`. Keep all Supabase work inside that claim. No second database owner, root Supabase directory or proxy edits.

Freeze the ref and checkpoint contract first. While test reviews M1, dev can build M2 against that contract. While test exercises M2 in staging, dev can implement Tier A then Tier B. Integrate routes, Reports, runtime injection and lockfile changes through the integration row in sequence. Pin the reviewed revision, record environment, commands, expected and observed outcomes, and invalidate stale evidence after edits. Unlisted paths need a new ownership assignment before editing.

### Verification and release gates

Run from repo root using the pinned Node/npm environment. Commands below are future dev/CI gates. The current [root scripts](../package.json) cover `apps/*` and `packages/*` only. Proxy tests run separately. M1 must add a mobile `test` script for adapter and feature fixtures. M2 must register `leaderboard`, pin the Supabase CLI and add `typecheck` and `test` scripts for the Worker and its local Supabase integration. M3 adds `verify:gguf` under mobile to typecheck the isolated bridge and test real module selection in the enabled build environment. Standard CI must run without native inference installed.

**V2-M2 database gate.** In a disposable CI checkout with Docker and a fresh, unlinked local project, run these commands from the repo root before the Worker tests. Keep the local stack running through the integration tests, including the M4 rerun. Use synthetic fixtures and local-only credentials. The [Supabase CLI database tests](https://supabase.com/docs/reference/cli/supabase-test-db) run pgTAP in the project test directory.

```sh
npx supabase --workdir leaderboard start
npx supabase --workdir leaderboard db reset
npx supabase --workdir leaderboard test db
```

Verify grants and RLS separately. Under `anon` and `authenticated` assert no access to either table or the rollup, including direct Data API inserts. Within a rolled-back test transaction grant temporary DML privileges and verify RLS still hides rows and rejects inserts. Under `service_role` verify validated inserts, duplicate races, the aggregate view, atomic publication and expiry cleanup. Inspect client bundles, proxy bindings, network captures, PostgreSQL rows and logs for leaked secrets or forbidden fields. Run `npx supabase --workdir leaderboard stop` during CI teardown.

| Gate | Commands for dev / CI | Acceptance evidence for test |
| --- | --- | --- |
| V2-M1 | `npm run typecheck` · `npm test --workspace @aiqmeter/core -- datasets comparison runner-checkpoint scoring grading` · `npm test --workspace @aiqmeter/mobile` | File and paste on Web, iOS and Android. Verify issue locations, oversized and hostile regex rejection, integrity mismatch, duplicate/collision and quota rollback. Round-trip template/export. Restart with selected ref, delete/reimport, resume/regrade and two datasets sharing case IDs. Vary each comparison field individually and check legacy history, demo and performance-only views. |
| V2-M2 | Database gate above · `npm run typecheck --workspace leaderboard` · `npm test --workspace leaderboard` · `npm test --workspace @aiqmeter/core -- export leaderboard-v2` · `npm --prefix proxy test` · `node --check site/app.js` | Cancel sends nothing. Reject v1, extra keys, wrong hashes, ineligible, forged totals, replay and expired tickets. Race concurrent retries. Test 429, CORS, window boundaries, odd/even medians, interpolated P95 (1–20 → 19.05), nulls, separate speed groups and n=4/5/19/20. App and site agree on a fixed snapshot. No write enablement before privacy and log review. |
| V2-M3 A | `npm test --workspace @aiqmeter/core -- providers connectivity grading runner-checkpoint` · `npm test --workspace @aiqmeter/mobile` · `npm run web` | Fixture and user-controlled server checks for all three presets, one explicit LAN origin, keyless and protected servers, malformed replies, denied permissions, CORS, redirect, timeout and cancel. Verify exact destinations, absent credential headers on discovery, no proxy traffic and direct streaming. |
| V2-M3 B | `npm run typecheck` · `npm run web:export` · `npm test --workspace @aiqmeter/core -- local-runtime runner-checkpoint` · enabled build only `npm run verify:gguf --workspace @aiqmeter/mobile` then from `apps/mobile` run `npx expo run:ios --device` and `npx expo run:android --device` in disposable provisioned checkouts | Inspect Web dependency graph, launch Expo Go and standard builds without bindings. Run enabled builds on physical iOS and Android. Verify offline generation, corrupt/partial download, storage and memory refusal, pressure during load, cancel before first token and mid-stream, late callbacks, unload, repeated load and checkpoint recovery. Record peak memory and cancellation latency. |
| V2-M4 QA | `git branch --show-current` · `npm ci` · V2-M2 database gate · `npm run typecheck` · `npm test` · `npm --prefix proxy test` · `npm run web:export` · `npm run doctor` · `git diff --check` · `git status --short` | Confirm `v2.0`, clean install, v1 data upgrade, independent cloud/proxy regression, bilingual and accessible screens, disabled-feature paths and no unexplained changes. Repeat M1–M3 on release candidates. Require device and staging evidence, review any doctor findings and block on unresolved privacy, data loss, score integrity or crash defects. |

Test can independently use `git status --short`, `git diff --check`, `git show --stat` and `node --check site/app.js` without mutating the checkout. Do not run installation, export or native build steps in a read-only review. [Pages](../.github/workflows/pages.yml) auto-deploys from `main`. Use isolated previews during the freeze and keep production deployment separate from QA.

**Rollback.** Gate import, leaderboard reads and writes, discovery and GGUF separately. Disable writes first on abuse or disclosure concerns. Expire stale snapshots and show unavailable. Keep stored refs and history readable if import is paused. Stop pending probes, release native contexts safely and revert to the stub build if needed. Never silently change the selected dataset, model, route or judge. Keep explicit local export and deletion available during rollback.
