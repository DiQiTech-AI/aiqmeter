import {
  ALL_AIQ_DIMENSIONS,
  buildAnonymousLeaderboardSubmission,
  exportRunToJson,
  exportRunToMarkdown,
  type AIQDimension,
  type AnonymousLeaderboardSubmission,
  type BuildLeaderboardSubmissionResult,
  type IsoDateTime,
  type RunResult,
} from "@aiqmeter/core";

export type RunExportFormat = "json" | "markdown";
export type ExportClientPlatform = "ios" | "android" | "web" | "unknown";

export interface RunExportToggleOptions {
  readonly includeRawOutputs: boolean;
  readonly includeJudgeRationale: boolean;
  readonly includeProgressLog: boolean;
}

export interface RunExportPreviewOptions extends RunExportToggleOptions {
  readonly format: RunExportFormat;
}

export const DEFAULT_EXPORT_TOGGLES: RunExportToggleOptions = {
  includeRawOutputs: false,
  includeJudgeRationale: false,
  includeProgressLog: false,
};

export interface RunExportPreviewResult {
  readonly format: RunExportFormat;
  readonly content: string;
  readonly byteSize: number;
  readonly filename: string;
  readonly mimeType: string;
  readonly options: RunExportToggleOptions;
}

export interface ShareCardDimensionItem {
  readonly dimension: AIQDimension;
  readonly label: string;
  readonly shortLabel: string;
  readonly score: number | null;
  readonly caseCount: number;
}

/**
 * Strictly whitelisted Share Card projection (ADR-002).
 * Contains ONLY model display name, AIQ total/dimension scores,
 * core performance (TTFT / Throughput), sample count, success rate,
 * dataset version, algorithm version, and date-only timestamp (YYYY-MM-DD).
 * Never includes endpoint URL, ProviderId, SecretRef, RunId, or sub-day timestamps.
 */
export interface ShareCardData {
  readonly modelDisplayName: string;
  readonly totalAIQ: number | null;
  readonly aiqEligible: boolean;
  readonly dimensions: readonly ShareCardDimensionItem[];
  readonly ttftMeanMs: number | null;
  readonly ttftP95Ms: number | null;
  readonly throughputMeanTps: number | null;
  readonly throughputP95Tps: number | null;
  readonly sampleCount: number;
  readonly successRate: number | null;
  readonly datasetVersion: string;
  readonly algorithmVersion: string;
  readonly date: string;
}

export const ANONYMOUS_LEADERBOARD_MVP_NOTICE =
  "云端公开排行榜预留接口，MVP 不自动上传（当前仅本地预览匿名上报 DTO，不含端点、Provider ID、SecretRef、正文或逐题明细）。";

export type AnonymousLeaderboardPreviewResult =
  | {
      readonly ok: true;
      readonly notice: string;
      readonly platform: ExportClientPlatform;
      readonly submission: AnonymousLeaderboardSubmission;
      readonly json: string;
      readonly byteSize: number;
      readonly filename: string;
      readonly mimeType: string;
    }
  | {
      readonly ok: false;
      readonly notice: string;
      readonly platform: ExportClientPlatform;
      readonly code: Extract<
        BuildLeaderboardSubmissionResult,
        { readonly ok: false }
      >["code"];
      readonly message: string;
    };

const SHARE_DIMENSION_META: Readonly<
  Record<
    AIQDimension,
    { readonly label: string; readonly shortLabel: string }
  >
> = {
  logic_reasoning: { label: "逻辑推理", shortLabel: "逻辑" },
  mathematics: { label: "数学计算", shortLabel: "数学" },
  coding: { label: "编程代码", shortLabel: "编程" },
  instruction_following: { label: "指令遵循", shortLabel: "指令" },
  factuality: { label: "事实准确", shortLabel: "事实" },
};

const DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})/;

export function extractDateOnly(isoTimestamp: string | undefined): string {
  if (!isoTimestamp) {
    return "unknown-date";
  }
  const match = DATE_PREFIX_RE.exec(isoTimestamp.trim());
  if (match && match[1]) {
    return match[1];
  }
  return "unknown-date";
}

export function computeUtf8ByteSize(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Generates a privacy-safe JSON or Markdown export preview strictly via @aiqmeter/core.
 */
export function generateRunExportPreview(
  run: RunResult,
  options: RunExportPreviewOptions,
): RunExportPreviewResult {
  const normalizedOptions: RunExportToggleOptions = {
    includeRawOutputs: options.includeRawOutputs === true,
    includeJudgeRationale: options.includeJudgeRationale === true,
    includeProgressLog: options.includeProgressLog === true,
  };

  const content =
    options.format === "json"
      ? exportRunToJson(run, normalizedOptions)
      : exportRunToMarkdown(run, normalizedOptions);

  const datePart = extractDateOnly(run.completedAt ?? run.startedAt);
  const ext = options.format === "json" ? "json" : "md";
  const mimeType =
    options.format === "json"
      ? "application/json;charset=utf-8"
      : "text/markdown;charset=utf-8";

  return {
    format: options.format,
    content,
    byteSize: computeUtf8ByteSize(content),
    filename: `aiqmeter-report-${datePart}.${ext}`,
    mimeType,
    options: normalizedOptions,
  };
}

/**
 * Extracts strictly whitelisted ShareCardData (ADR-002) without object spreading.
 */
export function extractShareCardData(run: RunResult): ShareCardData {
  const displayName = run.plan.provider.displayName.trim();
  const modelDisplayName =
    displayName.length > 0 ? displayName : run.plan.provider.model;

  const aiqScore = run.aiqScore;
  const aiqEligible = Boolean(
    aiqScore && aiqScore.eligible && aiqScore.totalAIQ !== null,
  );

  const dimensions: ShareCardDimensionItem[] = ALL_AIQ_DIMENSIONS.map((dim) => {
    const meta = SHARE_DIMENSION_META[dim];
    const dimScore = aiqScore?.dimensions[dim];
    return {
      dimension: dim,
      label: meta.label,
      shortLabel: meta.shortLabel,
      score: dimScore ? dimScore.normalizedScore : null,
      caseCount: dimScore ? dimScore.caseCount : 0,
    };
  });

  return {
    modelDisplayName,
    totalAIQ: aiqEligible && aiqScore ? aiqScore.totalAIQ : null,
    aiqEligible,
    dimensions,
    ttftMeanMs: run.performance.ttftMs.mean,
    ttftP95Ms: run.performance.ttftMs.p95,
    throughputMeanTps: run.performance.throughputTokensPerSecond.mean,
    throughputP95Tps: run.performance.throughputTokensPerSecond.p95,
    sampleCount: run.performance.eligibleTerminalUnitCount,
    successRate: run.performance.successRate,
    datasetVersion: run.plan.datasetVersion,
    algorithmVersion: aiqScore?.algorithmVersion ?? "aiq-v1.0.0",
    date: extractDateOnly(run.completedAt ?? run.startedAt),
  };
}

function fmtMetric(
  value: number | null,
  digits: number,
  suffix = "",
): string {
  if (value === null || !Number.isFinite(value)) {
    return "N/A";
  }
  return suffix.length > 0
    ? `${value.toFixed(digits)} ${suffix}`
    : value.toFixed(digits);
}

/**
 * Formats a concise, privacy-safe plain-text share card summary built solely from ShareCardData.
 */
export function formatShareCardSummaryText(card: ShareCardData): string {
  const lines: string[] = [
    `AIQMeter 跑分战绩 | ${card.modelDisplayName}`,
    `AIQ 综合得分: ${card.aiqEligible && card.totalAIQ !== null ? `${card.totalAIQ.toFixed(2)} / 100` : "N/A（未满足 5 维完整评分）"}`,
    "五维子分:",
    ...card.dimensions.map(
      (d) => `- ${d.label}: ${fmtMetric(d.score, 1)}`,
    ),
    `核心性能: TTFT Mean ${fmtMetric(card.ttftMeanMs, 0, "ms")} (P95 ${fmtMetric(card.ttftP95Ms, 0, "ms")}) | Throughput Mean ${fmtMetric(card.throughputMeanTps, 1, "tok/s")} (P95 ${fmtMetric(card.throughputP95Tps, 1, "tok/s")})`,
    `样本与稳定性: 有效样本 ${card.sampleCount} | 成功率 ${card.successRate !== null ? `${(card.successRate * 100).toFixed(1)}%` : "N/A"}`,
    `基准元数据: 题库 v${card.datasetVersion} | 算法 ${card.algorithmVersion} | 日期 ${card.date}`,
  ];
  return lines.join("\n");
}

/**
 * Generates a local-only preview of the AnonymousLeaderboardSubmission DTO via @aiqmeter/core.
 * MVP never uploads automatically.
 */
export function generateAnonymousLeaderboardPreview(
  run: RunResult,
  appVersion: string,
  platform: ExportClientPlatform,
): AnonymousLeaderboardPreviewResult {
  const effectiveRun: RunResult =
    run.plan.platform === "unknown" && platform !== "unknown"
      ? {
          ...run,
          plan: {
            ...run.plan,
            platform,
          },
        }
      : run;

  const datePart = extractDateOnly(run.completedAt ?? run.startedAt);
  const grantedAt = (
    datePart !== "unknown-date"
      ? `${datePart}T00:00:00.000Z`
      : run.startedAt
  ) as IsoDateTime;

  const result = buildAnonymousLeaderboardSubmission(effectiveRun, {
    submissionId: "preview-local-only",
    appVersion: appVersion.trim().length > 0 ? appVersion.trim() : "1.0.0",
    consent: {
      granted: true,
      policyVersion: "leaderboard-preview-v1",
      grantedAt,
    },
    nonce: "mvp-local-preview-nonce",
  });

  if (!result.ok) {
    return {
      ok: false,
      notice: ANONYMOUS_LEADERBOARD_MVP_NOTICE,
      platform: effectiveRun.plan.platform,
      code: result.code,
      message: result.message,
    };
  }

  const json = JSON.stringify(result.submission, null, 2);
  return {
    ok: true,
    notice: ANONYMOUS_LEADERBOARD_MVP_NOTICE,
    platform: result.submission.client.platform,
    submission: result.submission,
    json,
    byteSize: computeUtf8ByteSize(json),
    filename: `aiqmeter-leaderboard-preview-${datePart}.json`,
    mimeType: "application/json;charset=utf-8",
  };
}
