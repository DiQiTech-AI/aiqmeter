# AIQMeter Privacy Policy / 隐私政策

**Effective Date / 生效日期**: 2026-12-29  
**Application / 应用名称**: AIQMeter (`ai.diqitech.aiqmeter`)  
**Developer / 开发者**: DiQiTech AI  
**Contact / 联系方式**: bladebai@gmail.com  

---

## English Version

### 1. Overview
AIQMeter is a local-first AI performance and capability benchmarking utility for iOS, Android, and Web. We do **not** require user accounts, do **not** run developer-controlled telemetry or advertising SDKs, and do **not** collect or upload your API keys or benchmark history to our servers.

### 2. Data Stored Locally on Your Device
- **API Keys & Optional Proxy Tokens**:
  - On **iOS and Android**, secrets are stored exclusively on your device using hardware-backed OS secure storage (`expo-secure-store` — Apple Keychain / Android Keystore), strictly separated from benchmark history databases.
  - On **Web**, secrets are kept in volatile in-memory JavaScript state for the active browser session only and are never written to `localStorage`, `sessionStorage`, or `IndexedDB`.
- **Benchmark History & Reports**:
  - Run metadata, latency/throughput statistics, AIQ scores, and redacted model outputs are stored locally on your device (`expo-sqlite` on iOS/Android, `IndexedDB` on Web). You can delete any record at any time inside the app.

### 3. Third-Party AI Model Providers You Configure
AIQMeter only sends network requests when you explicitly initiate a connectivity test or benchmark run:
- **Direct Mode (Default)**: Requests are sent directly from your device to the AI provider endpoint you configured (e.g., OpenAI, Anthropic, Google Gemini, DeepSeek, or your custom OpenAI-compatible server). Your data is governed by that provider's privacy policy.
- **Optional CORS Proxy Mode**: If you explicitly configure and acknowledge your own proxy URL (for example, a self-hosted Cloudflare Worker), requests are routed through your proxy.
- **Optional LLM-as-a-Judge**: Open-ended rubric grading is opt-in and requires explicit consent in the app before sending benchmark prompts and candidate outputs to the judge provider you selected. Your API keys are never embedded in prompts or exported reports.

### 4. Tracking, Analytics & Ads
- AIQMeter performs **zero cross-app tracking** (`NSPrivacyTracking = false`), embeds **no advertising SDKs**, and collects **no personal analytics**.

### 5. Exports & Sharing
Exports (JSON, Markdown, and Share Cards) are generated locally on your device using a strict allowlist and secret-redaction filter. No export is ever uploaded automatically.

### 6. Contact
If you have privacy questions or requests, please contact us at **bladebai@gmail.com** or open an issue at https://github.com/DiQiTech-AI/aiqmeter/issues.

---

## 中文版本

### 1. 概述
AIQMeter 是一款面向 iOS、Android 与 Web 的本地优先 AI 模型性能与智商评测工具。本应用**不强制注册登录**、**不接入广告或行为追踪 SDK**，也**不向开发者服务器收集或上传您的 API Key 或跑分历史**。

### 2. 仅存储在您设备本地的数据
- **API Key 与可选代理令牌**：
  - 在 **iOS / Android 移动端**，密钥仅通过系统硬件级安全存储（`expo-secure-store`，即 iOS Keychain / Android Keystore）保存在本机，与评测历史数据库严格隔离。
  - 在 **Web 浏览器端**，密钥仅驻留在当前页面内存中，绝不写入 `localStorage`、`sessionStorage` 或 `IndexedDB`。
- **评测记录与报告**：
  - 跑分配置、首字延迟（TTFT）、吞吐速度、AIQ 评分及脱敏后的答题记录仅保存在本地设备（移动端使用 `expo-sqlite`，Web 端使用 `IndexedDB`），您可随时在应用内删除。

### 3. 向您自选第三方模型服务商发送的数据
仅当您主动点击“一键连通性测试”或“开始跑分”时，应用才会发起网络请求：
- **直连模式（默认）**：请求从您的设备直接发往您配置的模型接口（如 OpenAI、Anthropic、Google Gemini、DeepSeek 或自定义 OpenAI-Compatible 服务），受对应服务商隐私条款约束。
- **可选代理模式**：仅在您主动填写并确认信任自建代理地址时，流量才经由该代理转发。
- **可选裁判模型（LLM-as-a-Judge）**：开放题裁判默认需您显式勾选同意后才会启用，仅发送题目与模型回答给您选定的裁判模型，绝不发送任何 API Key。

### 4. 追踪与广告
本应用不进行任何跨应用追踪，不采集个人身份信息，无第三方广告与统计埋点。

### 5. 联系我们
如对隐私保护有任何疑问，请联系 **bladebai@gmail.com** 或访问 https://github.com/DiQiTech-AI/aiqmeter/issues。
