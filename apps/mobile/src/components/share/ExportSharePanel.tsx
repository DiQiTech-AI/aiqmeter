import { useCallback, useMemo, useState } from "react";
import { Platform } from "react-native";
import { Button, ScrollView, Text, XStack, YStack } from "tamagui";
import type { RunResult } from "@aiqmeter/core";
import { useI18n } from "@/i18n";
import {
  DEFAULT_EXPORT_TOGGLES,
  copyTextToClipboard,
  downloadOrShareText,
  extractShareCardData,
  formatByteSize,
  formatShareCardSummaryText,
  generateAnonymousLeaderboardPreview,
  generateRunExportPreview,
  type ExportClientPlatform,
  type RunExportToggleOptions,
} from "@/features/export";
import { ShareCard } from "./ShareCard";

export type ExportPanelTab = "share_card" | "json" | "markdown" | "leaderboard";

export interface ExportSharePanelProps {
  readonly run: RunResult;
  readonly onClose?: () => void;
  readonly appVersion?: string;
}

interface ActionFeedback {
  readonly kind: "success" | "error";
  readonly text: string;
}

const TAB_ITEMS: readonly {
  readonly id: ExportPanelTab;
  readonly labelZh: string;
  readonly labelEn: string;
}[] = [
  { id: "share_card", labelZh: "战绩分享卡片", labelEn: "Share Card" },
  { id: "json", labelZh: "JSON 导出", labelEn: "JSON Export" },
  { id: "markdown", labelZh: "Markdown 导出", labelEn: "Markdown" },
  { id: "leaderboard", labelZh: "匿名汇总 JSON", labelEn: "Anonymous JSON" },
];

const TOGGLE_ITEMS: readonly {
  readonly key: keyof RunExportToggleOptions;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly descZh: string;
  readonly descEn: string;
}[] = [
  {
    key: "includeRawOutputs",
    labelZh: "包含脱敏模型原文",
    labelEn: "Include Redacted Outputs",
    descZh: "经 Core 二次正则与密钥扫描后的模型输出文本",
    descEn: "Model responses scrubbed by Core secret redaction",
  },
  {
    key: "includeJudgeRationale",
    labelZh: "包含脱敏裁判依据",
    labelEn: "Include Judge Rationale",
    descZh: "LLM Judge 的分项证据与判分理由（已脱敏）",
    descEn: "Redacted LLM Judge rubric scores and evidence",
  },
  {
    key: "includeProgressLog",
    labelZh: "包含进度事件日志",
    labelEn: "Include Progress Log",
    descZh: "仅含时间戳、字节数与状态流转，不含正文片段",
    descEn: "Timestamps, byte counts & transitions without text",
  },
];

function detectClientPlatform(): ExportClientPlatform {
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "android") return "android";
  if (Platform.OS === "web") return "web";
  return "unknown";
}

export function ExportSharePanel({
  run,
  onClose,
  appVersion = "1.0.0",
}: ExportSharePanelProps) {
  const { isEn, tr } = useI18n();
  const [activeTab, setActiveTab] = useState<ExportPanelTab>("share_card");
  const [toggles, setToggles] = useState<RunExportToggleOptions>(
    DEFAULT_EXPORT_TOGGLES,
  );
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [busy, setBusy] = useState(false);

  const clientPlatform = useMemo(() => detectClientPlatform(), []);

  const shareCardData = useMemo(() => extractShareCardData(run), [run]);

  const shareCardSummaryText = useMemo(
    () => formatShareCardSummaryText(shareCardData),
    [shareCardData],
  );

  const jsonPreview = useMemo(
    () =>
      generateRunExportPreview(run, {
        format: "json",
        includeRawOutputs: toggles.includeRawOutputs,
        includeJudgeRationale: toggles.includeJudgeRationale,
        includeProgressLog: toggles.includeProgressLog,
      }),
    [
      run,
      toggles.includeRawOutputs,
      toggles.includeJudgeRationale,
      toggles.includeProgressLog,
    ],
  );

  const markdownPreview = useMemo(
    () =>
      generateRunExportPreview(run, {
        format: "markdown",
        includeRawOutputs: toggles.includeRawOutputs,
        includeJudgeRationale: toggles.includeJudgeRationale,
        includeProgressLog: toggles.includeProgressLog,
      }),
    [
      run,
      toggles.includeRawOutputs,
      toggles.includeJudgeRationale,
      toggles.includeProgressLog,
    ],
  );

  const leaderboardPreview = useMemo(
    () => generateAnonymousLeaderboardPreview(run, appVersion, clientPlatform),
    [run, appVersion, clientPlatform],
  );

  const toggleOption = useCallback((key: keyof RunExportToggleOptions) => {
    setToggles((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
    setFeedback(null);
  }, []);

  const activeExportPayload = useMemo(() => {
    switch (activeTab) {
      case "share_card":
        return {
          available: true,
          content: shareCardSummaryText,
          filename: `aiqmeter-share-card-${shareCardData.date}.txt`,
          mimeType: "text/plain;charset=utf-8",
        };
      case "json":
        return {
          available: true,
          content: jsonPreview.content,
          filename: jsonPreview.filename,
          mimeType: jsonPreview.mimeType,
        };
      case "markdown":
        return {
          available: true,
          content: markdownPreview.content,
          filename: markdownPreview.filename,
          mimeType: markdownPreview.mimeType,
        };
      case "leaderboard":
        if (!leaderboardPreview.ok) {
          return {
            available: false,
            content: "",
            filename: "",
            mimeType: "application/json;charset=utf-8",
          };
        }
        return {
          available: true,
          content: leaderboardPreview.json,
          filename: leaderboardPreview.filename,
          mimeType: leaderboardPreview.mimeType,
        };
    }
  }, [
    activeTab,
    shareCardSummaryText,
    shareCardData.date,
    jsonPreview,
    markdownPreview,
    leaderboardPreview,
  ]);

  const handleCopy = useCallback(async () => {
    if (!activeExportPayload.available || busy) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const ok = await copyTextToClipboard(activeExportPayload.content);
      if (ok) {
        setFeedback({
          kind: "success",
          text:
            Platform.OS === "web"
              ? tr("已复制脱敏内容到剪贴板。", "Copied redacted export to clipboard.")
              : tr("已通过系统分享面板传递脱敏内容。", "Shared redacted content via system sheet."),
        });
      } else {
        setFeedback({
          kind: "error",
          text: tr(
            "复制失败或已取消，请检查当前运行环境权限后重试。",
            "Copy failed or was cancelled. Check permissions and retry.",
          ),
        });
      }
    } finally {
      setBusy(false);
    }
  }, [activeExportPayload, busy, tr]);

  const handleDownloadOrShare = useCallback(async () => {
    if (!activeExportPayload.available || busy) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await downloadOrShareText(
        activeExportPayload.filename,
        activeExportPayload.content,
        activeExportPayload.mimeType,
      );
      setFeedback({
        kind: result.ok ? "success" : "error",
        text: result.message,
      });
    } finally {
      setBusy(false);
    }
  }, [activeExportPayload, busy]);

  const activeTextPreview =
    activeTab === "json"
      ? jsonPreview
      : activeTab === "markdown"
        ? markdownPreview
        : null;

  return (
    <YStack
      width="100%"
      padding={16}
      borderRadius={16}
      borderWidth={1}
      borderColor="borderColor"
      backgroundColor="backgroundHover"
      gap={16}
    >
      {/* Header */}
      <XStack
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        gap={12}
      >
        <YStack gap={4} flex={1} minWidth={200}>
          <Text fontSize={18} fontWeight="700" color="color">
            {tr("导出与战绩分享", "Export & Share Card")}
          </Text>
          <Text fontSize={12} color="color" opacity={0.75}>
            {tr(
              "所有导出均由 @aiqmeter/core 隐私白名单与二次脱敏引擎生成，绝不含密钥、端点或 Provider ID。",
              "Generated by @aiqmeter/core privacy whitelist & redaction engine — zero API keys, endpoints, or Provider IDs.",
            )}
          </Text>
        </YStack>
        {onClose ? (
          <Button onPress={onClose}>
            {tr("关闭", "Close")}
          </Button>
        ) : null}
      </XStack>

      {/* Tabs */}
      <XStack gap={8} flexWrap="wrap">
        {TAB_ITEMS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              onPress={() => {
                setActiveTab(tab.id);
                setFeedback(null);
              }}
              backgroundColor={isActive ? "accentBackground" : "background"}
              borderWidth={1}
              borderColor={isActive ? "accentBackground" : "borderColor"}
            >
              <Text
                fontSize={13}
                fontWeight={isActive ? "700" : "500"}
                color={isActive ? "accentColor" : "color"}
              >
                {isEn ? tab.labelEn : tab.labelZh}
              </Text>
            </Button>
          );
        })}
      </XStack>

      {/* Export Opt-In Toggles for JSON / Markdown */}
      {activeTab === "json" || activeTab === "markdown" ? (
        <YStack
          padding={12}
          borderRadius={12}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="background"
          gap={10}
        >
          <XStack
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={8}
          >
            <Text fontSize={13} fontWeight="700" color="color">
              {tr("可选扩展字段（默认全关）", "Optional Fields (Off by Default)")}
            </Text>
            <Text fontSize={11} fontWeight="600" color="#10B981">
              {tr("已启用二次脱敏 · 不含密钥", "Double-redacted · Zero secrets")}
            </Text>
          </XStack>

          <XStack gap={10} flexWrap="wrap">
            {TOGGLE_ITEMS.map((item) => {
              const checked = toggles[item.key];
              return (
                <YStack
                  key={item.key}
                  flex={1}
                  minWidth={210}
                  padding={10}
                  borderRadius={10}
                  borderWidth={1}
                  borderColor={checked ? "#3B82F6" : "borderColor"}
                  backgroundColor={checked ? "#13213F" : "backgroundHover"}
                  gap={6}
                  onPress={() => toggleOption(item.key)}
                  role="checkbox"
                  aria-checked={checked}
                >
                  <XStack
                    justifyContent="space-between"
                    alignItems="center"
                    gap={8}
                  >
                    <Text
                      fontSize={13}
                      fontWeight="600"
                      color={checked ? "#F8FAFC" : "color"}
                    >
                      {isEn ? item.labelEn : item.labelZh}
                    </Text>
                    <YStack
                      paddingHorizontal={8}
                      paddingVertical={2}
                      borderRadius={999}
                      backgroundColor={checked ? "#3B82F6" : "#334155"}
                    >
                      <Text fontSize={10} fontWeight="700" color="#FFFFFF">
                        {checked ? "ON" : "OFF"}
                      </Text>
                    </YStack>
                  </XStack>
                  <Text
                    fontSize={11}
                    color={checked ? "#CBD5E1" : "color"}
                    opacity={checked ? 0.9 : 0.7}
                  >
                    {isEn ? item.descEn : item.descZh}
                  </Text>
                </YStack>
              );
            })}
          </XStack>
        </YStack>
      ) : null}

      {/* Main Preview Body */}
      {activeTab === "share_card" ? (
        <YStack gap={10}>
          <ShareCard data={shareCardData} />
          <Text fontSize={12} color="color" opacity={0.7}>
            {tr(
              "分享卡片严格遵循 ADR-002 隐私白名单：仅包含模型显示名、AIQ 总分与五维分、TTFT / Throughput、样本数、成功率、题库/算法版本与日期（YYYY-MM-DD）。",
              "Follows ADR-002 privacy whitelist: displays model name, AIQ total & 5D scores, TTFT / Throughput, samples, success rate, suite/algo version, and date only.",
            )}
          </Text>
        </YStack>
      ) : null}

      {activeTextPreview ? (
        <YStack gap={10}>
          <XStack
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={8}
          >
            <Text fontSize={12} fontWeight="600" color="color" opacity={0.85}>
              {tr("建议文件名：", "Filename: ")}
              {activeTextPreview.filename}
            </Text>
            <Text fontSize={12} color="color" opacity={0.75}>
              {tr("实时预览", "Live Preview")} ·{" "}
              {formatByteSize(activeTextPreview.byteSize)}
            </Text>
          </XStack>

          <YStack
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="#070D1D"
            padding={12}
            maxHeight={360}
          >
            <ScrollView nestedScrollEnabled>
              <Text
                userSelect="text"
                fontSize={12}
                lineHeight="18px"
                color="#E2E8F0"
              >
                {activeTextPreview.content}
              </Text>
            </ScrollView>
          </YStack>
        </YStack>
      ) : null}

      {activeTab === "leaderboard" ? (
        <YStack gap={12}>
          <YStack
            padding={12}
            borderRadius={12}
            borderWidth={1}
            borderColor="#F59E0B"
            backgroundColor="#1F1A10"
            gap={4}
          >
            <Text fontSize={13} fontWeight="700" color="#FBBF24">
              {tr(
                "标准匿名汇总结构（仅本地导出，不自动上传）",
                "Anonymous Leaderboard Payload (Local Export Only, Never Auto-Uploaded)",
              )}
            </Text>
            <Text fontSize={12} color="#FDE68A">
              {leaderboardPreview.notice}
            </Text>
          </YStack>

          {leaderboardPreview.ok ? (
            <YStack gap={8}>
              <XStack
                justifyContent="space-between"
                alignItems="center"
                flexWrap="wrap"
                gap={8}
              >
                <Text fontSize={12} fontWeight="600" color="#10B981">
                  {tr("符合匿名上报结构 · 平台：", "Valid anonymous schema · Platform: ")}
                  {leaderboardPreview.platform}
                </Text>
                <Text fontSize={12} color="color" opacity={0.75}>
                  {leaderboardPreview.filename} ·{" "}
                  {formatByteSize(leaderboardPreview.byteSize)}
                </Text>
              </XStack>

              <YStack
                borderRadius={12}
                borderWidth={1}
                borderColor="borderColor"
                backgroundColor="#070D1D"
                padding={12}
                maxHeight={360}
              >
                <ScrollView nestedScrollEnabled>
                  <Text
                    userSelect="text"
                    fontSize={12}
                    lineHeight="18px"
                    color="#E2E8F0"
                  >
                    {leaderboardPreview.json}
                  </Text>
                </ScrollView>
              </YStack>
            </YStack>
          ) : (
            <YStack
              padding={14}
              borderRadius={12}
              borderWidth={1}
              borderColor="borderColor"
              backgroundColor="background"
              gap={6}
            >
              <Text fontSize={14} fontWeight="700" color="#F87171">
                {tr(
                  `当前运行暂不满足匿名榜单预览条件（${leaderboardPreview.code}）`,
                  `Not eligible for anonymous leaderboard export (${leaderboardPreview.code})`,
                )}
              </Text>
              <Text fontSize={12} color="color" opacity={0.8}>
                {leaderboardPreview.message}
              </Text>
            </YStack>
          )}
        </YStack>
      ) : null}

      {/* Action Buttons */}
      <XStack gap={12} flexWrap="wrap" alignItems="center">
        <Button
          disabled={!activeExportPayload.available || busy}
          opacity={!activeExportPayload.available || busy ? 0.5 : 1}
          backgroundColor="accentBackground"
          onPress={() => {
            void handleCopy();
          }}
        >
          <Text fontSize={13} fontWeight="700" color="accentColor">
            {tr("复制内容", "Copy")}
          </Text>
        </Button>

        <Button
          disabled={!activeExportPayload.available || busy}
          opacity={!activeExportPayload.available || busy ? 0.5 : 1}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="background"
          onPress={() => {
            void handleDownloadOrShare();
          }}
        >
          <Text fontSize={13} fontWeight="600" color="color">
            {tr("下载 / 系统分享", "Download / Share")}
          </Text>
        </Button>
      </XStack>

      {/* Action Feedback Banner */}
      {feedback ? (
        <YStack
          padding={10}
          borderRadius={10}
          borderWidth={1}
          borderColor={feedback.kind === "success" ? "#10B981" : "#EF4444"}
          backgroundColor={
            feedback.kind === "success" ? "#0B241D" : "#2A1215"
          }
        >
          <Text
            fontSize={12}
            fontWeight="600"
            color={feedback.kind === "success" ? "#6EE7B7" : "#FCA5A5"}
          >
            {feedback.text}
          </Text>
        </YStack>
      ) : null}
    </YStack>
  );
}
