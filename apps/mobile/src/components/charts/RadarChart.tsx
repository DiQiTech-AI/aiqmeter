import { useMemo, useState } from "react";
import Svg, {
  Circle,
  G,
  Line,
  Polygon,
  Text as SvgText,
} from "react-native-svg";
import { Button, Text, XStack, YStack, useTheme } from "tamagui";
import type { AIQDimension, AIQScore } from "@aiqmeter/core";
import { getDimensionLabel, useI18n } from "@/i18n";
import {
  AIQ_DIMENSION_ORDER,
  computeRadarAxes,
  computeRadarGridPolygons,
  computeRadarSeriesPolygon,
  getSeriesStyle,
} from "./geometry";

export interface RadarModelSeries {
  readonly id: string;
  readonly label: string;
  readonly scores: Readonly<Record<AIQDimension, number | null>>;
  readonly totalAIQ: number | null;
  readonly eligible: boolean;
}

export interface RadarChartProps {
  readonly series: readonly RadarModelSeries[];
  readonly size?: number;
  readonly title?: string;
  readonly subtitle?: string;
  readonly defaultShowTable?: boolean;
}

export function aiqScoreToRadarSeries(params: {
  readonly id: string;
  readonly label: string;
  readonly aiqScore?: AIQScore;
}): RadarModelSeries {
  const { id, label, aiqScore } = params;
  const scores: Record<AIQDimension, number | null> = {
    logic_reasoning: aiqScore?.dimensions.logic_reasoning.normalizedScore ?? null,
    mathematics: aiqScore?.dimensions.mathematics.normalizedScore ?? null,
    coding: aiqScore?.dimensions.coding.normalizedScore ?? null,
    instruction_following:
      aiqScore?.dimensions.instruction_following.normalizedScore ?? null,
    factuality: aiqScore?.dimensions.factuality.normalizedScore ?? null,
  };
  return {
    id,
    label,
    scores,
    totalAIQ: aiqScore?.eligible ? aiqScore.totalAIQ : null,
    eligible: aiqScore?.eligible === true && aiqScore.totalAIQ !== null,
  };
}

function formatScoreCell(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "N/A";
  return value.toFixed(1);
}

export function RadarChart({
  series,
  size = 290,
  title,
  subtitle,
  defaultShowTable = true,
}: RadarChartProps) {
  const theme = useTheme();
  const { locale, isEn, tr } = useI18n();
  const resolvedTitle = title ?? tr("5 维能力雷达图", "5-Dimension Capability Radar");
  const textColor = theme.color?.val ?? "#F3F6FC";
  const borderColor = theme.borderColor?.val ?? "#243052";
  const [showTable, setShowTable] = useState(defaultShowTable);

  const viewWidth = Math.max(280, size + 60);
  const viewHeight = Math.max(260, size + 24);
  const cx = viewWidth / 2;
  const cy = viewHeight / 2 + 6;
  const radius = Math.min(viewWidth, viewHeight) * 0.33;

  const axes = useMemo(
    () =>
      computeRadarAxes({
        cx,
        cy,
        radius,
        count: AIQ_DIMENSION_ORDER.length,
        labelOffset: 24,
      }),
    [cx, cy, radius],
  );

  const gridLevels = useMemo(
    () =>
      computeRadarGridPolygons({
        cx,
        cy,
        radius,
        count: AIQ_DIMENSION_ORDER.length,
        levels: [20, 40, 60, 80, 100],
        maxValue: 100,
      }),
    [cx, cy, radius],
  );

  const renderedSeries = useMemo(
    () =>
      series.map((item, idx) => {
        const style = getSeriesStyle(idx);
        const values = AIQ_DIMENSION_ORDER.map((dim) => item.scores[dim]);
        const polygon = computeRadarSeriesPolygon({
          cx,
          cy,
          radius,
          values,
          maxValue: 100,
        });
        return { item, style, polygon };
      }),
    [series, cx, cy, radius],
  );

  const hasAnyDrawableSeries = renderedSeries.some((s) => s.polygon.hasAnyValue);

  return (
    <YStack
      gap={12}
      padding={16}
      borderRadius={14}
      borderWidth={1}
      borderColor="borderColor"
      backgroundColor="backgroundHover"
    >
      <XStack
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        gap={8}
      >
        <YStack gap={2} flexShrink={1}>
          <Text fontSize={14} fontWeight="700" color="color">
            {resolvedTitle}
          </Text>
          {subtitle ? (
            <Text fontSize={12} color="color" opacity={0.7}>
              {subtitle}
            </Text>
          ) : null}
        </YStack>
        <Button
          size="sm"
          onPress={() => setShowTable((prev) => !prev)}
          backgroundColor="background"
          borderWidth={1}
          borderColor="borderColor"
        >
          <Text fontSize={11} color="color">
            {showTable
              ? tr("隐藏数值表", "Hide Table")
              : tr("显示数值表", "Show Table")}
          </Text>
        </Button>
      </XStack>

      <YStack alignItems="center">
        <Svg
          width={viewWidth}
          height={viewHeight}
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          accessibilityRole="image"
          accessibilityLabel={`${resolvedTitle} (${series.length})`}
        >
          {/* Concentric pentagon grid */}
          <G>
            {gridLevels.map((grid) => (
              <Polygon
                key={grid.levelValue}
                points={grid.pointsString}
                fill="none"
                stroke={borderColor}
                strokeWidth={grid.levelValue === 100 ? 1.4 : 0.9}
                opacity={grid.levelValue === 100 ? 0.9 : 0.55}
              />
            ))}
          </G>

          {/* Spokes & dimension labels */}
          <G>
            {axes.map((axis) => {
              const dimKey = AIQ_DIMENSION_ORDER[axis.index];
              const dimText = dimKey
                ? getDimensionLabel(dimKey, locale, true)
                : undefined;
              return (
                <G key={axis.index}>
                  <Line
                    x1={cx}
                    y1={cy}
                    x2={axis.outerPoint.x}
                    y2={axis.outerPoint.y}
                    stroke={borderColor}
                    strokeWidth={1}
                    opacity={0.7}
                  />
                  {dimText ? (
                    <SvgText
                      x={axis.labelPoint.x}
                      y={axis.labelPoint.y + 4}
                      fill={textColor}
                      fontSize={11}
                      fontWeight="600"
                      textAnchor={axis.textAnchor}
                    >
                      {dimText}
                    </SvgText>
                  ) : null}
                </G>
              );
            })}
          </G>

          {/* Scale labels along top axis */}
          <G>
            {[40, 80, 100].map((val) => {
              const y = cy - (radius * val) / 100;
              return (
                <SvgText
                  key={val}
                  x={cx + 5}
                  y={y + 3}
                  fill={textColor}
                  opacity={0.45}
                  fontSize={9}
                  textAnchor="start"
                >
                  {val}
                </SvgText>
              );
            })}
          </G>

          {/* Model series overlays */}
          {renderedSeries.map(({ item, style, polygon }) => {
            if (!polygon.hasAnyValue) return null;
            return (
              <G key={item.id}>
                <Polygon
                  points={polygon.pointsString}
                  fill={style.fill}
                  fillOpacity={series.length > 1 ? 0.18 : 0.28}
                  stroke={style.stroke}
                  strokeWidth={2.2}
                  {...(style.dashArray ? { strokeDasharray: style.dashArray } : {})}
                />
                {polygon.vertices.map((vertex) =>
                  vertex.isMissing ? null : (
                    <Circle
                      key={`${item.id}-${vertex.axisIndex}`}
                      cx={vertex.point.x}
                      cy={vertex.point.y}
                      r={3.8}
                      fill={style.stroke}
                      stroke="#0B1020"
                      strokeWidth={1.2}
                    />
                  ),
                )}
              </G>
            );
          })}
        </Svg>

        {!hasAnyDrawableSeries ? (
          <Text fontSize={12} color="color" opacity={0.7}>
            {tr(
              "暂无可绘制的维度得分数据（全部维度为 N/A）",
              "No plottable dimension scores yet (all dimensions N/A)",
            )}
          </Text>
        ) : null}
      </YStack>

      {/* Colorblind-safe Legend with line style samples */}
      <XStack gap={12} flexWrap="wrap">
        {renderedSeries.map(({ item, style }) => (
          <XStack
            key={item.id}
            alignItems="center"
            gap={6}
            paddingHorizontal={8}
            paddingVertical={4}
            borderRadius={8}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="background"
          >
            <Svg width={22} height={10} viewBox="0 0 22 10">
              <Line
                x1={1}
                y1={5}
                x2={21}
                y2={5}
                stroke={style.stroke}
                strokeWidth={2.5}
                {...(style.dashArray ? { strokeDasharray: style.dashArray } : {})}
              />
            </Svg>
            <Text fontSize={12} fontWeight="600" color="color">
              {item.label}
            </Text>
            <Text fontSize={11} color="color" opacity={0.7}>
              ({isEn ? style.patternLabelEn : style.patternLabel} ·{" "}
              {item.eligible && item.totalAIQ !== null
                ? `AIQ ${item.totalAIQ.toFixed(2)}`
                : tr("N/A 未合格", "N/A Ineligible")}
              )
            </Text>
          </XStack>
        ))}
      </XStack>

      {/* Accessible numeric table alternative */}
      {showTable ? (
        <YStack
          gap={6}
          padding={10}
          borderRadius={10}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="background"
          accessibilityRole="summary"
          accessibilityLabel={tr(
            "5 维能力雷达图可访问数值表格",
            "Accessible 5D radar score table",
          )}
        >
          <XStack
            paddingBottom={6}
            borderBottomWidth={1}
            borderBottomColor="borderColor"
          >
            <Text flex={1.3} fontSize={11} fontWeight="700" color="color" opacity={0.75}>
              {tr("维度", "Dimension")}
            </Text>
            {renderedSeries.map(({ item, style }) => (
              <Text
                key={item.id}
                flex={1}
                fontSize={11}
                fontWeight="700"
                color={style.stroke as `#${string}`}
                textAlign="right"
                numberOfLines={1}
              >
                {item.label}
              </Text>
            ))}
          </XStack>

          {AIQ_DIMENSION_ORDER.map((dim) => (
            <XStack key={dim} paddingVertical={2} alignItems="center">
              <Text flex={1.3} fontSize={12} color="color">
                {getDimensionLabel(dim, locale, true)}
              </Text>
              {renderedSeries.map(({ item }) => {
                const score = item.scores[dim];
                return (
                  <Text
                    key={`${dim}-${item.id}`}
                    flex={1}
                    fontSize={12}
                    fontWeight={score !== null ? "600" : "400"}
                    color="color"
                    opacity={score !== null ? 1 : 0.55}
                    textAlign="right"
                  >
                    {formatScoreCell(score)}
                  </Text>
                );
              })}
            </XStack>
          ))}

          <XStack
            paddingTop={6}
            marginTop={2}
            borderTopWidth={1}
            borderTopColor="borderColor"
            alignItems="center"
          >
            <Text flex={1.3} fontSize={12} fontWeight="700" color="color">
              {tr("AIQ 总分", "Total AIQ")}
            </Text>
            {renderedSeries.map(({ item }) => (
              <Text
                key={`total-${item.id}`}
                flex={1}
                fontSize={12}
                fontWeight="700"
                color={item.eligible && item.totalAIQ !== null ? "color" : "#F59E0B"}
                textAlign="right"
              >
                {item.eligible && item.totalAIQ !== null
                  ? item.totalAIQ.toFixed(2)
                  : tr("N/A (未合格)", "N/A (Ineligible)")}
              </Text>
            ))}
          </XStack>
        </YStack>
      ) : null}
    </YStack>
  );
}
