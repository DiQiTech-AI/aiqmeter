import { useMemo } from "react";
import Svg, { Circle, G, Line, Path, Text as SvgText } from "react-native-svg";
import { Text, XStack, YStack, useTheme } from "tamagui";
import type { AIQScore } from "@aiqmeter/core";
import { getDimensionLabel, useI18n, type AppLocale } from "@/i18n";
import { computeGaugeGeometry } from "./geometry";

export interface AIQGaugeChartProps {
  readonly aiqScore?: AIQScore;
  readonly modelLabel?: string;
  readonly size?: number;
}

function getScoreAccentColor(score: number | null, eligible: boolean): string {
  if (!eligible || score === null) {
    return "#64748B";
  }
  if (score >= 85) return "#10B981";
  if (score >= 70) return "#38BDF8";
  if (score >= 50) return "#F59E0B";
  return "#FB7185";
}

function getScoreTierLabel(
  score: number | null,
  eligible: boolean,
  locale: AppLocale,
): string {
  if (!eligible || score === null) {
    return locale === "en" ? "Ineligible" : "未合格";
  }
  if (score >= 85) return locale === "en" ? "Flagship" : "卓越";
  if (score >= 70) return locale === "en" ? "Strong" : "优秀";
  if (score >= 50) return locale === "en" ? "Solid" : "良好";
  return locale === "en" ? "Needs Work" : "待提升";
}

export function AIQGaugeChart({
  aiqScore,
  modelLabel,
  size = 240,
}: AIQGaugeChartProps) {
  const theme = useTheme();
  const { locale, isEn, tr } = useI18n();
  const textColor = theme.color?.val ?? "#F3F6FC";
  const borderColor = theme.borderColor?.val ?? "#243052";

  const eligible = aiqScore?.eligible === true && aiqScore.totalAIQ !== null;
  const totalAIQ = eligible ? aiqScore.totalAIQ : null;
  const accentColor = getScoreAccentColor(totalAIQ, eligible);
  const tierLabel = getScoreTierLabel(totalAIQ, eligible, locale);
  const algorithmVersion = aiqScore?.algorithmVersion ?? "aiq-v1.0.0";

  const width = size;
  const height = Math.round(size * 0.82);
  const strokeWidth = Math.max(12, Math.round(size * 0.068));

  const geometry = useMemo(
    () =>
      computeGaugeGeometry({
        width,
        height,
        strokeWidth,
        value: totalAIQ,
      }),
    [width, height, strokeWidth, totalAIQ],
  );

  const missingLabels = useMemo(() => {
    if (!aiqScore || aiqScore.missingDimensions.length === 0) {
      return [];
    }
    return aiqScore.missingDimensions.map((dim) =>
      getDimensionLabel(dim, locale, true),
    );
  }, [aiqScore, locale]);

  const accessibilityLabel =
    totalAIQ !== null
      ? tr(
          `AIQ 综合得分 ${totalAIQ.toFixed(2)} 分，满分 100，状态合格，算法版本 ${algorithmVersion}`,
          `AIQ score ${totalAIQ.toFixed(2)} out of 100, eligible, algorithm ${algorithmVersion}`,
        )
      : tr(
          `AIQ 综合得分 N/A 未合格，算法版本 ${algorithmVersion}`,
          `AIQ score N/A ineligible, algorithm ${algorithmVersion}`,
        );

  return (
    <YStack
      alignItems="center"
      gap={10}
      padding={16}
      borderRadius={14}
      borderWidth={1}
      borderColor="borderColor"
      backgroundColor="backgroundHover"
      accessibilityRole="summary"
      accessibilityLabel={accessibilityLabel}
    >
      <XStack
        width="100%"
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        gap={8}
      >
        <YStack gap={2}>
          <Text fontSize={14} fontWeight="700" color="color">
            {tr("AIQ 综合智商指数", "Composite AIQ Score")}
          </Text>
          {modelLabel ? (
            <Text fontSize={12} color="color" opacity={0.7}>
              {modelLabel}
            </Text>
          ) : null}
        </YStack>
        <XStack
          paddingHorizontal={8}
          paddingVertical={3}
          borderRadius={999}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="background"
        >
          <Text fontSize={11} fontWeight="600" color="color" opacity={0.8}>
            {algorithmVersion}
          </Text>
        </XStack>
      </XStack>

      <Svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
      >
        <Path
          d={geometry.trackPath}
          stroke={borderColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          fill="none"
          opacity={0.75}
        />

        {geometry.valuePath ? (
          <Path
            d={geometry.valuePath}
            stroke={accentColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}

        {geometry.valueEndPoint ? (
          <Circle
            cx={geometry.valueEndPoint.x}
            cy={geometry.valueEndPoint.y}
            r={strokeWidth * 0.42}
            fill="#FFFFFF"
            stroke={accentColor}
            strokeWidth={3}
          />
        ) : null}

        <G>
          {geometry.ticks.map((tick) => (
            <G key={tick.value}>
              <Line
                x1={tick.inner.x}
                y1={tick.inner.y}
                x2={tick.outer.x}
                y2={tick.outer.y}
                stroke={textColor}
                strokeWidth={1.2}
                opacity={0.4}
              />
              <SvgText
                x={tick.label.x}
                y={tick.label.y + 3}
                fill={textColor}
                opacity={0.55}
                fontSize={10}
                textAnchor="middle"
              >
                {tick.value}
              </SvgText>
            </G>
          ))}
        </G>

        <SvgText
          x={geometry.cx}
          y={geometry.cy - 2}
          fill={totalAIQ !== null ? textColor : "#94A3B8"}
          fontSize={totalAIQ !== null ? 36 : 28}
          fontWeight="700"
          textAnchor="middle"
        >
          {totalAIQ !== null ? totalAIQ.toFixed(2) : "N/A"}
        </SvgText>

        <SvgText
          x={geometry.cx}
          y={geometry.cy + 20}
          fill={accentColor}
          fontSize={12}
          fontWeight="600"
          textAnchor="middle"
        >
          {totalAIQ !== null
            ? `${tierLabel} / 100`
            : tr("N/A (未合格)", "N/A (Ineligible)")}
        </SvgText>
      </Svg>

      <XStack gap={8} flexWrap="wrap" justifyContent="center">
        {aiqScore === undefined ? (
          <XStack
            paddingHorizontal={10}
            paddingVertical={4}
            borderRadius={999}
            backgroundColor="#334155"
          >
            <Text fontSize={11} fontWeight="600" color="#F8FAFC">
              {tr("本次未包含 AIQ 评测", "No AIQ Evaluation in This Run")}
            </Text>
          </XStack>
        ) : eligible ? (
          <XStack
            paddingHorizontal={10}
            paddingVertical={4}
            borderRadius={999}
            backgroundColor="#065F46"
          >
            <Text fontSize={11} fontWeight="600" color="#D1FAE5">
              {tr("合格 · 5/5 维度完整", "Eligible · 5/5 Dimensions Complete")}
            </Text>
          </XStack>
        ) : (
          <XStack
            paddingHorizontal={10}
            paddingVertical={4}
            borderRadius={999}
            backgroundColor="#78350F"
          >
            <Text fontSize={11} fontWeight="600" color="#FEF3C7">
              {tr(
                "未合格（缺维或题目未全通过判分）",
                "Ineligible (Missing or Ungraded Dimensions)",
              )}
            </Text>
          </XStack>
        )}
      </XStack>

      {missingLabels.length > 0 ? (
        <Text
          fontSize={11}
          color="#F59E0B"
          textAlign="center"
          lineHeight="16px"
        >
          {tr("缺失/未完成维度：", "Missing dimensions: ")}
          {missingLabels.join(isEn ? ", " : "、")}
        </Text>
      ) : null}
    </YStack>
  );
}
