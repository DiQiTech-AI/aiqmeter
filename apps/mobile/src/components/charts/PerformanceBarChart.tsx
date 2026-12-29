import { useMemo, useState } from "react";
import Svg, { G, Line, Rect, Text as SvgText } from "react-native-svg";
import { Button, Text, XStack, YStack, useTheme } from "tamagui";
import type { MetricSummary, PerformanceAggregate } from "@aiqmeter/core";
import { useI18n } from "@/i18n";
import { computeBarScale, getSeriesStyle } from "./geometry";

export type PerformanceChartMetric =
  | "ttftMs"
  | "throughputTokensPerSecond"
  | "totalLatencyMs"
  | "successRate";

export interface PerformanceBarItem {
  readonly id: string;
  readonly label: string;
  readonly subLabel?: string;
  readonly performance: PerformanceAggregate;
}

export interface PerformanceBarChartProps {
  readonly items: readonly PerformanceBarItem[];
  readonly initialMetric?: PerformanceChartMetric;
  readonly title?: string;
  readonly defaultShowTable?: boolean;
}

interface MetricOptionMeta {
  readonly key: PerformanceChartMetric;
  readonly label: string;
  readonly unit: string;
  readonly decimals: number;
  readonly directionHintZh: string;
  readonly directionHintEn: string;
  readonly fixedMax?: number;
}

const METRIC_OPTIONS: readonly MetricOptionMeta[] = [
  {
    key: "ttftMs",
    label: "TTFT",
    unit: "ms",
    decimals: 0,
    directionHintZh: "越低越快",
    directionHintEn: "lower is faster",
  },
  {
    key: "throughputTokensPerSecond",
    label: "Throughput",
    unit: "tok/s",
    decimals: 1,
    directionHintZh: "越高越快",
    directionHintEn: "higher is faster",
  },
  {
    key: "totalLatencyMs",
    label: "Total Latency",
    unit: "ms",
    decimals: 0,
    directionHintZh: "越低越快",
    directionHintEn: "lower is faster",
  },
  {
    key: "successRate",
    label: "Success Rate",
    unit: "%",
    decimals: 1,
    directionHintZh: "越高越稳",
    directionHintEn: "higher is better",
    fixedMax: 100,
  },
];

function extractMetricValue(
  perf: PerformanceAggregate,
  metric: PerformanceChartMetric,
): {
  readonly primary: number | null;
  readonly p95: number | null;
  readonly sampleCount: number;
  readonly summary?: MetricSummary;
} {
  if (metric === "successRate") {
    return {
      primary:
        perf.successRate !== null && Number.isFinite(perf.successRate)
          ? perf.successRate * 100
          : null,
      p95: null,
      sampleCount: perf.eligibleTerminalUnitCount,
    };
  }
  const summary = perf[metric];
  return {
    primary: summary.mean,
    p95: summary.p95,
    sampleCount: summary.sampleCount,
    summary,
  };
}

function formatMetricNumber(
  value: number | null,
  decimals: number,
  unit: string,
): string {
  if (value === null || !Number.isFinite(value)) return "N/A";
  const formatted =
    decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals);
  return unit === "%" ? `${formatted}%` : `${formatted} ${unit}`;
}

export function PerformanceBarChart({
  items,
  initialMetric = "ttftMs",
  title,
  defaultShowTable = true,
}: PerformanceBarChartProps) {
  const theme = useTheme();
  const { isEn, tr } = useI18n();
  const resolvedTitle = title ?? tr("性能指标横向对比", "Performance Comparison");
  const textColor = theme.color?.val ?? "#F3F6FC";
  const borderColor = theme.borderColor?.val ?? "#243052";

  const [selectedMetric, setSelectedMetric] =
    useState<PerformanceChartMetric>(initialMetric);
  const [showTable, setShowTable] = useState(defaultShowTable);

  const metricMeta = useMemo(
    () =>
      METRIC_OPTIONS.find((m) => m.key === selectedMetric) ?? METRIC_OPTIONS[0]!,
    [selectedMetric],
  );

  const extracted = useMemo(
    () =>
      items.map((item, idx) => ({
        item,
        style: getSeriesStyle(idx),
        data: extractMetricValue(item.performance, selectedMetric),
      })),
    [items, selectedMetric],
  );

  const scale = useMemo(
    () =>
      computeBarScale({
        values: extracted.map((e) => e.data.primary),
        ...(metricMeta.fixedMax !== undefined
          ? { fixedMax: metricMeta.fixedMax }
          : {}),
        tickCount: 4,
      }),
    [extracted, metricMeta.fixedMax],
  );

  const svgWidth = 560;
  const leftPadding = 136;
  const rightPadding = 96;
  const topPadding = 14;
  const bottomPadding = 28;
  const rowHeight = 40;
  const barHeight = 20;
  const plotWidth = svgWidth - leftPadding - rightPadding;
  const svgHeight =
    topPadding + Math.max(1, extracted.length) * rowHeight + bottomPadding;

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
        <YStack gap={2}>
          <Text fontSize={14} fontWeight="700" color="color">
            {resolvedTitle}
          </Text>
          <Text fontSize={12} color="color" opacity={0.7}>
            {tr(
              `当前指标：${metricMeta.label}（${metricMeta.unit} · ${metricMeta.directionHintZh}），缺测标为 N/A 不画 0 柱`,
              `Metric: ${metricMeta.label} (${metricMeta.unit} · ${metricMeta.directionHintEn}); missing samples shown as N/A`,
            )}
          </Text>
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
              ? tr("隐藏数据表", "Hide Table")
              : tr("显示数据表", "Show Table")}
          </Text>
        </Button>
      </XStack>

      {/* Metric switcher */}
      <XStack gap={8} flexWrap="wrap">
        {METRIC_OPTIONS.map((opt) => {
          const active = opt.key === selectedMetric;
          return (
            <Button
              key={opt.key}
              size="sm"
              onPress={() => setSelectedMetric(opt.key)}
              backgroundColor={active ? "accentBackground" : "background"}
              borderWidth={1}
              borderColor={active ? "accentBackground" : "borderColor"}
            >
              <Text
                fontSize={12}
                fontWeight={active ? "700" : "500"}
                color={active ? "accentColor" : "color"}
              >
                {opt.label} ({opt.unit})
              </Text>
            </Button>
          );
        })}
      </XStack>

      {/* Responsive SVG Bar Chart */}
      <YStack width="100%" alignItems="center">
        <Svg
          width="100%"
          height={svgHeight}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          accessibilityRole="image"
          accessibilityLabel={`${title}，当前展示 ${metricMeta.label}`}
        >
          {/* Vertical grid lines & axis ticks */}
          <G>
            {scale.ticks.map((tick) => {
              const ratio = scale.domainMax > 0 ? tick / scale.domainMax : 0;
              const x = leftPadding + ratio * plotWidth;
              return (
                <G key={tick}>
                  <Line
                    x1={x}
                    y1={topPadding}
                    x2={x}
                    y2={svgHeight - bottomPadding}
                    stroke={borderColor}
                    strokeWidth={1}
                    {...(tick === 0 ? {} : { strokeDasharray: "3 3" })}
                    opacity={0.7}
                  />
                  <SvgText
                    x={x}
                    y={svgHeight - 8}
                    fill={textColor}
                    opacity={0.6}
                    fontSize={10}
                    textAnchor="middle"
                  >
                    {metricMeta.decimals === 0
                      ? Math.round(tick)
                      : Number(tick.toFixed(1))}
                  </SvgText>
                </G>
              );
            })}
          </G>

          {/* Horizontal bars */}
          <G>
            {extracted.map(({ item, style, data }, idx) => {
              const scaleItem = scale.items[idx];
              const yCenter = topPadding + idx * rowHeight + rowHeight / 2;
              const barY = yCenter - barHeight / 2;
              const truncatedLabel =
                item.label.length > 16
                  ? `${item.label.slice(0, 15)}…`
                  : item.label;

              const hasValue =
                scaleItem !== undefined &&
                scaleItem.ratio !== null &&
                data.primary !== null;
              const barWidth = hasValue
                ? Math.max(4, scaleItem.ratio * plotWidth)
                : 0;

              return (
                <G key={item.id}>
                  <SvgText
                    x={leftPadding - 10}
                    y={yCenter + 4}
                    fill={textColor}
                    fontSize={11}
                    fontWeight="600"
                    textAnchor="end"
                  >
                    {truncatedLabel}
                  </SvgText>

                  {/* Track background */}
                  <Rect
                    x={leftPadding}
                    y={barY}
                    width={plotWidth}
                    height={barHeight}
                    rx={4}
                    fill={borderColor}
                    opacity={0.22}
                  />

                  {hasValue ? (
                    <>
                      <Rect
                        x={leftPadding}
                        y={barY}
                        width={barWidth}
                        height={barHeight}
                        rx={4}
                        fill={style.fill}
                        fillOpacity={0.85}
                      />
                      <SvgText
                        x={leftPadding + plotWidth + 8}
                        y={yCenter + 4}
                        fill={textColor}
                        fontSize={11}
                        fontWeight="700"
                        textAnchor="start"
                      >
                        {formatMetricNumber(
                          data.primary,
                          metricMeta.decimals,
                          metricMeta.unit,
                        )}
                      </SvgText>
                    </>
                  ) : (
                    <SvgText
                      x={leftPadding + 10}
                      y={yCenter + 4}
                      fill="#94A3B8"
                      fontSize={11}
                      fontWeight="600"
                      textAnchor="start"
                    >
                      {tr("N/A（无有效样本）", "N/A (no samples)")}
                    </SvgText>
                  )}
                </G>
              );
            })}
          </G>
        </Svg>
      </YStack>

      {/* Accessible data table */}
      {showTable ? (
        <YStack
          gap={6}
          padding={10}
          borderRadius={10}
          borderWidth={1}
          borderColor="borderColor"
          backgroundColor="background"
          accessibilityRole="summary"
          accessibilityLabel={`${metricMeta.label} 性能数据表`}
        >
          <XStack
            paddingBottom={6}
            borderBottomWidth={1}
            borderBottomColor="borderColor"
          >
            <Text flex={1.5} fontSize={11} fontWeight="700" color="color" opacity={0.75}>
              {tr("模型", "Model")}
            </Text>
            <Text flex={1} fontSize={11} fontWeight="700" color="color" opacity={0.75} textAlign="right">
              {selectedMetric === "successRate"
                ? tr("成功率", "Rate")
                : tr("均值", "Mean")}
            </Text>
            {selectedMetric !== "successRate" ? (
              <Text flex={1.2} fontSize={11} fontWeight="700" color="color" opacity={0.75} textAlign="right">
                P95
              </Text>
            ) : null}
            <Text flex={0.8} fontSize={11} fontWeight="700" color="color" opacity={0.75} textAlign="right">
              {tr("样本 n", "n")}
            </Text>
          </XStack>

          {extracted.map(({ item, style, data }) => {
            const p95LowSample =
              selectedMetric !== "successRate" && data.sampleCount < 20;
            return (
              <XStack key={item.id} paddingVertical={3} alignItems="center">
                <YStack flex={1.5}>
                  <Text
                    fontSize={12}
                    fontWeight="600"
                    color={style.stroke as `#${string}`}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                  {item.subLabel ? (
                    <Text fontSize={10} color="color" opacity={0.65} numberOfLines={1}>
                      {item.subLabel}
                    </Text>
                  ) : null}
                </YStack>
                <Text
                  flex={1}
                  fontSize={12}
                  fontWeight="600"
                  color="color"
                  opacity={data.primary !== null ? 1 : 0.55}
                  textAlign="right"
                >
                  {formatMetricNumber(
                    data.primary,
                    metricMeta.decimals,
                    metricMeta.unit,
                  )}
                </Text>
                {selectedMetric !== "successRate" ? (
                  <YStack flex={1.2} alignItems="flex-end">
                    <Text
                      fontSize={12}
                      color="color"
                      opacity={data.p95 !== null ? 0.9 : 0.55}
                    >
                      {formatMetricNumber(
                        data.p95,
                        metricMeta.decimals,
                        metricMeta.unit,
                      )}
                    </Text>
                    {p95LowSample ? (
                      <Text fontSize={10} color="#F59E0B">
                        {isEn ? "Low n" : "样本不足"}
                      </Text>
                    ) : null}
                  </YStack>
                ) : null}
                <Text flex={0.8} fontSize={12} color="color" opacity={0.8} textAlign="right">
                  {data.sampleCount}
                </Text>
              </XStack>
            );
          })}
        </YStack>
      ) : null}
    </YStack>
  );
}
