import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";
import { Text, XStack, YStack, useMedia } from "tamagui";
import type { AIQDimension } from "@aiqmeter/core";
import type { ShareCardData } from "@/features/export";
import { getDimensionLabel, useI18n, type AppLocale } from "@/i18n";

export interface ShareCardProps {
  readonly data: ShareCardData;
}

const DIMENSION_COLORS: Readonly<
  Record<AIQDimension, { readonly start: string; readonly end: string }>
> = {
  logic_reasoning: { start: "#38BDF8", end: "#3B82F6" },
  mathematics: { start: "#818CF8", end: "#6366F1" },
  coding: { start: "#34D399", end: "#10B981" },
  instruction_following: { start: "#C084FC", end: "#A855F7" },
  factuality: { start: "#FBBF24", end: "#F59E0B" },
};

function clampScore(value: number | null): number {
  if (value === null || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}

function getTierMeta(
  score: number | null,
  eligible: boolean,
  locale: AppLocale,
): {
  readonly code: string;
  readonly label: string;
  readonly color: `#${string}`;
} {
  if (!eligible || score === null || !Number.isFinite(score)) {
    return {
      code: "N/A",
      label: locale === "en" ? "INCOMPLETE 5D" : "未完成五维评分",
      color: "#64748B",
    };
  }
  if (score >= 90) {
    return { code: "S+", label: "FLAGSHIP TIER", color: "#38BDF8" };
  }
  if (score >= 80) {
    return { code: "S", label: "ELITE TIER", color: "#10B981" };
  }
  if (score >= 70) {
    return { code: "A", label: "STRONG TIER", color: "#818CF8" };
  }
  if (score >= 55) {
    return { code: "B", label: "SOLID TIER", color: "#F59E0B" };
  }
  return { code: "C", label: "BASELINE TIER", color: "#F87171" };
}

function formatMetricValue(
  value: number | null,
  digits: number,
  unit: string,
): string {
  if (value === null || !Number.isFinite(value)) {
    return "--";
  }
  const formatted =
    digits === 0 ? String(Math.round(value)) : value.toFixed(digits);
  return unit.length > 0 ? `${formatted} ${unit}` : formatted;
}

function formatSuccessRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) {
    return "--";
  }
  return `${(rate * 100).toFixed(1)}%`;
}

function AiqGaugeSvg({
  score,
  eligible,
}: {
  readonly score: number | null;
  readonly eligible: boolean;
}) {
  const size = 160;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 60;
  const strokeWidth = 11;
  const circumference = 2 * Math.PI * radius;
  const normalized = eligible ? clampScore(score) : 0;
  const dashOffset = circumference * (1 - normalized / 100);
  const displayText =
    eligible && score !== null && Number.isFinite(score)
      ? score.toFixed(1)
      : "--";

  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      accessibilityLabel={`AIQ 综合得分 ${displayText}`}
    >
      <Defs>
        <LinearGradient id="aiqGaugeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#38BDF8" />
          <Stop offset="55%" stopColor="#6366F1" />
          <Stop offset="100%" stopColor="#10B981" />
        </LinearGradient>
      </Defs>

      {/* Outer subtle telemetry ring */}
      <Circle
        cx={cx}
        cy={cy}
        r={72}
        stroke="#1E2D50"
        strokeWidth={1}
        strokeDasharray="3 5"
        fill="none"
      />

      {/* Base track */}
      <Circle
        cx={cx}
        cy={cy}
        r={radius}
        stroke="#16213E"
        strokeWidth={strokeWidth}
        fill="#0A1226"
      />

      {/* Active progress arc */}
      {eligible && score !== null ? (
        <G transform={`rotate(-90 ${cx} ${cy})`}>
          <Circle
            cx={cx}
            cy={cy}
            r={radius}
            stroke="url(#aiqGaugeGrad)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={dashOffset}
            fill="none"
          />
        </G>
      ) : null}

      <SvgText
        x={cx}
        y={cy - 18}
        fill="#7DD3FC"
        fontSize={10}
        fontWeight="700"
        letterSpacing={1.5}
        textAnchor="middle"
      >
        AIQ SCORE
      </SvgText>

      <SvgText
        x={cx}
        y={cy + 14}
        fill="#F8FAFC"
        fontSize={32}
        fontWeight="800"
        textAnchor="middle"
      >
        {displayText}
      </SvgText>

      <SvgText
        x={cx}
        y={cy + 33}
        fill="#94A3B8"
        fontSize={11}
        fontWeight="600"
        textAnchor="middle"
      >
        {eligible ? "/ 100.0" : "INELIGIBLE"}
      </SvgText>
    </Svg>
  );
}

function DimensionBarSvg({
  dimension,
  score,
}: {
  readonly dimension: AIQDimension;
  readonly score: number | null;
}) {
  const palette = DIMENSION_COLORS[dimension];
  const pct = score !== null && Number.isFinite(score) ? clampScore(score) : 0;
  const gradId = `dim-grad-${dimension}`;
  const trackWidth = 220;
  const fillWidth = Math.max(0, Math.round((pct / 100) * trackWidth));

  return (
    <Svg width="100%" height={10} viewBox={`0 0 ${trackWidth} 10`}>
      <Defs>
        <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor={palette.start} />
          <Stop offset="100%" stopColor={palette.end} />
        </LinearGradient>
      </Defs>
      <Rect
        x={0}
        y={1}
        width={trackWidth}
        height={8}
        rx={4}
        fill="#16213E"
      />
      {score !== null && fillWidth > 0 ? (
        <Rect
          x={0}
          y={1}
          width={Math.max(6, fillWidth)}
          height={8}
          rx={4}
          fill={`url(#${gradId})`}
        />
      ) : null}
    </Svg>
  );
}

export function ShareCard({ data }: ShareCardProps) {
  const media = useMedia();
  const { locale, tr } = useI18n();
  const isWide = media.md || media.lg;
  const tier = getTierMeta(data.totalAIQ, data.aiqEligible, locale);

  return (
    <YStack
      width="100%"
      borderRadius={18}
      borderWidth={1}
      borderColor="#23345C"
      backgroundColor="#070D1D"
      overflow="hidden"
      padding={20}
      gap={18}
    >
      {/* Decorative top accent line */}
      <YStack height={3} width="100%" marginTop={-20} marginHorizontal={-20}>
        <Svg width="100%" height={3} viewBox="0 0 400 3" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="cardTopAccent" x1="0%" y1="0%" x2="100%" y2="0%">
              <Stop offset="0%" stopColor="#38BDF8" />
              <Stop offset="50%" stopColor="#6366F1" />
              <Stop offset="100%" stopColor="#10B981" />
            </LinearGradient>
          </Defs>
          <Line
            x1={0}
            y1={1.5}
            x2={400}
            y2={1.5}
            stroke="url(#cardTopAccent)"
            strokeWidth={3}
          />
        </Svg>
      </YStack>

      {/* Header: Brand + Model Display Name + Tier Badge */}
      <XStack
        justifyContent="space-between"
        alignItems="flex-start"
        gap={12}
        flexWrap="wrap"
      >
        <YStack gap={4} flex={1} minWidth={200}>
          <XStack alignItems="center" gap={8}>
            <YStack
              paddingHorizontal={8}
              paddingVertical={3}
              borderRadius={6}
              backgroundColor="#102143"
              borderWidth={1}
              borderColor="#25427A"
            >
              <Text
                fontSize={10}
                fontWeight="800"
                letterSpacing={1.2}
                color="#38BDF8"
              >
                AIQMETER BENCHMARK
              </Text>
            </YStack>
            <Text fontSize={11} fontWeight="600" color="#94A3B8">
              {data.date}
            </Text>
          </XStack>
          <Text
            fontSize={22}
            fontWeight="800"
            color="#F8FAFC"
            numberOfLines={2}
          >
            {data.modelDisplayName}
          </Text>
        </YStack>

        <YStack
          alignItems="flex-end"
          paddingHorizontal={12}
          paddingVertical={8}
          borderRadius={12}
          backgroundColor="#0E1730"
          borderWidth={1}
          borderColor={tier.color}
        >
          <Text fontSize={18} fontWeight="800" color={tier.color}>
            {tier.code}
          </Text>
          <Text fontSize={10} fontWeight="700" color="#CBD5E1">
            {tier.label}
          </Text>
        </YStack>
      </XStack>

      {/* Hero Section: AIQ Circular Gauge + 5 Dimension Bars */}
      <XStack
        flexDirection={isWide ? "row" : "column"}
        gap={18}
        alignItems="center"
        padding={16}
        borderRadius={14}
        backgroundColor="#0C1429"
        borderWidth={1}
        borderColor="#1B2A4D"
      >
        <YStack alignItems="center" justifyContent="center" gap={6}>
          <AiqGaugeSvg score={data.totalAIQ} eligible={data.aiqEligible} />
          <Text fontSize={11} color="#94A3B8" textAlign="center">
            {data.aiqEligible
              ? tr("五维加权综合智商指数", "5-Dimension Weighted AIQ Index")
              : tr("尚有维度缺测，暂不计总分", "Incomplete dimensions; total N/A")}
          </Text>
        </YStack>

        <YStack flex={1} width="100%" gap={10}>
          <Text
            fontSize={12}
            fontWeight="700"
            letterSpacing={0.8}
            color="#94A3B8"
          >
            {tr("五维能力分解（AIQ DIMENSIONS）", "AIQ DIMENSIONS BREAKDOWN")}
          </Text>
          {data.dimensions.map((item) => (
            <YStack key={item.dimension} gap={4}>
              <XStack justifyContent="space-between" alignItems="center">
                <Text fontSize={13} fontWeight="600" color="#E2E8F0">
                  {getDimensionLabel(item.dimension, locale, true)}
                </Text>
                <Text fontSize={13} fontWeight="700" color="#F8FAFC">
                  {item.score !== null && Number.isFinite(item.score)
                    ? item.score.toFixed(1)
                    : "N/A"}
                </Text>
              </XStack>
              <DimensionBarSvg dimension={item.dimension} score={item.score} />
            </YStack>
          ))}
        </YStack>
      </XStack>

      {/* Core Performance Telemetry Grid */}
      <XStack flexWrap="wrap" gap={10}>
        <YStack
          flex={1}
          minWidth={135}
          padding={12}
          borderRadius={12}
          backgroundColor="#0E1730"
          borderWidth={1}
          borderColor="#1D2C52"
          gap={4}
        >
          <Text fontSize={11} fontWeight="600" color="#94A3B8">
            {tr("TTFT 首字延迟", "TTFT First Token")}
          </Text>
          <Text fontSize={18} fontWeight="800" color="#38BDF8">
            {formatMetricValue(data.ttftMeanMs, 0, "ms")}
          </Text>
          <Text fontSize={11} color="#64748B">
            P95: {formatMetricValue(data.ttftP95Ms, 0, "ms")}
          </Text>
        </YStack>

        <YStack
          flex={1}
          minWidth={135}
          padding={12}
          borderRadius={12}
          backgroundColor="#0E1730"
          borderWidth={1}
          borderColor="#1D2C52"
          gap={4}
        >
          <Text fontSize={11} fontWeight="600" color="#94A3B8">
            {tr("生成吞吐速度", "Throughput")}
          </Text>
          <Text fontSize={18} fontWeight="800" color="#10B981">
            {formatMetricValue(data.throughputMeanTps, 1, "tok/s")}
          </Text>
          <Text fontSize={11} color="#64748B">
            P95: {formatMetricValue(data.throughputP95Tps, 1, "tok/s")}
          </Text>
        </YStack>

        <YStack
          flex={1}
          minWidth={135}
          padding={12}
          borderRadius={12}
          backgroundColor="#0E1730"
          borderWidth={1}
          borderColor="#1D2C52"
          gap={4}
        >
          <Text fontSize={11} fontWeight="600" color="#94A3B8">
            {tr("任务成功率", "Success Rate")}
          </Text>
          <Text fontSize={18} fontWeight="800" color="#C084FC">
            {formatSuccessRate(data.successRate)}
          </Text>
          <Text fontSize={11} color="#64748B">
            {tr("终态逻辑单元统计", "Terminal units")}
          </Text>
        </YStack>

        <YStack
          flex={1}
          minWidth={135}
          padding={12}
          borderRadius={12}
          backgroundColor="#0E1730"
          borderWidth={1}
          borderColor="#1D2C52"
          gap={4}
        >
          <Text fontSize={11} fontWeight="600" color="#94A3B8">
            {tr("有效样本数", "Samples")}
          </Text>
          <Text fontSize={18} fontWeight="800" color="#FBBF24">
            {data.sampleCount}
          </Text>
          <Text fontSize={11} color="#64748B">
            {tr("非 Warmup 性能样本", "Non-warmup runs")}
          </Text>
        </YStack>
      </XStack>

      {/* Footer Metadata Strip (ADR-002 Privacy Whitelist) */}
      <XStack
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        gap={8}
        paddingTop={12}
        borderTopWidth={1}
        borderTopColor="#1B2A4D"
      >
        <XStack gap={12} flexWrap="wrap">
          <Text fontSize={11} color="#94A3B8">
            {tr("题库版本", "Suite")}: v{data.datasetVersion}
          </Text>
          <Text fontSize={11} color="#94A3B8">
            {tr("算法", "Algo")}: {data.algorithmVersion}
          </Text>
          <Text fontSize={11} color="#94A3B8">
            {tr("日期", "Date")}: {data.date}
          </Text>
        </XStack>
        <Text fontSize={11} fontWeight="600" color="#34D399">
          {tr("隐私白名单脱敏 · 不含端点与密钥", "Redacted · Zero keys or endpoints")}
        </Text>
      </XStack>
    </YStack>
  );
}
