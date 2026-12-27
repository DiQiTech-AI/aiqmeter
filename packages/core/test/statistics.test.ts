import { describe, expect, it } from "vitest";
import { nearestRankPercentile } from "../src/statistics";

describe("nearestRankPercentile", () => {
  it("uses the nearest-rank definition", () => {
    expect(nearestRankPercentile([1, 2, 3, 4, 5], 0.95)).toBe(5);
  });

  it("handles unsorted arrays without mutating input", () => {
    const input = [210, 120, 160];
    expect(nearestRankPercentile(input, 0.95)).toBe(210);
    expect(input).toEqual([210, 120, 160]);
  });

  it("returns null for empty arrays or out-of-range percentiles", () => {
    expect(nearestRankPercentile([], 0.95)).toBeNull();
    expect(nearestRankPercentile([1, 2, 3], 0)).toBeNull();
    expect(nearestRankPercentile([1, 2, 3], 1.1)).toBeNull();
  });
});
