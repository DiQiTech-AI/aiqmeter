import type { AIQDimension } from "@aiqmeter/core";

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface ChartSeriesStyle {
  readonly id: string;
  readonly stroke: string;
  readonly fill: string;
  readonly dashArray?: string;
  readonly patternLabel: string;
  readonly patternLabelEn: string;
}

/**
 * Colorblind-safe Okabe-Ito inspired palette paired with distinct line dash styles
 * so overlaid radar polygons and comparison bars remain distinguishable without relying on color alone.
 */
export const CHART_SERIES_PALETTE: readonly ChartSeriesStyle[] = [
  {
    id: "blue",
    stroke: "#38BDF8",
    fill: "#38BDF8",
    patternLabel: "实线",
    patternLabelEn: "Solid",
  },
  {
    id: "amber",
    stroke: "#F59E0B",
    fill: "#F59E0B",
    dashArray: "7 4",
    patternLabel: "虚线",
    patternLabelEn: "Dashed",
  },
  {
    id: "emerald",
    stroke: "#10B981",
    fill: "#10B981",
    dashArray: "2 4",
    patternLabel: "点线",
    patternLabelEn: "Dotted",
  },
  {
    id: "violet",
    stroke: "#A855F7",
    fill: "#A855F7",
    dashArray: "9 3 2 3",
    patternLabel: "点划线",
    patternLabelEn: "Dash-Dot",
  },
  {
    id: "rose",
    stroke: "#FB7185",
    fill: "#FB7185",
    dashArray: "12 4",
    patternLabel: "长虚线",
    patternLabelEn: "Long Dash",
  },
  {
    id: "teal",
    stroke: "#14B8A6",
    fill: "#14B8A6",
    dashArray: "4 2",
    patternLabel: "密虚线",
    patternLabelEn: "Dense Dash",
  },
];

export function getSeriesStyle(index: number): ChartSeriesStyle {
  const safeIndex =
    ((index % CHART_SERIES_PALETTE.length) + CHART_SERIES_PALETTE.length) %
    CHART_SERIES_PALETTE.length;
  return CHART_SERIES_PALETTE[safeIndex] ?? CHART_SERIES_PALETTE[0]!;
}

export interface DimensionMeta {
  readonly key: AIQDimension;
  readonly labelZh: string;
  readonly shortLabelZh: string;
  readonly labelEn: string;
}

export const AIQ_DIMENSION_ORDER: readonly AIQDimension[] = [
  "logic_reasoning",
  "mathematics",
  "coding",
  "instruction_following",
  "factuality",
];

export const AIQ_DIMENSION_META: Readonly<Record<AIQDimension, DimensionMeta>> =
  {
    logic_reasoning: {
      key: "logic_reasoning",
      labelZh: "逻辑推理",
      shortLabelZh: "逻辑",
      labelEn: "Logic Reasoning",
    },
    mathematics: {
      key: "mathematics",
      labelZh: "数学计算",
      shortLabelZh: "数学",
      labelEn: "Mathematics",
    },
    coding: {
      key: "coding",
      labelZh: "编程代码",
      shortLabelZh: "编程",
      labelEn: "Coding",
    },
    instruction_following: {
      key: "instruction_following",
      labelZh: "指令遵循",
      shortLabelZh: "指令",
      labelEn: "Instruction Following",
    },
    factuality: {
      key: "factuality",
      labelZh: "事实抗幻觉",
      shortLabelZh: "事实",
      labelEn: "Factuality",
    },
  };

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Converts polar coordinates (angle in degrees, 0 deg = 12 o'clock / top, clockwise positive)
 * to SVG Cartesian coordinates.
 */
export function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number,
): Point2D {
  const radians = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: roundCoord(cx + radius * Math.cos(radians)),
    y: roundCoord(cy + radius * Math.sin(radians)),
  };
}

/**
 * Builds an SVG arc path from startAngleDeg to endAngleDeg (clockwise, 0 deg = top).
 */
export function describeArcPath(
  cx: number,
  cy: number,
  radius: number,
  startAngleDeg: number,
  endAngleDeg: number,
): string {
  const sweep = endAngleDeg - startAngleDeg;
  if (Math.abs(sweep) < 0.001) {
    const pt = polarToCartesian(cx, cy, radius, startAngleDeg);
    return `M ${pt.x} ${pt.y}`;
  }
  const start = polarToCartesian(cx, cy, radius, startAngleDeg);
  const end = polarToCartesian(cx, cy, radius, endAngleDeg);
  const largeArcFlag = Math.abs(sweep) > 180 ? 1 : 0;
  const sweepFlag = sweep >= 0 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${roundCoord(radius)} ${roundCoord(radius)} 0 ${largeArcFlag} ${sweepFlag} ${end.x} ${end.y}`;
}

export interface GaugeTickGeometry {
  readonly value: number;
  readonly inner: Point2D;
  readonly outer: Point2D;
  readonly label: Point2D;
}

export interface GaugeGeometryInput {
  readonly width: number;
  readonly height: number;
  readonly strokeWidth: number;
  readonly value: number | null;
  readonly startAngleDeg?: number;
  readonly endAngleDeg?: number;
}

export interface GaugeGeometry {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly trackPath: string;
  readonly valuePath: string | null;
  readonly valueEndPoint: Point2D | null;
  readonly clampedValue: number | null;
  readonly ticks: readonly GaugeTickGeometry[];
}

/**
 * Computes geometry for a 0-100 AIQ arc gauge.
 * When value is null (ineligible), valuePath is null and no 0-score arc is drawn.
 */
export function computeGaugeGeometry(input: GaugeGeometryInput): GaugeGeometry {
  const startAngleDeg = input.startAngleDeg ?? -125;
  const endAngleDeg = input.endAngleDeg ?? 125;
  const cx = roundCoord(input.width / 2);
  const cy = roundCoord(input.height * 0.56);
  const maxRadiusByWidth = input.width / 2 - input.strokeWidth - 20;
  const maxRadiusByHeight = cy - input.strokeWidth - 16;
  const radius = Math.max(24, roundCoord(Math.min(maxRadiusByWidth, maxRadiusByHeight)));

  const trackPath = describeArcPath(cx, cy, radius, startAngleDeg, endAngleDeg);

  let clampedValue: number | null = null;
  let valuePath: string | null = null;
  let valueEndPoint: Point2D | null = null;

  if (input.value !== null && Number.isFinite(input.value)) {
    clampedValue = clamp(input.value, 0, 100);
    const ratio = clampedValue / 100;
    const targetAngle = startAngleDeg + (endAngleDeg - startAngleDeg) * ratio;
    valueEndPoint = polarToCartesian(cx, cy, radius, targetAngle);
    if (ratio > 0) {
      valuePath = describeArcPath(cx, cy, radius, startAngleDeg, targetAngle);
    }
  }

  const tickValues = [0, 25, 50, 75, 100];
  const ticks: GaugeTickGeometry[] = tickValues.map((tickVal) => {
    const angle = startAngleDeg + (endAngleDeg - startAngleDeg) * (tickVal / 100);
    return {
      value: tickVal,
      inner: polarToCartesian(cx, cy, radius - input.strokeWidth / 2 - 4, angle),
      outer: polarToCartesian(cx, cy, radius - input.strokeWidth / 2 - 10, angle),
      label: polarToCartesian(cx, cy, radius + input.strokeWidth / 2 + 14, angle),
    };
  });

  return {
    cx,
    cy,
    radius,
    trackPath,
    valuePath,
    valueEndPoint,
    clampedValue,
    ticks,
  };
}

export interface RadarAxisGeometry {
  readonly index: number;
  readonly angleDeg: number;
  readonly outerPoint: Point2D;
  readonly labelPoint: Point2D;
  readonly textAnchor: "start" | "middle" | "end";
}

export function computeRadarAxes(params: {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly count: number;
  readonly labelOffset?: number;
  readonly startAngleDeg?: number;
}): readonly RadarAxisGeometry[] {
  const { cx, cy, radius, count } = params;
  const labelOffset = params.labelOffset ?? 24;
  const startAngleDeg = params.startAngleDeg ?? 0;
  const step = 360 / Math.max(3, count);

  const axes: RadarAxisGeometry[] = [];
  for (let i = 0; i < count; i += 1) {
    const angleDeg = startAngleDeg + i * step;
    const outerPoint = polarToCartesian(cx, cy, radius, angleDeg);
    const labelPoint = polarToCartesian(cx, cy, radius + labelOffset, angleDeg);
    const dx = labelPoint.x - cx;
    let textAnchor: "start" | "middle" | "end" = "middle";
    if (dx > 8) textAnchor = "start";
    else if (dx < -8) textAnchor = "end";
    axes.push({
      index: i,
      angleDeg,
      outerPoint,
      labelPoint,
      textAnchor,
    });
  }
  return axes;
}

export interface RadarGridLevel {
  readonly levelValue: number;
  readonly ratio: number;
  readonly points: readonly Point2D[];
  readonly pointsString: string;
}

export function pointsToSvgString(points: readonly Point2D[]): string {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

export function computeRadarGridPolygons(params: {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly count: number;
  readonly levels?: readonly number[];
  readonly maxValue?: number;
  readonly startAngleDeg?: number;
}): readonly RadarGridLevel[] {
  const levels = params.levels ?? [20, 40, 60, 80, 100];
  const maxValue = params.maxValue ?? 100;
  const startAngleDeg = params.startAngleDeg ?? 0;
  const step = 360 / Math.max(3, params.count);

  return levels.map((levelValue) => {
    const ratio = clamp(levelValue / maxValue, 0, 1);
    const r = params.radius * ratio;
    const points: Point2D[] = [];
    for (let i = 0; i < params.count; i += 1) {
      points.push(polarToCartesian(params.cx, params.cy, r, startAngleDeg + i * step));
    }
    return {
      levelValue,
      ratio,
      points,
      pointsString: pointsToSvgString(points),
    };
  });
}

export interface RadarSeriesVertex {
  readonly axisIndex: number;
  readonly value: number | null;
  readonly point: Point2D;
  readonly isMissing: boolean;
}

export interface RadarSeriesPolygon {
  readonly vertices: readonly RadarSeriesVertex[];
  readonly pointsString: string;
  readonly hasCompleteValues: boolean;
  readonly hasAnyValue: boolean;
}

export function computeRadarSeriesPolygon(params: {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly values: readonly (number | null)[];
  readonly maxValue?: number;
  readonly startAngleDeg?: number;
}): RadarSeriesPolygon {
  const maxValue = params.maxValue ?? 100;
  const startAngleDeg = params.startAngleDeg ?? 0;
  const count = Math.max(3, params.values.length);
  const step = 360 / count;

  let hasAnyValue = false;
  let hasCompleteValues = params.values.length > 0;

  const vertices: RadarSeriesVertex[] = params.values.map((rawVal, idx) => {
    const angleDeg = startAngleDeg + idx * step;
    if (rawVal === null || !Number.isFinite(rawVal)) {
      hasCompleteValues = false;
      return {
        axisIndex: idx,
        value: null,
        point: { x: roundCoord(params.cx), y: roundCoord(params.cy) },
        isMissing: true,
      };
    }
    hasAnyValue = true;
    const clamped = clamp(rawVal, 0, maxValue);
    const r = params.radius * (clamped / maxValue);
    return {
      axisIndex: idx,
      value: clamped,
      point: polarToCartesian(params.cx, params.cy, r, angleDeg),
      isMissing: false,
    };
  });

  const polygonPoints = vertices.map((v) => v.point);

  return {
    vertices,
    pointsString: pointsToSvgString(polygonPoints),
    hasCompleteValues,
    hasAnyValue,
  };
}

export interface BarScaleItem {
  readonly value: number | null;
  readonly ratio: number | null;
}

export interface BarScaleResult {
  readonly domainMax: number;
  readonly ticks: readonly number[];
  readonly items: readonly BarScaleItem[];
}

function computeNiceUpperBound(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) {
    return 100;
  }
  const exponent = Math.floor(Math.log10(rawMax));
  const magnitude = Math.pow(10, exponent);
  const normalized = rawMax / magnitude;
  let niceNormalized: number;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 1.2) niceNormalized = 1.2;
  else if (normalized <= 1.5) niceNormalized = 1.5;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 2.5) niceNormalized = 2.5;
  else if (normalized <= 3) niceNormalized = 3;
  else if (normalized <= 4) niceNormalized = 4;
  else if (normalized <= 5) niceNormalized = 5;
  else if (normalized <= 6) niceNormalized = 6;
  else if (normalized <= 8) niceNormalized = 8;
  else niceNormalized = 10;
  return niceNormalized * magnitude;
}

/**
 * Computes bar chart scaling ratios and clean axis ticks.
 * Null values remain ratio = null so callers render "N/A" without drawing a 0-length bar.
 */
export function computeBarScale(params: {
  readonly values: readonly (number | null)[];
  readonly fixedMax?: number;
  readonly tickCount?: number;
}): BarScaleResult {
  const tickCount = Math.max(2, params.tickCount ?? 4);
  const finiteValues = params.values.filter(
    (v): v is number => v !== null && Number.isFinite(v) && v >= 0,
  );
  const observedMax = finiteValues.length > 0 ? Math.max(...finiteValues) : 0;
  const domainMax =
    params.fixedMax !== undefined
      ? params.fixedMax
      : computeNiceUpperBound(observedMax > 0 ? observedMax * 1.12 : 10);

  const ticks: number[] = [];
  for (let i = 0; i <= tickCount; i += 1) {
    ticks.push(roundCoord((domainMax * i) / tickCount));
  }

  const items: BarScaleItem[] = params.values.map((v) => {
    if (v === null || !Number.isFinite(v) || v < 0) {
      return { value: null, ratio: null };
    }
    return {
      value: v,
      ratio: domainMax > 0 ? clamp(v / domainMax, 0, 1) : 0,
    };
  });

  return {
    domainMax,
    ticks,
    items,
  };
}
