<div align="center">

<img src="site/assets/icon.png" alt="AIQMeter" width="96" height="96" />

# AIQMeter

**Cross-Platform AI Model Speed & 5-Dimension IQ Benchmark Instrument**  
*iOS · Android · Web — Local-First, Deterministic, Auditable*

**English** | [简体中文](README.zh-CN.md)

[![Web App](https://img.shields.io/badge/Web%20App-aiqmeter.diqitech.ai-10b981?style=flat-square)](https://aiqmeter.diqitech.ai/)
[![Product Page](https://img.shields.io/badge/Website-diqitech.ai%2Faiqmeter-38bdf8?style=flat-square)](https://diqitech.ai/aiqmeter/)
[![Release](https://img.shields.io/badge/Release-v1.0.0%20(Android%20APK)-34d399?style=flat-square)](https://github.com/DiQiTech-AI/aiqmeter/releases/tag/v1.0.0)
[![Platform](https://img.shields.io/badge/Platforms-iOS%20%7C%20Android%20%7C%20Web-818cf8?style=flat-square)](#quick-start)
[![Core Tests](https://img.shields.io/badge/Core%20Tests-80%20Passing-10b981?style=flat-square)](#verification--testing)

</div>

---

**AIQMeter** (`AI` + `IQ` + `Meter`) is a cross-platform (**iOS, Android, and Web**) benchmarking application for objectively measuring and comparing the **streaming speed** and **multi-dimensional intelligence (AIQ)** of cloud and local LLMs.

Built with **strict TypeScript**, **Expo SDK 58 + Expo Router**, **Tamagui v3**, and **react-native-svg**, its core benchmarking engine lives in a zero-platform-dependency pure TypeScript package (`packages/core` / `@aiqmeter/core`) completely decoupled from the UI.

- **App Name**: `AIQMeter`
- **Mobile Bundle ID / Application ID**: `ai.diqitech.aiqmeter`
- **Web App**: https://aiqmeter.diqitech.ai
- **Product Showcase**: https://diqitech.ai/aiqmeter/
- **Android APK Download**: [Release v1.0.0](https://github.com/DiQiTech-AI/aiqmeter/releases/tag/v1.0.0)

<p align="center">
  <img src="site/assets/report-overview.png" alt="AIQMeter Evaluation Report Dashboard" width="92%" />
</p>

---

## Key Features

### 1. Multi-Provider & Local LLM Configuration (`/providers`)
- **Broad Model Coverage**: Out-of-the-box presets for **OpenAI**, **Anthropic (Claude)**, **Google (Gemini)**, **DeepSeek**, and any **OpenAI-Compatible** endpoint (`Base URL` + `API Key` + `Model Name`), including local inference servers such as **oMLX** and **Ollama**.
- **Local-First Key Isolation**:
  - **iOS & Android**: API keys and optional proxy tokens are stored strictly on-device in hardware-backed secure storage (`expo-secure-store` — Apple Keychain / Android Keystore), separated from benchmark history databases.
  - **Web**: Keys live strictly in active tab memory and are cleared on page refresh — never written to `localStorage`, `sessionStorage`, or `IndexedDB`.
- **One-Click Streaming Connectivity Probe**: Validates endpoint configuration, streaming SSE delivery, visible-token output (with token headroom for reasoning/thinking models), and classifies `401`, `429`, timeout, stream protocol errors, and `cors_suspected`.
- **Optional Web CORS Proxy (`proxy/`)**: Reference Cloudflare Worker implementing ADR-005 (exact `Origin` allowlist, SSRF protection, 3xx redirect blocking, zero secret logging, true SSE streaming passthrough).

### 2. Streaming Performance Benchmark (`/benchmark`)
- **Monotonic-Clock Streaming Metrics**:
  - **TTFT (Time To First Token)**: Measured to the first non-empty visible text delta — explicitly excluding heartbeats, role frames, and hidden `reasoning_content` / thinking deltas (ADR-004).
  - **Throughput (tokens/s)**: Calculated strictly from eligible visible-output token counts over active generation time; never mixes reasoning-bundled counts or fakes throughput from SSE chunk counts.
  - **Total Latency & Stability**: Single-round quick mode (`1x`) and multi-round mode (`3x` / `5x`) with **Mean**, **Min/Max**, **P95** (nearest-rank), warmup exclusion, and terminal success rate.
- **Resilient Execution**: Automatic checkpoint persistence, `continue_pending` resume after interruption, exponential backoff retries on `429` / transient errors, and offline `regrade_only` re-evaluation using SHA-256 verified persisted outputs.

### 3. Transparent 5-Dimension AIQ Intelligence Evaluation (`/benchmark`)
- **Standardized Built-In Dataset (`aiqmeter-default-v1`)**: 17 structured cases (2 performance cases + 15 AIQ cases with SHA-256 integrity verification) spanning 5 equal-weight dimensions:
  1. **Logic & Reasoning** (`logic_reasoning`)
  2. **Mathematics** (`mathematics`)
  3. **Coding** (`coding`)
  4. **Instruction Following** (`instruction_following`)
  5. **Factuality & Anti-Hallucination** (`factuality`)
- **Dual-Track Grading**:
  - **Objective Cases**: Deterministic automated verifiers (`exact_text`, ReDoS-safe `regex`, `numeric` tolerance, `json_deep_equal`, `multiple_choice`, and extensible `code_test`).
  - **Open-Ended Cases**: Opt-in **LLM-as-a-Judge** gated by explicit user consent, locked to `temperature: 0`, requiring structured rubric criteria scores and non-empty evidence.
- **Transparent AIQ v1.0.0 Scoring**: Computes an interpretable `0–100` composite AIQ score and per-dimension scores. Missing or incomplete dimensions are marked `Ineligible (N/A)` — never silently coerced to `0`.

### 4. Visual Reports, Fair Multi-Model Comparison & Demo Mode (`/reports`, `/compare`)
- **Rich Single-Run Report**: Interactive `0–100` AIQ Gauge, 5-dimension SVG Radar Chart, performance KPI cards, and expandable per-case redacted outputs + grading evidence.
- **ADR-002 Fair Side-by-Side Comparison**: Select 2+ runs to overlay models on a colorblind-safe radar chart (distinct colors + solid/dashed strokes) and horizontal performance bar charts. Enforces strict comparability checks (dataset version, cases, rounds, generation parameters, eligibility) and marks low-sample P95 (`n < 20`) transparently.
- **Safe Exports & Share Cards**: One-click JSON, Markdown, Share Card, and anonymous summary exports filtered through an allowlist and secret-redaction pass.
- **Built-In Demo Mode (No API Key Required)**: Load two pre-verified, ADR-002 comparable demo runs directly from the Home screen to inspect every chart and report immediately.

<p align="center">
  <img src="site/assets/compare-radar.png" alt="AIQMeter Multi-Model Radar Comparison" width="48%" />
  <img src="site/assets/mobile-native.png" alt="AIQMeter Native iOS and Android Apps" width="48%" />
</p>

### 5. Pre-Wired Architecture Extensions
- **On-Device Local AI Runtime**: `LocalRuntimeProvider` & `LocalRuntimePort` interfaces ready for `llama.rn` / `ExecuTorch`.
- **Custom Dataset Import**: Versioned `DatasetSchema` and Zod validator (`validateDataset`) with integrity hashing.
- **Public Leaderboard Export**: Strictly allowlisted `AnonymousLeaderboardSubmission` DTO and `LeaderboardSubmissionPort`.

---

## Repository Structure

```text
aiqmeter/
├── apps/mobile/        # Cross-platform Expo SDK 58 app (iOS, Android, Web · Expo Router + Tamagui + SVG)
├── packages/core/      # Pure TypeScript benchmark & AIQ scoring engine (@aiqmeter/core, zero platform deps)
├── proxy/              # Cloudflare Worker Web CORS Proxy v1 & zero-dep contract tests
├── site/               # Static bilingual product landing page deployed to diqitech.ai/aiqmeter
└── docs/               # Architecture baseline, Privacy Policy, Support FAQ, Store Release Checklist
```

---

## Quick Start

### Try on Android Immediately
Download `AIQMeter-v1.0.0-android-arm64-v8a.apk` from [GitHub Releases](https://github.com/DiQiTech-AI/aiqmeter/releases/tag/v1.0.0) and install on any 64-bit (`arm64-v8a`) Android device.

### Run Locally from Source
**Prerequisites**: Node.js `22.13+` / `24.3+` / `26.x` and `npm 11+`.

```bash
# 1. Clone and install workspace dependencies
git clone https://github.com/DiQiTech-AI/aiqmeter.git
cd aiqmeter
npm install

# 2. Start the Web development server
npm run web

# Or export a static Web bundle (output: apps/mobile/dist)
npm run web:export
```

### Native iOS & Android Builds
Requires Xcode (for iOS) or Android Studio / SDK + JDK 17 (for Android), or EAS Build (`apps/mobile/eas.json`).

```bash
# Local iOS Simulator build & run
npm exec --workspace apps/mobile -- expo run:ios

# Local Android Emulator / device build & run
npm exec --workspace apps/mobile -- expo run:android
```

### Optional Web CORS Proxy (Cloudflare Workers)
To benchmark browser-restricted cloud APIs from Web without CORS errors, deploy your own worker instance from [`proxy/`](proxy/README.md):

```bash
cd proxy
npx wrangler deploy
```

---

## Verification & Testing

```bash
# Strict TypeScript check across all workspaces
npm run typecheck

# Pure TypeScript core engine unit tests (80 tests) & coverage
npm run test --workspace packages/core
npm run test:coverage --workspace packages/core

# Web CORS Proxy v1 contract tests (14 tests, zero external deps)
node --test proxy/test/worker.test.mjs

# Expo configuration health check
npm run doctor
```

---

## Documentation

- [Architecture Specification (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)
- [Privacy Policy (`docs/PRIVACY_POLICY.md`)](docs/PRIVACY_POLICY.md)
- [Support & FAQ (`docs/SUPPORT.md`)](docs/SUPPORT.md)
- [App Store & Google Play Release Checklist (`docs/STORE_RELEASE_CHECKLIST.md`)](docs/STORE_RELEASE_CHECKLIST.md)
- [Web CORS Proxy Guide (`proxy/README.md`)](proxy/README.md)
