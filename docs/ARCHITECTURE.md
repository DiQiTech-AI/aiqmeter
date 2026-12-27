# AIQMeter M0 架构设计与 Step 1 初始化计划

本文是 AIQMeter M0 的技术基线。目标平台为 iOS、Android 和 Web，展示名固定为 `AIQMeter`，iOS Bundle ID 与 Android Application ID 固定为 `com.aiqmeter.app`。日期基线为 2026-12-27。

## 1. 完整的项目目录结构

### 1.1 目标目录树

```text
aiqmeter/
├── apps/
│   └── mobile/                         # Expo SDK 58 三端应用
│       ├── src/
│       │   ├── app/                    # Expo Router 文件路由，仅做页面组合
│       │   │   ├── _layout.tsx         # 根主题、错误边界、数据库启动
│       │   │   ├── index.tsx           # 首页和最近运行
│       │   │   ├── providers/          # Provider 配置与连通性测试
│       │   │   ├── benchmark/          # 测试配置、运行进度、断点恢复
│       │   │   ├── reports/            # 单次报告、逐题详情、导出和分享卡片
│       │   │   └── compare/            # 两个及以上模型横向对比
│       │   ├── components/
│       │   │   ├── charts/             # 仪表盘、雷达图、柱状图和可访问表格
│       │   │   └── ui/                 # Tamagui 设计系统封装
│       │   ├── features/               # 按业务功能组织的 hooks、状态和用例编排
│       │   ├── adapters/
│       │   │   ├── transport.native.ts # expo/fetch + ReadableStream
│       │   │   ├── transport.web.ts    # 浏览器 fetch、直连或 CORS Proxy
│       │   │   ├── secrets.native.ts   # expo-secure-store
│       │   │   ├── secrets.web.ts      # 默认仅当前页面内存
│       │   │   ├── history.native.ts   # expo-sqlite
│       │   │   ├── history.web.ts      # IndexedDB
│       │   │   ├── prefs.native.ts     # AsyncStorage
│       │   │   └── prefs.web.ts        # IndexedDB
│       │   ├── datasets/               # 随 App 发布的版本化内置题库
│       │   ├── services/               # Core 端口装配、导出和脱敏策略
│       │   ├── state/                  # 仅 UI 状态，不含评分规则
│       │   └── tamagui.config.ts       # 深色默认主题、浅色主题和媒体查询
│       ├── assets/                      # 图标、字体和启动资源
│       ├── app.config.ts               # AIQMeter、com.aiqmeter.app、插件配置
│       ├── metro.config.js              # 继承 expo/metro-config
│       ├── tsconfig.json                # Expo TS 配置并启用严格规则
│       └── package.json                 # @aiqmeter/mobile workspace
├── packages/
│   └── core/                            # 纯 TypeScript 评测内核
│       ├── src/
│       │   ├── types/
│       │   │   ├── provider.ts          # Provider 与 SecretRef
│       │   │   ├── benchmark.ts         # 题目、验证器、评分细则和数据集
│       │   │   ├── run.ts               # 运行、事件、错误、指标和 checkpoint
│       │   │   ├── score.ts             # AIQ 算法与匿名上报 DTO
│       │   │   └── index.ts             # 类型的唯一公共出口
│       │   ├── ports/                   # 无平台类型的依赖倒置接口
│       │   │   ├── clock.ts             # 单调时钟
│       │   │   ├── transport.ts         # AsyncIterable<Uint8Array> 字节流
│       │   │   ├── token-counter.ts     # 精确 tokenizer 或 usage 计数
│       │   │   ├── repositories.ts      # 题库、历史和 checkpoint 接口
│       │   │   └── secrets.ts           # 只按 SecretRef 读取，不返回到结果
│       │   ├── providers/               # 请求映射和 SSE/JSON 协议解析
│       │   │   ├── openai.ts
│       │   │   ├── anthropic.ts
│       │   │   ├── google.ts
│       │   │   ├── deepseek.ts
│       │   │   └── openai-compatible.ts
│       │   ├── engine/                  # 调度、重试、流式测速和 checkpoint
│       │   ├── grading/                 # 客观验证器与 LLM Judge 编排
│       │   ├── scoring/                 # 版本化 AIQ 计算
│       │   ├── datasets/                # Schema、校验入口和题库选择
│       │   ├── export/                  # 安全投影、JSON/Markdown DTO
│       │   └── index.ts                 # @aiqmeter/core 源码公共出口
│       ├── test/                         # 固定时钟、流分片、评分和恢复测试
│       ├── package.json                 # 源码导出，MVP 阶段 private
│       ├── tsconfig.json                # ES2022，无 DOM/Node/React Native 类型
│       └── vitest.config.ts             # Node 环境的 Core 单测
├── docs/
│   └── ARCHITECTURE.md                  # 本文
├── package.json                         # private、npm workspaces、统一脚本
├── package-lock.json                    # 仓库唯一 lockfile
├── tsconfig.base.json                   # strict 共享规则
└── .nvmrc                               # 经验证的 Node LTS 补丁版本
```

### 1.2 边界与依赖方向

依赖方向固定为 `apps/mobile -> @aiqmeter/core`。Core 不导入 React、React Native、Expo、DOM、Node 内建模块或任何存储 SDK。其 `tsconfig` 只包含 `ES2022` lib，并通过 `ClockPort`、`HttpTransport`、`SecretStore`、`RunRepository`、`CheckpointRepository` 与 `TokenCounter` 获取外部能力。`HttpTransport` 使用自定义请求和 `AsyncIterable<Uint8Array>`，因此 Core 不暴露 `Request`、`Response` 或 `ReadableStream` 等运行时类型。

App 负责平台适配、权限、持久化、导航和呈现。`.native.ts` 与 `.web.ts` 在同一端口后替换实现。Provider 协议编码、SSE 解码、判分和 AIQ 算法留在 Core。UI 不能自行重算分数，导出层也只能消费 Core 的安全投影。

MVP 中 `@aiqmeter/core` 直接导出 `src/index.ts`，使 Metro 和 Vitest 使用同一份源码。SDK 52 以后，使用 `expo/metro-config` 的 npm workspace 可由 Expo 自动配置 Metro，无需手写 `watchFolders` 或 `nodeModulesPaths`。参见 [Expo monorepo 指南](https://docs.expo.dev/guides/monorepos/)。若出现重复 React，只允许从根依赖和 workspace 版本对齐入手，不添加宽泛的 resolver 别名掩盖问题。

未来的 `apps/web-next` 和 `apps/cli` 只需实现相同端口并依赖 Core。Next.js 适配浏览器或服务端传输，CLI 适配 Node HTTP、文件 SecretStore 和终端事件订阅。Core 发布为独立包时，将入口切换为构建后的 ESM 与声明文件，公开类型和端口保持兼容。

## 2. 核心 TypeScript 数据模型（Strict Mode）

以下代码块是一个完整、连续且可独立通过严格类型检查的模型。落地时可按注释边界拆到 `packages/core/src/types/`，再由 `types/index.ts` 统一导出。所有 ID 均为不透明标识。`SecretMaterial` 和 `SecretRef` 只存在于 Provider 配置仓与 SecretStore 边界。`RunResult`、进度事件和历史记录只能包含无密钥的 `ProviderSnapshot`，导出必须进一步转换成不带本地 ID 的 `ExportProviderProjection`。

```typescript
// packages/core/src/types/index.ts
export type Brand<T, Name extends string> = T & { readonly __brand: Name };

export type ProviderId = Brand<string, "ProviderId">;
export type SecretRef = Brand<string, "SecretRef">;
export type DatasetId = Brand<string, "DatasetId">;
export type CaseId = Brand<string, "CaseId">;
export type RunId = Brand<string, "RunId">;
export type AttemptId = Brand<string, "AttemptId">;
export type IsoDateTime = Brand<string, "IsoDateTime">;
export type Sha256 = Brand<string, "Sha256">;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | { readonly [key: string]: JsonValue }
  | readonly JsonValue[];

export interface SecretReference {
  readonly ref: SecretRef;
  readonly purpose: "provider_api_key" | "judge_api_key" | "proxy_token";
  readonly storage: "secure_store" | "web_memory" | "external";
  readonly label?: string;
}

/** 只能由 SecretStore 返回。禁止序列化、日志记录或放入 RunResult。 */
export interface SecretMaterial {
  readonly ref: SecretRef;
  readonly value: string;
}

export type CloudVendor = "openai" | "anthropic" | "google" | "deepseek";

export interface CorsProxyConfig {
  readonly mode: "cors_proxy";
  readonly proxyBaseUrl: string;
  readonly routeId: string;
  readonly targetOrigin: string;
  readonly proxyTokenRef?: SecretRef;
  readonly trustAcknowledgedAt: IsoDateTime;
}

export interface DirectConnection {
  readonly mode: "direct";
}

export type ConnectionRoute = DirectConnection | CorsProxyConfig;

export interface ProviderBase {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly model: string;
  readonly secretRef: SecretRef;
  readonly connection: ConnectionRoute;
  readonly requestTimeoutMs: number;
  readonly nonSecretHeaders?: Readonly<
    Partial<Record<"OpenAI-Organization" | "OpenAI-Project" | "X-Client-Name", string>>
  >;
}

export interface CloudProvider extends ProviderBase {
  readonly kind: "cloud";
  readonly vendor: CloudVendor;
  readonly baseUrl?: string;
  readonly apiVersion?: string;
}

export interface OpenAICompatibleProvider extends ProviderBase {
  readonly kind: "openai_compatible";
  readonly baseUrl: string;
  readonly organization?: string;
}

export interface LocalRuntimeProvider {
  readonly kind: "local_runtime";
  readonly id: ProviderId;
  readonly displayName: string;
  readonly model: string;
  readonly runtime: "llama.rn" | "executorch" | "custom";
  readonly modelLocator: string;
  readonly runtimeOptions?: Readonly<Record<string, JsonValue>>;
  readonly requestTimeoutMs: number;
}

export type Provider =
  | CloudProvider
  | OpenAICompatibleProvider
  | LocalRuntimeProvider;

/** 本地运行与历史快照，导出必须另行逐字段生成 ExportProviderProjection，禁止加入 SecretRef 或 headers。 */
export interface ProviderSnapshot {
  readonly id: ProviderId;
  readonly kind: Provider["kind"];
  readonly displayName: string;
  readonly model: string;
  readonly connectionMode: ConnectionRoute["mode"] | "local";
  readonly vendor?: CloudVendor;
  readonly endpointOrigin?: string;
  readonly localRuntime?: LocalRuntimeProvider["runtime"];
}

/** 导出专用投影，不含本地 ProviderId、端点或 secret 引用。 */
export interface ExportProviderProjection {
  readonly kind: ProviderSnapshot["kind"];
  readonly displayName: string;
  readonly model: string;
  readonly connectionMode: ProviderSnapshot["connectionMode"];
  readonly vendor?: CloudVendor;
  readonly localRuntime?: LocalRuntimeProvider["runtime"];
}

export type AIQDimension =
  | "logic_reasoning"
  | "mathematics"
  | "coding"
  | "instruction_following"
  | "factuality";

export interface PromptMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface GenerationParameters {
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly topP?: number;
  readonly seed?: number;
  readonly stop?: readonly string[];
  readonly responseFormat?: "text" | "json_object";
}

export type ObjectiveVerifier =
  | {
      readonly kind: "exact_text";
      readonly expected: readonly string[];
      readonly trim: boolean;
      readonly caseSensitive: boolean;
    }
  | {
      readonly kind: "regex";
      readonly pattern: string;
      readonly flags?: string;
    }
  | {
      readonly kind: "numeric";
      readonly expected: number;
      readonly absoluteTolerance: number;
      readonly relativeTolerance?: number;
    }
  | {
      readonly kind: "json_deep_equal";
      readonly expected: JsonValue;
      readonly ignoredJsonPointers?: readonly string[];
    }
  | {
      readonly kind: "multiple_choice";
      readonly acceptedOptionIds: readonly string[];
    }
  | {
      readonly kind: "code_tests";
      readonly harnessId: string;
      readonly language: string;
      readonly timeoutMs: number;
    };

export interface JudgeCriterion {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly weight: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly anchors: Readonly<Record<string, string>>;
}

export interface JudgeRubric {
  readonly version: string;
  readonly instructions: string;
  readonly criteria: readonly JudgeCriterion[];
  readonly requireEvidence: boolean;
  readonly maxPoints: number;
}

export interface BenchmarkCaseBase {
  readonly id: CaseId;
  readonly version: number;
  readonly title: string;
  readonly prompt: readonly PromptMessage[];
  readonly generation: GenerationParameters;
  readonly tags: readonly string[];
  readonly timeoutMs: number;
}

export interface PerformanceBenchmarkCase extends BenchmarkCaseBase {
  readonly kind: "performance";
  readonly targetOutputTokens: number;
  readonly warmup: boolean;
}

export interface ObjectiveAIQCase extends BenchmarkCaseBase {
  readonly kind: "aiq";
  readonly dimension: AIQDimension;
  readonly evaluation: {
    readonly mode: "objective";
    readonly verifier: ObjectiveVerifier;
    readonly maxPoints: number;
  };
}

export interface JudgedAIQCase extends BenchmarkCaseBase {
  readonly kind: "aiq";
  readonly dimension: AIQDimension;
  readonly evaluation: {
    readonly mode: "llm_judge";
    readonly rubric: JudgeRubric;
    readonly judgeProviderId: ProviderId;
  };
}

export type AIQBenchmarkCase = ObjectiveAIQCase | JudgedAIQCase;
export type BenchmarkCase = PerformanceBenchmarkCase | AIQBenchmarkCase;

export interface DatasetSchema {
  readonly schema: "aiqmeter.dataset";
  readonly schemaVersion: "1.0";
  readonly id: DatasetId;
  readonly name: string;
  readonly version: string;
  readonly locale: string;
  readonly license?: string;
  readonly description?: string;
  readonly cases: readonly BenchmarkCase[];
  readonly integrity?: {
    readonly algorithm: "sha256";
    readonly digest: Sha256;
  };
}

export interface DatasetValidationIssue {
  readonly path: string;
  readonly code:
    | "schema_invalid"
    | "duplicate_case_id"
    | "invalid_weight"
    | "unsafe_regex"
    | "unknown_harness"
    | "integrity_mismatch";
  readonly message: string;
}

export type DatasetValidationResult =
  | { readonly ok: true; readonly dataset: DatasetSchema }
  | { readonly ok: false; readonly issues: readonly DatasetValidationIssue[] };

export interface DatasetValidator {
  validate(input: unknown): DatasetValidationResult;
}

export type RunMode =
  | { readonly kind: "quick"; readonly logicalRounds: 1 }
  | { readonly kind: "multi_round"; readonly logicalRounds: number };

export interface RetryPolicy {
  readonly maxAttemptsPerUnit: number;
  readonly initialBackoffMs: number;
  readonly maxBackoffMs: number;
  readonly jitterRatio: number;
  readonly retryableCodes: readonly RunErrorCode[];
}

export interface RunPlan {
  readonly runId: RunId;
  readonly provider: ProviderSnapshot;
  readonly datasetId: DatasetId;
  readonly datasetVersion: string;
  readonly mode: RunMode;
  readonly platform: "ios" | "android" | "web" | "unknown";
  readonly comparisonConfig: {
    readonly generationParametersSha256: Sha256;
    readonly warmupPolicy: "exclude_marked_warmup";
  };
  readonly retryPolicy: RetryPolicy;
  readonly caseIds: readonly CaseId[];
  readonly judgeConsentGranted: boolean;
  readonly createdAt: IsoDateTime;
}

export type RunErrorCode =
  | "timeout"
  | "rate_limited"
  | "authentication_failed"
  | "cors_suspected"
  | "network_interrupted"
  | "stream_protocol_error"
  | "invalid_provider_response"
  | "provider_unavailable"
  | "judge_failed"
  | "dataset_invalid"
  | "cancelled"
  | "storage_failed"
  | "unknown";

export interface RunError {
  readonly code: RunErrorCode;
  readonly phase:
    | "connectivity"
    | "request"
    | "stream"
    | "verification"
    | "judge"
    | "persistence";
  readonly message: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly providerRequestId?: string;
  readonly causeCode?: string;
}

export type TokenCountSource =
  | "provider_usage"
  | "exact_tokenizer"
  | "estimated_tokenizer"
  | "unavailable";

export interface TokenCounts {
  readonly input?: number;
  readonly output?: number;
  readonly source: TokenCountSource;
  readonly scope: "visible_output" | "includes_reasoning" | "unknown";
  readonly aggregateEligibility:
    | "eligible_visible_output"
    | "excluded_includes_reasoning"
    | "excluded_unknown";
  readonly tokenizerId?: string;
}

export interface PerformanceSample {
  readonly logicalRound: number;
  readonly attempt: number;
  readonly requestStartedAt: IsoDateTime;
  readonly timeToFirstTokenMs?: number;
  readonly generationDurationMs?: number;
  readonly totalLatencyMs: number;
  readonly throughputTokensPerSecond?: number;
  readonly tokenCounts: TokenCounts;
}

export interface RawModelOutput {
  /** Provider 完整输出经已知 secret 回显脱敏后的持久化文本。 */
  readonly text: string;
  readonly finishReason?: string;
  readonly providerResponseId?: string;
  readonly truncatedForStorage: boolean;
  readonly sha256: Sha256;
  readonly redaction: {
    readonly ruleVersion: string;
    readonly applied: boolean;
    readonly matchCount: number;
  };
}

export interface ObjectiveEvaluationEvidence {
  readonly mode: "objective";
  readonly passed: boolean;
  readonly pointsAwarded: number;
  readonly maxPoints: number;
  readonly explanation: string;
  readonly extractedValue?: JsonValue;
}

export interface JudgeCriterionScore {
  readonly criterionId: string;
  readonly score: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly evidence: readonly string[];
}

export interface JudgeEvaluationEvidence {
  readonly mode: "llm_judge";
  readonly pointsAwarded: number;
  readonly maxPoints: number;
  readonly rubricVersion: string;
  readonly judge: ProviderSnapshot;
  readonly criteria: readonly JudgeCriterionScore[];
  readonly rationale: string;
  readonly rawJudgeOutputSha256: Sha256;
}

export interface SkippedEvaluationEvidence {
  readonly mode: "skipped";
  readonly reason: "not_aiq_case" | "judge_consent_missing" | "upstream_failed";
}

export type EvaluationEvidence =
  | ObjectiveEvaluationEvidence
  | JudgeEvaluationEvidence
  | SkippedEvaluationEvidence;

export interface CaseAttemptResult {
  readonly attemptId: AttemptId;
  readonly caseId: CaseId;
  readonly logicalRound: number;
  readonly attempt: number;
  readonly status: "succeeded" | "failed" | "cancelled";
  readonly startedAt: IsoDateTime;
  readonly completedAt: IsoDateTime;
  readonly inputSha256: Sha256;
  readonly output?: RawModelOutput;
  readonly performance?: PerformanceSample;
  readonly evaluation?: EvaluationEvidence;
  readonly error?: RunError;
}

export interface MetricSummary {
  readonly sampleCount: number;
  readonly mean: number | null;
  readonly p95: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

export interface PerformanceAggregate {
  readonly eligibleTerminalUnitCount: number;
  readonly successfulUnitCount: number;
  readonly failedUnitCount: number;
  readonly successRate: number | null;
  readonly ttftMs: MetricSummary;
  readonly throughputTokensPerSecond: MetricSummary;
  readonly totalLatencyMs: MetricSummary;
  readonly excludedRetryAttemptCount: number;
  readonly excludedWarmupUnitCount: number;
  readonly excludedNonTerminalUnitCount: number;
}

export interface RunCheckpoint {
  readonly runId: RunId;
  readonly revision: number;
  readonly stateHash: Sha256;
  readonly committedAttemptIds: readonly AttemptId[];
  readonly completedUnitKeys: readonly string[];
  readonly nextPendingUnitKey?: string;
  readonly persistedAt: IsoDateTime;
  readonly resumeMode: "continue_pending" | "regrade_only";
}

export type RunProgressEvent =
  | {
      readonly type: "run_started";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly totalLogicalUnits: number;
    }
  | {
      readonly type: "unit_started";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly caseId: CaseId;
      readonly logicalRound: number;
      readonly attempt: number;
    }
  | {
      readonly type: "stream_progress";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly caseId: CaseId;
      readonly logicalRound: number;
      readonly receivedBytes: number;
      readonly visibleCharacterCount: number;
      readonly timeToFirstTokenMs?: number;
    }
  | {
      readonly type: "unit_completed";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly attemptId: AttemptId;
      readonly completedLogicalUnits: number;
    }
  | {
      readonly type: "retry_scheduled";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly caseId: CaseId;
      readonly logicalRound: number;
      readonly nextAttempt: number;
      readonly delayMs: number;
      readonly error: RunError;
    }
  | {
      readonly type: "checkpoint_saved";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly revision: number;
    }
  | {
      readonly type: "run_finished";
      readonly runId: RunId;
      readonly sequence: number;
      readonly at: IsoDateTime;
      readonly status: RunStatus;
    };

export type RunStatus =
  | "planned"
  | "running"
  | "paused"
  | "completed"
  | "completed_with_failures"
  | "cancelled"
  | "failed";

export interface DimensionScore {
  readonly dimension: AIQDimension;
  readonly earnedPoints: number;
  readonly availablePoints: number;
  readonly normalizedScore: number | null;
  readonly weight: number;
  readonly weightedContribution: number | null;
  readonly caseCount: number;
}

export interface AIQFormula {
  readonly algorithmVersion: "aiq-v1.0.0";
  readonly range: readonly [0, 100];
  readonly weights: Readonly<Record<AIQDimension, number>>;
  readonly normalization: "100 * earnedPoints / availablePoints";
  readonly aggregation: "sum(normalizedDimensionScore * dimensionWeight)";
  readonly rounding: "round_half_up_2_decimals";
  readonly missingDimensionPolicy: "ineligible_no_total";
}

export interface AIQScore {
  readonly algorithmVersion: AIQFormula["algorithmVersion"];
  readonly formula: AIQFormula;
  readonly dimensions: Readonly<Record<AIQDimension, DimensionScore>>;
  readonly totalAIQ: number | null;
  readonly eligible: boolean;
  readonly missingDimensions: readonly AIQDimension[];
  readonly scoredAt: IsoDateTime;
}

export interface RunResult {
  readonly schemaVersion: "1.0";
  readonly runId: RunId;
  readonly plan: RunPlan;
  readonly status: RunStatus;
  readonly startedAt: IsoDateTime;
  readonly completedAt?: IsoDateTime;
  readonly attempts: readonly CaseAttemptResult[];
  readonly performance: PerformanceAggregate;
  readonly aiqScore?: AIQScore;
  readonly progressLog: readonly RunProgressEvent[];
  readonly checkpoint?: RunCheckpoint;
  readonly terminalError?: RunError;
}

export interface AnonymousLeaderboardSubmission {
  readonly schemaVersion: "1.0";
  readonly submissionId: string;
  readonly runFingerprint: Sha256;
  readonly provider: {
    readonly kind: ProviderSnapshot["kind"];
    readonly vendor?: CloudVendor;
    readonly model: string;
    readonly localRuntime?: LocalRuntimeProvider["runtime"];
  };
  readonly datasetId: DatasetId;
  readonly datasetVersion: string;
  readonly performance: PerformanceAggregate;
  readonly aiqScore: AIQScore;
  readonly client: {
    readonly appVersion: string;
    readonly platform: "ios" | "android" | "web" | "unknown";
  };
  readonly consent: {
    readonly policyVersion: string;
    readonly grantedAt: IsoDateTime;
  };
  readonly nonce: string;
}

export type LeaderboardSubmissionResult =
  | { readonly accepted: true; readonly receiptId: string }
  | {
      readonly accepted: false;
      readonly code: "consent_invalid" | "schema_unsupported" | "rate_limited" | "rejected";
      readonly message: string;
      readonly retryAfterMs?: number;
    };

export interface LeaderboardSubmissionPort {
  submit(
    submission: AnonymousLeaderboardSubmission,
  ): Promise<LeaderboardSubmissionResult>;
}
```

### 2.1 类型约束与算法口径

五个维度的固定中英文对照是 `logic_reasoning` 逻辑推理、`mathematics` 数学计算、`coding` 编程与代码、`instruction_following` 指令遵循、`factuality` 事实准确性/抗幻觉。持久化和算法只使用稳定英文枚举，中文只用于本地化显示。

`Provider` 配置中的 `secretRef` 只是一把本地索引。运行开始时，App 的 SecretStore 在内存中解析它，传输适配器只在即将发请求时注入密钥。网络头、SecretMaterial、SecretRef、完整 Provider 配置和 Proxy token 都不得写入日志、运行历史或导出。`nonSecretHeaders` 是封闭白名单，明确禁止 Authorization、API Key、Cookie 和 Proxy 鉴权。`ProviderSnapshot` 是显式白名单，不允许靠对象展开生成，并用 `connectionMode` 标识直连、代理或本地运行。

流式文本先在内存中跨分片拼接，再用本次请求解析出的全部 secret material 和版本化规则扫描。持久化的 `RawModelOutput.text` 是完整输出的脱敏版本，原始未脱敏缓冲在事务提交后销毁。错误 message、Judge rationale、criterion evidence 和导出内容经过相同处理。进度事件只记录字节数、可见字符数和实时 TTFT，不记录文本片段。默认 JSON/Markdown 导出不含正文、Judge rationale 或进度日志，用户逐项启用后再做二次扫描和预览。

一个逻辑单元由 `caseId + logicalRound` 唯一确定。网络重试增加 `attempt`，但不增加样本权重。`RunPlan.platform`、生成参数指纹和 warmup 策略与题库/算法版本共同构成比较前提。性能聚合只采用非 warmup 的 performance case，并且只统计已经到达成功或失败终态的逻辑单元。AIQ case、warmup 和尚未终态的单元分别进入排除计数。较早的重试尝试进入 `excludedRetryAttemptCount`。`successRate = successfulUnitCount / eligibleTerminalUnitCount`，分母为 0 时是 `null`。mean 是最终成功样本的算术平均值。P95 使用 nearest-rank，即升序样本的第 `ceil(0.95 * n)` 个值。无有效样本时 mean、P95、min 和 max 均为 `null`，不能显示成 0。

TTFT 从传输适配器真正发出请求前的单调时钟采样开始，到协议解析器得到第一个非空、用户可见文本增量为止。角色、usage、心跳、空白控制帧和 reasoning 元数据不算首 token。该值随 `stream_progress.timeToFirstTokenMs` 实时发布。Total Latency 到厂商协议的有效结束事件。只有 EOF 而没有协议要求的结束信号时记为 `stream_protocol_error`。Generation Duration 从首个可见增量到最后一个可见增量。只有一个可见增量或窗口为 0 时吞吐量缺省。Throughput 为 `outputTokens / generationSeconds`。token 数仅接受 Provider usage、与目标模型一致的精确 tokenizer，或明确标注的 estimated tokenizer。只有 `aggregateEligibility = eligible_visible_output` 的计数进入吞吐汇总。估算 token、包含 reasoning token 的 usage 与只含可见文本的 token 不能放入同一个聚合序列。缺少可信 token 数时字段缺省，不能以 SSE chunk 数替代 token 数。

checkpoint 只在某个逻辑单元的 `CaseAttemptResult` 和聚合输入以同一事务持久化后增加 revision。中断在半条流时丢弃未提交尝试，恢复后重放该逻辑单元，因为大多数云端生成无法安全续传 token。对 Judge case，必须先把经脱敏的完整被测输出和哈希事务落盘，再发 Judge 请求。`regrade_only` 复用哈希匹配的完整持久化输出，只重新执行客观判分或 Judge。`stateHash` 防止题库、运行计划或已提交尝试被静默替换。

AIQ v1.0.0 对五个维度各赋权 20%。客观 verifier 通过时得该题满分，未通过时得 0 分，不产生主观部分分。Judge 的每项先算 `(score - minScore) / (maxScore - minScore)`，题目得分为 `rubric.maxPoints * sum(criterionWeight * normalizedCriterion) / sum(criterionWeight)`。每个 AIQ case 的所有计划 logical round 都必须产生有效评分，再以各轮平均分作为该题得分。缺任一计划轮次或缺任一题都使本次 AIQ 不合格，不能把缺测当 0，也不能忽略后对剩余题重新归一化。每个维度再按 `100 * earnedPoints / availablePoints` 标准化并计算加权和，总分范围为 0 到 100，四舍五入保留两位。任一维度 `availablePoints = 0` 时，`totalAIQ` 必须为 `null` 且 `eligible = false`。例子中五维标准分分别为 80、90、70、100、60，总分为 `80×0.2 + 90×0.2 + 70×0.2 + 100×0.2 + 60×0.2 = 80.00`。

LLM Judge 请求可能把题目与被测模型输出发送给另一个 Provider。运行前必须展示 Judge Provider、数据去向和评分细则并获得 `judgeConsentGranted`。Judge 温度固定为 0，要求结构化输出，保存评分细则版本、逐项证据、原始响应哈希和 Judge 快照，以支持审计。Judge 失败不得猜分，也不得把失败维度计为 0。criteria 权重必须大于等于 0、总和大于 0，且每个 `maxScore` 大于 `minScore`。

自定义题库导入在 MVP 只保留 `DatasetSchema`、可调用的 `DatasetValidator` 与 `DatasetValidationResult`。后续实现必须验证 Schema、ID 唯一性、权重边界、正则复杂度、代码沙箱 harness 白名单和完整性摘要。匿名榜单经 `LeaderboardSubmissionPort` 只接收 `AnonymousLeaderboardSubmission`，不含 Provider ID、SecretRef、端点或其指纹、提示文本、逐题结果、原始输出、Judge rationale、设备标识或 IP 派生字段。服务端仍需最小化访问日志，真正提交需要单独同意。

## 3. 关键技术选型与风险权衡（ADR 摘要）

### ADR-001 使用 Tamagui 作为样式与主题系统

选择 Tamagui。它用同一组主题 token、组件和 media query 处理手机竖屏与 Web 桌面宽屏，运行时主题适合默认深色、手动浅色和跟随系统三种状态。Web 页面可以在同一组件树中输出 DOM。NativeWind 的 Tailwind 心智模型和快速原型体验很好，但复合组件的类型化 variants、跨端主题 token 和图表配色仍需额外约束。

MVP 先只启用 Tamagui 运行时，不接入编译器插件。这样减少 Expo Router、Metro workspace 和 Web bundler 同时变化时的诊断面。性能基线稳定后再以单独 ADR 评估 compiler。断点建议为手机 `< 768`、平板/窄桌面 `768–1199`、宽桌面 `>= 1200`。所有布局从窄屏开始，宽屏只增加并排栏和最大内容宽度。

### ADR-002 使用 react-native-svg 和共享几何函数绘制图表

选择 `react-native-svg`。仪表盘、五维雷达叠加和性能柱状图都用 App 内纯几何函数计算路径，再由同一 SVG 组件在原生与 Web 渲染。它避免引入只支持浏览器 Canvas 或依赖 DOM 的图表库，也便于生成分享卡片。Core 只输出数值 DTO，不依赖 SVG。

图表必须同时提供文字数值、图例、色盲可辨的颜色与线型，以及可访问的表格替代。雷达图支持至少两组半透明多边形，模型数量过多时默认只展示用户选中的集合。分享卡片由同一数据模型渲染，原生和 Web 的图像捕获属于 App 能力。

报告页展示 AIQ 仪表盘、五维雷达、TTFT/Throughput/Total Latency/成功率指标卡和逐题列表。每条历史可以展开最终尝试、脱敏后的模型完整输出、客观 verifier 解释、Judge 分项依据、错误和重试轨迹。历史索引按时间、模型、题库版本和运行状态筛选，正文按需读取，避免首页加载大文本。

横向比较至少支持两个模型。AIQ 雷达只有在 dataset ID/version、AIQ algorithmVersion、题目集合、计划轮次和生成参数一致且双方结果 eligible 时叠加。延迟比较还要求同一平台、同一路由模式和相同 warmup 规则。吞吐比较要求 token source 精度等级一致，reasoning token 口径一致。P95 少于 20 个有效样本时标记“样本不足”，可以展示但不下稳定性结论。条件不满足时仍可并排查看原始卡片，UI 必须标为不可直接排名。

JSON 与 Markdown 共用版本化 Export DTO 和同一脱敏器，Provider 信息只能使用 `ExportProviderProjection`。默认内容为无本地 ID 的模型投影、题库/算法版本、聚合指标、维度分和逐题分数，不含正文、Judge rationale 或进度日志。用户可在预览中逐项加入脱敏正文与判分依据。分享卡片只呈现模型显示名、AIQ/五维分、核心性能、样本数、成功率、题库和算法版本，不带端点、Provider ID、时间精度高于日期的信息或任何 secret 引用。

### ADR-003 按数据敏感度拆分本地存储

| 数据 | iOS / Android | Web | 规则 |
|---|---|---|---|
| API Key、Judge Key、Proxy token | `expo-secure-store` | 默认只在当前页面内存 | 只有 Provider 配置仓保存 SecretRef，运行历史和导出不保存 |
| 运行、逐题结果、checkpoint | `expo-sqlite` 事务 | IndexedDB 事务 | 按 schemaVersion 迁移 |
| 主题、筛选和非敏感设置 | AsyncStorage | IndexedDB | 不得混入密钥 |

Web 页面无法提供等同 Keychain/Keystore 的保护。MVP 不把 API Key 写入 localStorage、sessionStorage、IndexedDB、Service Worker cache 或 URL。页面刷新后需重新输入。若未来提供“记住密钥”，必须先做威胁模型和单独授权设计，浏览器端加密若密钥也存于同一 origin 仍不能抵御 XSS。

移动端 SecureStore 适合小型秘密，不存历史或长文本。SQLite 写入 attempt、聚合输入和 checkpoint 时使用事务。数据库损坏或迁移失败应保留原文件并给出导出/重建提示。API Key 只在本地使用，但 Web Proxy 模式意味着用户主动选择的 Proxy 能看到上游密钥，界面必须明确这个信任边界。

### ADR-004 用 Core 字节流协议统一 SSE，并在 App 适配 fetch

Core 的 `HttpTransport` 返回状态、无秘密的响应头白名单和 `AsyncIterable<Uint8Array>`。Provider 适配器在 Core 内处理跨 chunk UTF-8、CRLF、SSE 多行 data、厂商结束事件和 JSON 错误。SSE parser 按空行提交一个事件，拼接同一事件的多行 `data:`，忽略注释行，并在 UTF-8 decoder 中保留不完整字节。流中任何厂商 error 事件立即终止尝试。已经收到的文本只可作为失败诊断，经脱敏后保存，不进入成功指标或评分。计时使用 `ClockPort.nowMonotonicMs()`，持久化时间另用 wall clock，避免系统时间调整污染延迟。首批云端产品包括 OpenAI、Anthropic Claude、Google Gemini、DeepSeek 与任意 OpenAI-Compatible 服务。

| Provider 协议 | 可见文本增量 | 正常结束 | usage 与异常 |
|---|---|---|---|
| OpenAI、OpenAI-Compatible、DeepSeek | `choices[].delta.content` 的非空文本 | `choices[].finish_reason` 后的完成帧以及 `[DONE]` | usage 只在厂商明确的 usage 字段读取，SSE `data` 错误对象映射结构化错误 |
| Anthropic Claude | `content_block_delta` 且 `delta.type = text_delta` 的 `delta.text` | `message_stop` | `message_delta.usage` 读取 output tokens，`event: error` 为失败 |
| Google Gemini | `candidates[].content.parts[]` 中 `text` 且 `thought !== true` 的增量 | 至少一个候选出现终态 `finishReason`，随后正常结束 | `usageMetadata` 读取计数，prompt feedback 或 error JSON 映射失败 |

Provider 适配器必须用录制的真实协议夹具测试。OpenAI 系协议不得把 reasoning 字段当可见文本。Claude 的 thinking delta、Gemini 的非 text part 和 `thought = true` part 同样不参与 TTFT。若某个 OpenAI-Compatible 服务声明不同终止语义，必须通过版本化适配器显式配置，不能仅凭网络 EOF 判成功。

Expo SDK 58 对应 React Native 0.88。SDK 文档给出的最低 Node 为 22.13.x，并列出 React 19.3、React Native Web 0.21、iOS 16.4+ 与 Xcode 26.4+。参见 [Expo SDK 58 版本页](https://docs.expo.dev/versions/v58.0.0/) 和 [SDK 58 发布说明](https://expo.dev/changelog/sdk-58)。在原生端显式 `import { fetch } from "expo/fetch"`，读取 `Response.body` 的 ReadableStream，再转换为 Core 字节流。即使 SDK 58 已把 `expo/fetch` 安装为原生全局 fetch，显式导入仍能防止环境开关或测试 polyfill 改变实现。Web 端使用标准浏览器 fetch 和相同转换器。`expo/fetch` 的流与标准 Streams 能力见 [Expo API 文档](https://docs.expo.dev/versions/v58.0.0/sdk/expo/)。

不得依赖旧 React Native fetch 的“完整响应后才可读”行为，也不使用 `XMLHttpRequest.onprogress` 猜测 SSE 边界。若运行时没有 `Response.body` reader，或已知适配层会缓冲完整正文，本次请求只能做连通性验证，禁止产生 TTFT、Throughput 和流式 Total Latency 跑分。设备连通性测试必须覆盖首字节、首个可见增量、Unicode 跨 chunk、服务端错误体、主动取消和中途断网。

“一键连通性测试”先做本地校验，包括 HTTPS URL、model 非空、SecretRef 可解析和 Proxy 信任已确认。开发环境只允许 `http://localhost` 或回环地址。随后发送一个低成本、确定性、最大输出 8 tokens 的流式请求，逐步验证 DNS/TLS 或浏览器 fetch、HTTP 状态、响应 MIME、协议首个可见增量、厂商正常结束事件和可用 usage。成功结果显示路由模式、HTTP/协议状态、TTFT、总延迟与 token 计数来源，不写历史正文。401、429、超时和解析失败按结构化错误展示。浏览器 fetch 抛出的普通 `TypeError` 无法区分 CORS、DNS、TLS 或离线，因此只能报告 `cors_suspected` 并提示检查开发者工具、网络和可选 Proxy，不能声称已确诊 CORS。

### ADR-005 Web CORS Proxy 使用受信路由契约

直连是 Web 默认模式。Provider 未开放浏览器 CORS 时，用户可配置一个明确受信的 Proxy Base URL。Proxy Base URL 和 target origin 必须是 HTTPS。只有本地开发可使用 HTTP 回环地址。URL 禁止 userinfo、query、fragment 和任何 API Key。契约版本为 v1。

| 请求部分 | 约束 |
|---|---|
| 路径 | `POST /v1/stream/:routeId`，routeId 只匹配服务端配置 |
| `Origin` | 浏览器自动提供，服务端按精确 allowlist 校验 |
| `Content-Type` / `Accept` | `application/json` / `text/event-stream` |
| `X-AIQMeter-Proxy-Token` | 可选 Proxy secret，只在发送时由 SecretStore 注入 |
| `X-AIQMeter-Upstream-Key` | 必选上游 secret，只在发送时由 SecretStore 注入 |
| JSON | 仅 `targetOrigin`、`upstreamPath`、`providerProtocol`、`body` 四个字段 |

下面是无 secret、使用保留示例域名的合法请求体。header 中的 secret 由运行时注入，不进入示例、日志或结果。

```json
{
  "targetOrigin": "https://api.example.com",
  "upstreamPath": "/v1/chat/completions",
  "providerProtocol": "openai",
  "body": {
    "model": "demo-model",
    "messages": [{ "role": "user", "content": "Reply with OK." }],
    "stream": true,
    "max_tokens": 8,
    "temperature": 0
  }
}
```

Proxy 必须把 `routeId` 解析为服务端配置的协议、允许目标 origin 与 path 前缀。客户端给出的 `targetOrigin` 只用于与 allowlist 二次匹配，不能成为任意转发地址。Proxy 禁止私网、link-local、重定向越界和任意请求头透传，以防 SSRF。它注入上游鉴权后立即丢弃密钥，禁止请求体和鉴权日志，并限制请求体、响应体、并发、超时与速率。

成功时 Proxy 原样流式转发 SSE，关闭响应缓冲，保留事件顺序，不把整个响应聚合后再返回。错误统一映射为完整 JSON。例如 `{"code":"rate_limited","message":"Upstream returned HTTP 429.","retryable":true,"upstreamStatus":429,"requestId":"req_01KD8Q2ZR7J5N6PM4A3C9T1VXE"}`。预检与响应只允许配置的 Web origin、`POST/OPTIONS` 和上述自定义头，暴露 `X-AIQMeter-Request-Id` 与 `Retry-After`。不使用 Cookie。客户端测得的 TTFT 包含浏览器到 Proxy 的网络和 Proxy 开销，报告必须标记 `cors_proxy`，不可与直连结果无说明混合比较。

### ADR-006 错误、重试与恢复策略

401 映射 `authentication_failed`，清除内存中的已解析 secret 并要求用户检查配置，不自动重试。429 映射 `rate_limited`，优先遵守 `Retry-After`，再应用带 jitter 的指数退避。超时、Provider 5xx 和暂时网络中断按 RetryPolicy 重试。浏览器不透明网络失败映射 `cors_suspected`，同时提示 CORS、DNS、TLS 和离线等可能原因，不盲目重试。解析错误只保留脱敏后的 request ID 和阶段。

取消与网络中断先写入失败 attempt，再原子提交 checkpoint。恢复从最后已提交逻辑单元之后开始。实时 UI 从 `RunProgressEvent` 更新，但 SQLite/IndexedDB 记录是最终事实来源。事件 sequence 必须单调递增，恢复后继续而不是归零。

### 3.1 风险清单

| 风险 | 影响 | M0 / Step 1 处理 | 放行条件 |
|---|---|---|---|
| Node 26.11.1 与 Expo CLI 周边包的组合未在本机验证 | 脚手架、Metro 或测试工具可能异常 | SDK 58 要求 Node 22.13+。RN 0.88.2 声明支持 `^22.13.0 || ^24.3.0 || >=26.0.0`。初始化前查询实际 engines 并做最小验证，失败时切换到满足 engines 的最新 Node 24 LTS 补丁 | Node/npm 版本被记录，install、typecheck、test、Web 均通过 |
| `latest`、模板和依赖随时间漂移 | 命令生成 SDK 59 或不兼容组合 | 先用 `npm view` 和 CLI help 核对，再显式使用 `default@sdk-58`，lockfile 入库 | `npx expo-doctor` 无关键错误 |
| 本机无 CocoaPods | 选用 CocoaPods 的原生依赖安装或 prebuild 失败 | `create-expo-app` 当前文档说明新项目默认倾向 Swift Package Manager，但 SDK 58 发布时 SwiftPM 路径曾处于演进期。以当日 CLI help 和实际生成的 `ios.useCocoaPods` 为准。若模板或依赖要求 Pods，安装受支持 CocoaPods 或使用 EAS Build | 明确选择 SPM 或 Pods，真机/模拟器开发构建通过 |
| 本机无 Watchman | Metro 大仓库监听性能下降，可能触发文件监视限制 | M0 可使用 Metro 自带 watcher。观察 CPU、增量刷新和 fd 使用，再决定是否安装 Watchman | 冷启动和热更新稳定，无丢文件事件 |
| Xcode 版本或 iOS SDK 低于 SDK 58 要求 | 无法本地 iOS 构建 | 初始化前运行 `xcodebuild -version`，与 SDK 58 要求的 Xcode 26.4+ 对照。必要时升级或暂用 EAS | iOS 编译和启动成功 |
| npm workspace hoist 导致重复 React 或错误解析 | Invalid hook call、Metro 找不到 Core | 仅根 lockfile，所有 workspace 对齐 React/TS。Metro 只继承 `expo/metro-config` | `npm ls react react-native` 无非预期重复项 |
| Hermes、浏览器和 Provider 的流行为不一致 | TTFT 偏差或无法流式 | 显式 expo/fetch，按字节解析，固定时钟测试加真机/浏览器集成测试 | Unicode、分片、取消、断网测试通过 |
| Proxy 看到 API Key 且可能形成 SSRF | 密钥泄露、内网探测 | 显示信任确认，服务端 route allowlist、无日志、禁重定向越界与限流 | 安全评审和代理契约测试通过 |
| LLM Judge 有偏差、漂移与额外成本 | AIQ 不稳定或不可复现 | 固定 rubric/模型快照/温度，存证据与哈希，保留客观题优先和人工复核 | 重测一致性与标注集相关性达标 |
| 原始输出可能复述密钥或个人信息 | 历史和导出泄露 | 传输头与结果严格分离，导出前扫描并默认提供去原文模式 | 泄密回归测试通过 |

Node 官方建议生产应用使用 Active LTS 或 Maintenance LTS。2026-12-27 的发布表中 Node 26 与 Node 24 都处于 LTS，但“处于 LTS”不等于所有 Expo 工具链组合均已验证。具体状态参见 [Node.js 发布表](https://nodejs.org/en/about/previous-releases)。因此 `.nvmrc` 应记录通过验收的完整补丁版本，CI 与开发机使用同一版本。

## 4. 第一步初始化 Expo 项目的执行计划

本章是下一任务的执行清单。本次 M0 只执行了文档与只读验证，未执行本章的初始化、安装、构建或 Expo 命令。基线固定为 Expo SDK 58、React Native 0.88.2、React 19.3、React Native Web 0.21 和 TypeScript `~6.0.3`。若官方 `default@sdk-58` 模板的实际 patch 更高，以模板 lock 后的 SDK 58 兼容 patch 为准，不跨到下一个 SDK。

### 4.1 按顺序执行的命令

所有命令从仓库根目录 `/Users/blade/GitHub/aiqmeter` 执行。第 1 组只核查环境，不改仓库。

```bash
git status --short --branch
git remote -v
node --version
npm --version
xcodebuild -version
command -v pod || true
command -v watchman || true
npm view expo@~58.0.0 version engines --json
npm view expo-template-default@sdk-58 version dependencies engines --json
npm view react-native@0.88.2 version engines --json
AIQM_CEA_VERSION="$(npm view create-expo-app@latest version)"
AIQM_DOCTOR_VERSION="$(npm view expo-doctor@latest version)"
npm view "create-expo-app@${AIQM_CEA_VERSION}" version engines --json
npm view "expo-doctor@${AIQM_DOCTOR_VERSION}" version engines --json
npx "create-expo-app@${AIQM_CEA_VERSION}" --help
```

确认 SDK 58 模板名称、`--no-install` 和 `--no-agents-md` 仍受支持后，在子目录生成模板。官方参数语义参见 [create-expo-app 文档](https://docs.expo.dev/more/create-expo/)。不要在仓库根执行模板生成，以免覆盖既有文件。

```bash
npx "create-expo-app@${AIQM_CEA_VERSION}" apps/mobile --template default@sdk-58 --no-install --no-agents-md
```

接着创建根 workspace、Core 包和下节列出的配置。完成 package.json 编辑后，只从仓库根安装，确保只有一个 `package-lock.json`。

```bash
npm install
npm exec --workspace apps/mobile -- expo install expo-secure-store expo-sqlite react-native-svg @react-native-async-storage/async-storage
npm install --workspace apps/mobile tamagui @tamagui/config
npm install --workspace packages/core zod
npm install --save-dev --workspace packages/core typescript@~6.0.3 @types/node vitest @vitest/coverage-v8
npm install --save-dev "expo-doctor@${AIQM_DOCTOR_VERSION}"
npm exec --workspace apps/mobile -- expo install --check
npm ls react react-native expo typescript
```

若 `npm view` 显示当前 Node 26 补丁不满足任何实际依赖的 engines，或最小安装验证在 Node 26 失败，先切换到满足 React Native 声明的最新 Node 24 LTS 补丁，再重新开始安装。不要用 `--force` 或 `--legacy-peer-deps` 绕过 engines/peer 问题。将最终通过的精确版本写入 `.nvmrc`、根 `engines`、`packageManager` 和 CI。

### 4.2 配置文件清单与关键内容

根 `package.json` 使用 private npm workspaces，并提供统一入口。

```json
{
  "name": "aiqmeter",
  "private": true,
  "workspaces": ["apps/*", "packages/*"],
  "packageManager": "npm@11.20.0",
  "engines": {
    "node": "^22.13.0 || ^24.3.0 || >=26.0.0 <27"
  },
  "scripts": {
    "typecheck": "npm run typecheck --workspaces --if-present",
    "test": "npm run test --workspaces --if-present",
    "doctor": "expo-doctor apps/mobile",
    "web": "npm run web --workspace apps/mobile",
    "web:export": "npm run web:export --workspace apps/mobile"
  }
}
```

根 `tsconfig.base.json` 至少启用以下规则。

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "useUnknownInCatchVariables": true,
    "noImplicitOverride": true,
    "verbatimModuleSyntax": true
  }
}
```

`packages/core/package.json` 在 MVP 从源码导出，workspace 依赖必须通过包名使用，不允许 App 以相对路径穿透。

```json
{
  "name": "@aiqmeter/core",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "sideEffects": false,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": {
      "types": "./src/index.ts",
      "default": "./src/index.ts"
    }
  },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json && tsc -p tsconfig.test.json",
    "test": "vitest run",
    "test:coverage": "vitest run --coverage"
  }
}
```

`packages/core/tsconfig.json` 继承根配置，设置 `lib: ["ES2022"]`、`types: []`、`rootDir: "src"`，并用 `include: ["src/**/*.ts"]` 只检查生产源码。`packages/core/tsconfig.test.json` 不能继承这个 rootDir，内容如下。

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "rootDir": ".",
    "types": ["vitest/globals", "node"]
  },
  "include": ["src/**/*.ts", "test/**/*.ts", "vitest.config.ts"]
}
```

`packages/core/vitest.config.ts` 是可执行配置。

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    env: { TZ: "UTC" },
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 }
    }
  }
});
```

Step 1 用以下 P95 函数及其单测验证 TypeScript 和 Vitest，再由首页验证包导出与 Metro 解析。

```typescript
// packages/core/src/statistics.ts
export function nearestRankPercentile(
  values: readonly number[],
  percentile: number,
): number | null {
  if (values.length === 0 || percentile <= 0 || percentile > 1) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(percentile * sorted.length) - 1] ?? null;
}

// packages/core/src/index.ts
export { nearestRankPercentile } from "./statistics";

// packages/core/test/statistics.test.ts
import { describe, expect, it } from "vitest";
import { nearestRankPercentile } from "../src/statistics";

describe("nearestRankPercentile", () => {
  it("uses the nearest-rank definition", () => {
    expect(nearestRankPercentile([1, 2, 3, 4, 5], 0.95)).toBe(5);
  });
});
```

`src/index.ts` 导出该函数。后续首批 Core 单测再覆盖 SSE Unicode 跨 chunk、首个可见 delta、重试去重、五维缺失、AIQ 例子、secret 白名单投影和 checkpoint 恢复。

`apps/mobile/package.json` 保留模板生成的 SDK 58 精确依赖，并加入 `"@aiqmeter/core": "*"`。脚本至少包含 `"typecheck": "tsc --noEmit"`、`"web": "expo start --web"` 和 `"web:export": "expo export --platform web"`。`*` 在 private workspace 中表示匹配本地 `0.0.0`，发布前再改为正式 semver。

`apps/mobile/app.config.ts` 的关键 Expo 配置如下。

```typescript
export default {
  expo: {
    name: "AIQMeter",
    slug: "aiqmeter",
    scheme: "aiqmeter",
    userInterfaceStyle: "automatic",
    web: { bundler: "metro", output: "static" },
    ios: {
      bundleIdentifier: "com.aiqmeter.app",
      supportsTablet: true,
      useCocoaPods: false
    },
    android: { package: "com.aiqmeter.app" },
    plugins: ["expo-router", "expo-secure-store", "expo-sqlite"]
  }
};
```

`ios.useCocoaPods: false` 只在当日 CLI、模板和所有选定原生依赖确认支持 SwiftPM 后保留。若 SDK 58 的实际项目生成、`expo prebuild` 或依赖文档要求 CocoaPods，应删除该假设、安装受支持的 CocoaPods 并记录版本，或使用 EAS Build。本计划不执行 prebuild，也不提交生成的 `ios/`、`android/` 目录。

`apps/mobile/metro.config.js` 只继承 Expo 默认配置。

```javascript
const { getDefaultConfig } = require("expo/metro-config");

module.exports = getDefaultConfig(__dirname);
```

不设置自定义 `watchFolders`、`resolver.nodeModulesPaths` 或 `disableHierarchicalLookup`。如果源码 workspace 解析失败，先检查 `@aiqmeter/core` 的 exports、根 lockfile 和依赖去重，再按当前 Expo monorepo 文档定位。

Expo Router 必须使用模板入口 `expo-router/entry`。`src/app` 会被 Router 自动发现，不设置 `expo.router.root` 或自定义 appRoot，也不保留第二个根 `app/` 目录。该行为见 [Expo Router src 目录文档](https://docs.expo.dev/router/reference/src-directory/)。迁移模板示例路由时保留模板的字体、图标、splash、Web 资源和必要插件，只把唯一的路由树移动到 `src/app`。App `tsconfig.json` 继承 `expo/tsconfig.base` 与仓库严格规则，源码 glob 明确写为 `include: ["src/**/*.ts", "src/**/*.tsx"]`。模板需要的 `expo-env.d.ts` 和 `.expo/types` 引用方式按 SDK 58 生成配置保留，不用无效的 `src/**/*.ts(x)`。如果两套 extends 无法表达，使用一个 App 本地配置显式重复严格选项，不能降低 Core 的检查级别。

首页必须在运行时导入 Core，避免仅用 type import 造成 Metro workspace 未被验证。

```tsx
// apps/mobile/src/app/index.tsx
import { Text, YStack } from "tamagui";
import { nearestRankPercentile } from "@aiqmeter/core";

export default function HomeScreen() {
  const smokeP95 = nearestRankPercentile([120, 160, 210], 0.95);
  return (
    <YStack flex={1} padding="$4" backgroundColor="$background">
      <Text>AIQMeter</Text>
      <Text>Core smoke P95: {smokeP95} ms</Text>
    </YStack>
  );
}
```

根路由必须显式装配 Tamagui，并以 dark 作为应用内首次默认值。`userInterfaceStyle: "automatic"` 保留系统原生表面的适配能力，应用内主题状态初值仍为 dark，用户选择 light 后由持久化偏好恢复。

```tsx
// apps/mobile/src/app/_layout.tsx
import { Stack } from "expo-router";
import { TamaguiProvider } from "tamagui";
import tamaguiConfig from "../tamagui.config";

export default function RootLayout() {
  return (
    <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
      <Stack />
    </TamaguiProvider>
  );
}
```

Tamagui 配置定义 `dark`、`light` 两套语义 token 和 `sm/md/lg` media query。根 Layout 在首次加载时默认 dark，读取用户偏好后切换。初始 Babel/Metro 不加入 Tamagui compiler。平台 Adapter 必须通过 Core ports 装配，页面和 feature 不直接读取 SecureStore 或发 Provider 请求。

### 4.3 Step 1 完成定义（DoD）

- 仓库只有一个根 `package-lock.json`，`npm install` 在固定 Node/npm 上可重复执行。
- 展示名为 AIQMeter，iOS 与 Android 标识均为 `com.aiqmeter.app`。
- 唯一 Expo Router 路由树位于 `src/app`，Web 由 Metro 输出 DOM，首页可导航并显示运行时 Core smoke 值。
- 全仓 TypeScript strict 生效。Core 额外启用 `exactOptionalPropertyTypes` 与 `noUncheckedIndexedAccess`，且生产源码没有 DOM、Node、React Native 或 Expo import。
- App 只能通过 `@aiqmeter/core` 导入 Core。Metro 能解析 workspace 源码，依赖树没有非预期的 React 副本。
- Tamagui 深色默认、浅色切换和三档响应式布局可人工验证。
- Vitest 在 Node 环境执行至少一条真实 Core 测试，不以“无测试”作为通过。
- `expo-doctor`、类型检查、Core 单测、Web 静态导出和 Web 启动均通过。

以下是 M0 后续集成门槛，不阻塞纯初始化 Step 1。

- expo/fetch 流式测试在至少一个原生设备/模拟器和一个现代浏览器观测多个增量，TTFT 的首个可见文本定义一致。
- SecureStore、SQLite、AsyncStorage 和 Web IndexedDB Adapter 完成契约测试。Web Key 刷新后消失，历史仍存在。
- iOS 与 Android 开发构建通过。若本地无法满足 Xcode/SPM/Pods/Android 条件，明确标为未验收，不能用 Web 成功替代。
- Provider 连通性、持久化、断点恢复、JSON/Markdown 导出和分享卡片通过集成验收。

### 4.4 验收命令

```bash
node --version
npm --version
npm ci
npm run doctor
npm run typecheck
npm run test --workspace packages/core
npm ls react react-native expo typescript
npm run web:export
npm run web
```

`npm run web` 是 Step 1 的交互验证。浏览器中检查首页、主题切换、桌面宽屏和运行时 Core smoke 值后终止进程。流式、真实存储和原生开发构建属于上述后续集成门槛。原生验证在工具链就绪后执行 `npm exec --workspace apps/mobile -- expo run:ios` 与 Android 对应命令。首次执行前再次确认 SPM/Pods 选择，避免无 CocoaPods 的机器在不匹配路径上产生误导性失败。
