import { describe, expect, it } from "vitest";
import {
  ALL_AIQ_DIMENSIONS,
  BUILTIN_DEFAULT_DATASET,
  computeDatasetIntegrityDigest,
  createDatasetValidator,
  DEFAULT_DATASET_ID,
  getBuiltinDefaultDataset,
  isSafeRegexPattern,
  selectDatasetCases,
  summarizeDataset,
  validateDataset,
  type CaseId,
  type DatasetSchema,
  type Sha256,
} from "../src/index";

function cloneDataset(dataset: DatasetSchema = BUILTIN_DEFAULT_DATASET): DatasetSchema {
  return JSON.parse(JSON.stringify(dataset)) as DatasetSchema;
}

describe("datasets: builtin & validator", () => {
  it("validates BUILTIN_DEFAULT_DATASET with all 5 AIQ dimensions and performance cases", () => {
    const dataset = getBuiltinDefaultDataset();
    expect(dataset.id).toBe(DEFAULT_DATASET_ID);
    expect(dataset.integrity?.algorithm).toBe("sha256");

    const result = validateDataset(dataset);
    expect(result.ok).toBe(true);

    const summary = summarizeDataset(dataset);
    expect(summary.performanceCaseCount).toBeGreaterThanOrEqual(2);
    expect(summary.warmupCaseCount).toBeGreaterThanOrEqual(1);
    expect(summary.aiqCaseCount).toBeGreaterThanOrEqual(15);
    expect(summary.coversAllDimensions).toBe(true);
    expect(summary.missingDimensions).toEqual([]);
    expect(summary.integrityMatches).toBe(true);
    expect(summary.objectiveCaseCount).toBeGreaterThanOrEqual(10);
    expect(summary.judgeCaseCount).toBeGreaterThanOrEqual(5);

    for (const dim of ALL_AIQ_DIMENSIONS) {
      expect(summary.dimensionCounts[dim]).toBeGreaterThanOrEqual(3);
    }
  });

  it("rejects invalid schema payloads with schema_invalid", () => {
    const res = validateDataset({ schema: "wrong", schemaVersion: "2.0" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.code === "schema_invalid")).toBe(true);
    }
  });

  it("detects duplicate case IDs (duplicate_case_id)", () => {
    const ds = cloneDataset();
    const first = ds.cases[0]!;
    const mutated: DatasetSchema = {
      ...ds,
      cases: [...ds.cases, { ...first }],
    };
    const withoutIntegrity = { ...mutated, integrity: undefined };
    delete (withoutIntegrity as { integrity?: unknown }).integrity;

    const res = validateDataset(withoutIntegrity);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.code === "duplicate_case_id")).toBe(true);
    }
  });

  it("detects invalid judge criterion weights and score bounds (invalid_weight)", () => {
    const ds = cloneDataset();
    const judgeCase = ds.cases.find(
      (c) => c.kind === "aiq" && c.evaluation.mode === "llm_judge",
    );
    expect(judgeCase).toBeDefined();

    if (judgeCase && judgeCase.kind === "aiq" && judgeCase.evaluation.mode === "llm_judge") {
      const badNegativeWeight = {
        ...ds,
        cases: [
          {
            ...judgeCase,
            evaluation: {
              ...judgeCase.evaluation,
              rubric: {
                ...judgeCase.evaluation.rubric,
                criteria: judgeCase.evaluation.rubric.criteria.map((c, idx) =>
                  idx === 0 ? { ...c, weight: -0.5, minScore: 5, maxScore: 5 } : { ...c, weight: 0 },
                ),
              },
            },
          },
        ],
      };
      delete (badNegativeWeight as { integrity?: unknown }).integrity;

      const res = validateDataset(badNegativeWeight);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        const weightIssues = res.issues.filter((i) => i.code === "invalid_weight");
        expect(weightIssues.length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("detects ReDoS nested quantifiers and unsafe regexes (unsafe_regex)", () => {
    expect(isSafeRegexPattern("").safe).toBe(false);
    expect(isSafeRegexPattern("a".repeat(600)).safe).toBe(false);
    expect(isSafeRegexPattern("(a+)+").safe).toBe(false);
    expect(isSafeRegexPattern("(?:a+)+").safe).toBe(false);
    expect(isSafeRegexPattern("(a+){2,}").safe).toBe(false);
    expect(isSafeRegexPattern("(a)(\\1)+").safe).toBe(false);
    expect(isSafeRegexPattern("([a-z]*)*").safe).toBe(false);
    expect(isSafeRegexPattern("(a|aa)+").safe).toBe(false);
    expect(isSafeRegexPattern(".*.*").safe).toBe(false);
    expect(isSafeRegexPattern("a{1,5000}").safe).toBe(false);
    expect(isSafeRegexPattern("[unclosed").safe).toBe(false);
    expect(isSafeRegexPattern("abc", "zz").safe).toBe(false);
    expect(isSafeRegexPattern("^OK:200 \\| RATE_LIMIT:429$", "i").safe).toBe(true);

    const ds = cloneDataset();
    const regexCase = ds.cases.find(
      (c) =>
        c.kind === "aiq" &&
        c.evaluation.mode === "objective" &&
        c.evaluation.verifier.kind === "regex",
    );
    expect(regexCase).toBeDefined();

    if (
      regexCase &&
      regexCase.kind === "aiq" &&
      regexCase.evaluation.mode === "objective"
    ) {
      const unsafeDs = {
        ...ds,
        cases: [
          {
            ...regexCase,
            evaluation: {
              ...regexCase.evaluation,
              verifier: {
                kind: "regex" as const,
                pattern: "(a+)+$",
              },
            },
          },
        ],
      };
      delete (unsafeDs as { integrity?: unknown }).integrity;

      const res = validateDataset(unsafeDs);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.code === "unsafe_regex")).toBe(true);
      }
    }
  });

  it("enforces code_tests harness whitelist (unknown_harness)", () => {
    const ds = cloneDataset();
    const objCase = ds.cases.find(
      (c) => c.kind === "aiq" && c.evaluation.mode === "objective",
    );
    expect(objCase).toBeDefined();

    if (objCase && objCase.kind === "aiq" && objCase.evaluation.mode === "objective") {
      const badHarnessDs = {
        ...ds,
        cases: [
          {
            ...objCase,
            evaluation: {
              ...objCase.evaluation,
              verifier: {
                kind: "code_tests" as const,
                harnessId: "untrusted-shell-v99",
                language: "bash",
                timeoutMs: 5000,
              },
            },
          },
        ],
      };
      delete (badHarnessDs as { integrity?: unknown }).integrity;

      const res = validateDataset(badHarnessDs);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.issues.some((i) => i.code === "unknown_harness")).toBe(true);
      }

      // Custom validator allowing the harness passes
      const customValidator = createDatasetValidator({
        allowedHarnesses: ["untrusted-shell-v99"],
      });
      expect(customValidator.validate(badHarnessDs).ok).toBe(true);
    }
  });

  it("detects integrity digest mismatch (integrity_mismatch)", () => {
    const ds = cloneDataset();
    const tampered: DatasetSchema = {
      ...ds,
      description: "Tampered description",
      integrity: {
        algorithm: "sha256",
        digest: "0".repeat(64) as Sha256,
      },
    };
    const res = validateDataset(tampered);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.code === "integrity_mismatch")).toBe(true);
    }

    // Recomputing integrity fixes it
    const fixed: DatasetSchema = {
      ...tampered,
      integrity: {
        algorithm: "sha256",
        digest: computeDatasetIntegrityDigest(tampered),
      },
    };
    expect(validateDataset(fixed).ok).toBe(true);
  });
});

describe("datasets: selector", () => {
  it("filters cases by kind, dimension, tags, warmup, evaluationMode, and caseIds", () => {
    const ds = getBuiltinDefaultDataset();

    const perfNoWarmup = selectDatasetCases(ds, {
      kind: "performance",
      excludeWarmup: true,
    });
    expect(perfNoWarmup.length).toBe(1);
    expect(perfNoWarmup[0]?.id).toBe("perf-throughput-01");

    const mathAndCoding = selectDatasetCases(ds, {
      dimensions: ["mathematics", "coding"],
    });
    expect(mathAndCoding.length).toBe(6);

    const judgeOnly = selectDatasetCases(ds, {
      evaluationMode: "llm_judge",
    });
    expect(judgeOnly.length).toBe(5);

    const tagged = selectDatasetCases(ds, {
      tags: ["anti_hallucination"],
    });
    expect(tagged.length).toBe(1);
    expect(tagged[0]?.id).toBe("fact-antihallucination-03");

    const explicit = selectDatasetCases(ds, {
      caseIds: ["logic-contrapositive-01" as CaseId, "math-algebra-01" as CaseId],
    });
    expect(explicit.map((c) => c.id)).toEqual([
      "logic-contrapositive-01",
      "math-algebra-01",
    ]);
  });
});
