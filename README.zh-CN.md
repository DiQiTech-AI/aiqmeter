<div align="center">

<img src="site/assets/icon.png" alt="AIQMeter" width="96" height="96" />

# AIQMeter

**跨平台 AI 模型速度与 5 维智商综合跑分仪**  
*iOS · Android · Web — 纯本地密钥隔离 · 精准流式测速 · 同口径公平对比*

[English](README.md) | **简体中文**

[![在线 Web 版](https://img.shields.io/badge/Web%20版-aiqmeter.diqitech.ai-10b981?style=flat-square)](https://aiqmeter.diqitech.ai/)
[![产品官网](https://img.shields.io/badge/产品官网-diqitech.ai%2Faiqmeter-38bdf8?style=flat-square)](https://diqitech.ai/aiqmeter/)
[![版本发布](https://img.shields.io/badge/Release-v1.0.0%20(Android%20APK)-34d399?style=flat-square)](https://github.com/DiQiTech-AI/aiqmeter/releases/tag/v1.0.0)
[![支持平台](https://img.shields.io/badge/支持平台-iOS%20%7C%20Android%20%7C%20Web-818cf8?style=flat-square)](#快速开始)
[![核心测试](https://img.shields.io/badge/Core%20单测-80%20通过-10b981?style=flat-square)](#验证与测试)

</div>

---

**AIQMeter**（`AI` + `IQ` + `Meter`）是一款跨平台（**iOS、Android、Web**）的大模型性能与智商综合评测应用，用直观的 AIQ 综合仪表盘、5 维能力雷达图与流式性能指标，帮助用户客观测试与横向对比云端及本地 AI 模型的速度与智能水平。

项目基于 **TypeScript 严格模式 + Expo SDK 58 + Expo Router + Tamagui v3 + react-native-svg** 构建；核心评测引擎以纯 TypeScript 独立解耦于 `packages/core`（`@aiqmeter/core`），零 UI 与平台依赖。

- **应用名称**：`AIQMeter`
- **移动端包名（Bundle ID / Application ID）**：`ai.diqitech.aiqmeter`
- **在线 Web 版**：https://aiqmeter.diqitech.ai
- **产品介绍页**：https://diqitech.ai/aiqmeter/
- **Android 安装包下载**：[Release v1.0.0](https://github.com/DiQiTech-AI/aiqmeter/releases/tag/v1.0.0)

<p align="center">
  <img src="site/assets/report-overview.png" alt="AIQMeter 评测报告仪表盘" width="92%" />
</p>

---

## 核心特性

### 1. 多服务商与本地模型接入（`/providers`）
- **开箱支持主流大模型**：内置 **OpenAI**、**Anthropic (Claude)**、**Google (Gemini)**、**DeepSeek** 预设，并支持任意 **OpenAI-Compatible** 自定义接口（`Base URL` + `API Key` + `Model Name`），可直接对接 **oMLX**、**Ollama** 等本地推理服务。
- **纯本地密钥隐私隔离**：
  - **iOS / Android**：API Key 与可选代理令牌均通过 `expo-secure-store`（Apple Keychain / Android Keystore）硬件级加密存储，与评测历史数据库严格隔离。
  - **Web**：密钥仅驻留在当前浏览器页面内存中，刷新即清除，绝不写入 `localStorage`、`sessionStorage` 或 `IndexedDB`。
- **一键流式连通性诊断**：验证真实 SSE 首个可见文本增量（为思考/推理模型预留足够输出预算），精准区分 `401`、`429`、超时、流协议异常与 `cors_suspected`。
- **可选 Web CORS 代理（`proxy/`）**：提供遵循 ADR-005 规范的零依赖 Cloudflare Worker 参考实现（精确 `Origin` 白名单、SSRF 防护、禁止 3xx 重定向、零密钥日志、原样 SSE 流式转发）。

### 2. 精准流式性能跑分（`/benchmark`）
- **单调时钟精密计时**：
  - **TTFT（首字延迟）**：仅统计到首个非空可见文本增量，严格排除心跳帧、角色帧及隐藏 `reasoning_content` / thinking 思考阶段（ADR-004）。
  - **生成吞吐（tokens/s）**：仅计入可信可见输出 Token 数与有效生成时间，不把隐藏推理 Token 混入可见吞吐，绝不用 SSE chunk 数伪造速度。
  - **总延迟与稳定性**：支持单轮快速模式（`1x`）及多轮模式（`3x` / `5x`），自动排除 Warmup 预热题并输出均值、极值、**P95**（nearest-rank）与终态成功率。
- **高可靠执行与断点恢复**：内置实时 Checkpoint 落盘、中断后 `continue_pending` 断点续跑、`429`/网络抖动指数退避重试，以及复用 SHA-256 校验持久化输出的离线 `regrade_only` 仅重判分。

### 3. 5 维 AIQ 智商评测与双轨判分（`/benchmark`）
- **标准化内置题库（`aiqmeter-default-v1`）**：内置 17 道结构化评测题（2 道性能基准题 + 5 大维度共 15 道智商题，附 SHA-256 完整性校验）：
  1. **逻辑推理**（`logic_reasoning`）
  2. **数学计算**（`mathematics`）
  3. **编程与代码**（`coding`）
  4. **指令遵循**（`instruction_following`）
  5. **事实准确性 / 抗幻觉**（`factuality`）
- **双轨判分机制**：
  - **客观题**：内置 6 类确定性自动校验器（精确文本、ReDoS 安全正则、数值容差、JSON 深度比对、选择题提取及可扩展代码测试端口）。
  - **开放题**：支持需显式勾选授权的 **LLM-as-a-Judge** 裁判模型，锁定 `temperature: 0`，按统一评分细则输出结构化分项得分与非空判分依据。
- **透明 AIQ v1.0.0 评分算法**：输出清晰可解释的 `0–100` 综合 AIQ 分数与 5 维子分；维度缺失或题目未完整判分时明确标为「未合格（N/A）」，绝不伪造 0 分。

### 4. 可视化报告、同口径横向对比与内置示例模式（`/reports`、`/compare`）
- **单次深度报告页**：包含 `0–100` AIQ 仪表盘、5 维能力 SVG 雷达图、性能指标卡，以及逐题脱敏输出与判分证据展开复查。
- **ADR-002 公平横向对比**：勾选 2 个及以上历史记录，以色盲友好色板与实/虚线叠加 5 维雷达图和性能对比柱状图；严格校验题库版本、轮次、生成参数与合格状态，低样本 P95（`n < 20`）自动提示「样本不足」。
- **脱敏导出与战绩分享**：支持 JSON、Markdown、极客风战绩分享卡片及标准匿名汇总导出，全部经白名单与二次密钥脱敏扫描，绝不泄露任何 Key 或端点信息。
- **内置零门槛示例模式**：无需配置 API Key，在首页点击 **「载入示例评测数据（无需 API Key）」** 即可立即体验完整的合格 AIQ 仪表盘、双模型叠加雷达图与所有导出功能。

<p align="center">
  <img src="site/assets/compare-radar.png" alt="AIQMeter 多模型横向对比雷达图" width="48%" />
  <img src="site/assets/mobile-native.png" alt="AIQMeter iOS 与 Android 原生界面" width="48%" />
</p>

### 5. 架构扩展预留
- **端侧本地 AI 跑分**：预留 `LocalRuntimeProvider` 与 `LocalRuntimePort` 流式接口，面向后续接入 `llama.rn` / `ExecuTorch`。
- **自定义题库导入**：核心层已内置版本化 `DatasetSchema` 与 Zod 校验器（`validateDataset`）。
- **匿名公开排行榜**：已定义白名单脱敏载荷 `AnonymousLeaderboardSubmission` 与 `LeaderboardSubmissionPort`。

---

## 目录结构

```text
aiqmeter/
├── apps/mobile/        # Expo SDK 58 三端应用（iOS / Android / Web · Expo Router + Tamagui + SVG）
├── packages/core/      # 纯 TypeScript 评测与 AIQ 评分内核（@aiqmeter/core，零平台依赖）
├── proxy/              # Cloudflare Worker Web CORS 代理 v1 参考实现与零依赖契约测试
├── site/               # 部署于 diqitech.ai/aiqmeter 的中英双语产品介绍静态页
└── docs/               # 架构设计基线、隐私政策、技术支持与商店上架检查清单
```

---

## 快速开始

### 直接体验 Android 真机版
前往 [GitHub Release v1.0.0](https://github.com/DiQiTech-AI/aiqmeter/releases/tag/v1.0.0) 下载 `AIQMeter-v1.0.0-android-arm64-v8a.apk`，传至任意 64 位（`arm64-v8a`）Android 手机安装即可使用。

### 从源码本地运行
**环境要求**：Node.js `22.13+` / `24.3+` / `26.x` 与 `npm 11+`。

```bash
# 1. 克隆仓库并安装 workspace 依赖
git clone https://github.com/DiQiTech-AI/aiqmeter.git
cd aiqmeter
npm install

# 2. 启动本地 Web 开发服务器
npm run web

# 或导出静态 Web 构建产物（输出目录：apps/mobile/dist）
npm run web:export
```

### 编译运行 iOS / Android 原生应用
需本机安装 Xcode（iOS）或 Android Studio / SDK + JDK 17（Android），或使用 EAS Build（`apps/mobile/eas.json`）。

```bash
# iOS 模拟器本地编译运行
npm exec --workspace apps/mobile -- expo run:ios

# Android 模拟器 / 真机本地编译运行
npm exec --workspace apps/mobile -- expo run:android
```

### 可选：部署 Web CORS 代理（Cloudflare Workers）
如需在 Web 端测试存在浏览器跨域限制的云端 API，可按 [`proxy/README.md`](proxy/README.md) 部署自有代理：

```bash
cd proxy
npx wrangler deploy
```

---

## 验证与测试

```bash
# 全仓严格 TypeScript 类型检查
npm run typecheck

# 运行 @aiqmeter/core 单元测试（80 项）与覆盖率统计
npm run test --workspace packages/core
npm run test:coverage --workspace packages/core

# 运行 Web CORS Proxy v1 契约测试（14 项，零外部依赖）
node --test proxy/test/worker.test.mjs

# Expo 工程健康检查
npm run doctor
```

---

## 相关文档

- [架构设计规格说明书（`docs/ARCHITECTURE.md`）](docs/ARCHITECTURE.md)
- [隐私政策（`docs/PRIVACY_POLICY.md`）](docs/PRIVACY_POLICY.md)
- [技术支持与常见问题（`docs/SUPPORT.md`）](docs/SUPPORT.md)
- [App Store & Google Play 上架检查清单（`docs/STORE_RELEASE_CHECKLIST.md`）](docs/STORE_RELEASE_CHECKLIST.md)
- [Web CORS 代理部署指南（`proxy/README.md`）](proxy/README.md)
