# AIQMeter

**AIQMeter**（`AI` + `IQ` + `Meter`）是一款跨平台（iOS、Android、Web）的 AI 模型性能与智商综合评测应用，基于 **TypeScript 严格模式 + Expo SDK 58 + Expo Router + Tamagui v3 + react-native-svg** 构建，核心评测引擎以纯 TypeScript 独立解耦于 `packages/core`。

- **应用名称**：`AIQMeter`
- **移动端包名（Bundle ID / Application ID）**：`com.aiqmeter.app`
- **架构设计文档**：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## 核心特性（MVP）

1. **多云端模型与接口配置（`/providers`）**
   - 支持 OpenAI、Anthropic (Claude)、Google (Gemini)、DeepSeek 及任意 **OpenAI-Compatible** 自定义接口（`Base URL` + `API Key` + `Model Name`）。
   - **本地隐私安全**：iOS/Android 通过 `expo-secure-store` 加密保存密钥；Web 端默认仅驻留当前页面内存（刷新即清除，绝不写入 `localStorage` / `sessionStorage` / `IndexedDB`）。
   - **一键流式连通性测试**：校验配置与真实 SSE 首个可见文本增量，精准分类 401、429、超时、协议异常与 `cors_suspected`。
   - **Web CORS 轻量代理支持（`proxy/`）**：提供遵循 ADR-005 契约的 Cloudflare Worker 参考实现（精确 Origin allowlist、SSRF 防御、禁止 3xx 重定向、零密钥日志、原样流式透传）。

2. **性能跑分与 AI 智商评测工作台（`/benchmark`）**
   - **性能跑分**：基于单调时钟与纯字节流 SSE 解析，精确测量 **TTFT**（首个可见文本增量，排除心跳/thinking/reasoning）、**Throughput（tokens/s）**、**Total Latency**、**成功率**，支持单轮快速测试与多轮均值/P95（nearest-rank）。
   - **AI 智商评测（5 大维度内置题库 `aiqmeter-default-v1`）**：覆盖逻辑推理、数学计算、编程代码、指令遵循、事实准确性/抗幻觉（共 17 题，含 2 道性能题 + 5 维各 3 题，带 SHA-256 完整性校验）。
   - **双轨判分 + AIQ v1.0.0 算法**：6 种客观题 verifier + 需显式授权且固定 `temperature: 0` 的 `LLM-as-a-Judge`；透明可解释的 0–100 综合评分（缺测/缺维标为不合格 `null`，绝不伪造 0 分）。
   - **断点续测与仅重判**：支持运行中取消落盘 Checkpoint（`continue_pending`）以及复用持久化脱敏输出（经 SHA-256 校验）的 `regrade_only`。

3. **可视化报告、历史对比与安全导出（`/reports`、`/compare`）**
   - 单次报告：AIQ 0–100 综合得分仪表盘、5 维能力雷达图、性能指标卡、逐题脱敏输出与判分依据展开复查。
   - 横向对比：支持勾选 2 个及以上模型进行雷达图叠加与性能柱状图对比，自动执行可比性校验（条件不一致标为 `不可直接排名`，P95 样本不足 20 标明 `样本不足`）。
   - 导出与分享：默认无正文/无密钥的 JSON / Markdown 安全导出、极客风战绩分享卡片、以及匿名榜单 DTO 本地预览。

4. **未来扩展预留**
   - 端侧本地 AI Provider 接口（`LocalRuntimeProvider` / `LocalRuntimePort`，面向 `llama.rn` / `ExecuTorch`）
   - 自定义 JSON 题库导入校验器（`DatasetSchema` / `DatasetValidator`）
   - 匿名化云端排行榜上报端口（`AnonymousLeaderboardSubmission` / `LeaderboardSubmissionPort`）

## 目录结构

```text
aiqmeter/
├── apps/mobile/        # Expo SDK 58 三端应用（Expo Router + Tamagui + react-native-svg）
├── packages/core/      # 纯 TypeScript 评测引擎（@aiqmeter/core，ES2022 零平台依赖）
├── proxy/              # Cloudflare Worker Web CORS Proxy v1 参考实现与契约测试
└── docs/               # 架构基线文档（ARCHITECTURE.md）
```

## 快速开发与验证

环境要求：Node.js `22.13+` / `24.3+` / `26.x`（本仓已验证 `v26.11.1`）与 `npm 11+`。

```bash
# 安装全部 workspace 依赖（唯一根 package-lock.json）
npm install

# 全仓严格 TypeScript 类型检查
npm run typecheck

# 运行 @aiqmeter/core 单元测试与覆盖率检查
npm run test --workspace packages/core
npm run test:coverage --workspace packages/core

# 运行 Web CORS Proxy v1 契约测试（零额外依赖）
node --test proxy/test/worker.test.mjs

# Expo 工程健康检查
npm run doctor

# 静态导出 Web 站点（产出至 apps/mobile/dist）
npm run web:export

# 本地启动 Web 开发服务器
npm run web
```

> 注：iOS / Android 原生构建需完整 Xcode（26.4+）或 Android SDK 环境（或使用 EAS Build）；代理部署详见 [proxy/README.md](proxy/README.md)。
