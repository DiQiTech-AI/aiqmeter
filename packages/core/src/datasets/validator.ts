import { z } from "zod/v3";
import { sha256Hex } from "../providers/sha256";
import type {
  AIQDimension,
  BenchmarkCase,
  DatasetSchema,
  DatasetValidationIssue,
  DatasetValidationResult,
  DatasetValidator,
} from "../types/benchmark";
import type { JsonValue, Sha256 } from "../types/provider";

export const DEFAULT_ALLOWED_CODE_HARNESSES: readonly string[] = [
  "js-node-v1",
  "ts-vitest-v1",
  "py-pytest-v1",
];

export interface DatasetValidatorOptions {
  readonly allowedHarnesses?: readonly string[];
}

export interface RegexSafetyResult {
  readonly safe: boolean;
  readonly reason?: string;
}

const VALID_REGEX_FLAGS = new Set(["d", "g", "i", "m", "s", "u", "v", "y"]);
const MAX_REGEX_LENGTH = 512;
const MAX_REGEX_QUANTIFIER_BOUND = 1000;

/**
 * Deterministic canonical JSON serialization with sorted object keys.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  const entries = keys.map(
    (key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`,
  );
  return `{${entries.join(",")}}`;
}

/**
 * Computes the SHA-256 integrity digest of a dataset, excluding the `integrity` field itself.
 */
export function computeDatasetIntegrityDigest(
  dataset: Omit<DatasetSchema, "integrity"> | DatasetSchema,
): Sha256 {
  const { integrity: _omitted, ...withoutIntegrity } = dataset as DatasetSchema;
  return sha256Hex(canonicalizeJson(withoutIntegrity));
}

function isQuantifierChar(ch: string | undefined): boolean {
  return ch === "*" || ch === "+" || ch === "?";
}

function readBraceQuantifier(
  pattern: string,
  startIdx: number,
): { readonly endIdx: number; readonly maxCount: number | null } | null {
  if (pattern[startIdx] !== "{") return null;
  const closeIdx = pattern.indexOf("}", startIdx + 1);
  if (closeIdx === -1) return null;
  const inner = pattern.slice(startIdx + 1, closeIdx);
  const match = /^(\d+)(?:,(\d*))?$/.exec(inner);
  if (!match) return null;
  const minVal = Number(match[1]);
  const maxStr = match[2];
  if (maxStr === undefined) {
    return { endIdx: closeIdx, maxCount: minVal };
  }
  if (maxStr === "") {
    return { endIdx: closeIdx, maxCount: Number.POSITIVE_INFINITY };
  }
  return { endIdx: closeIdx, maxCount: Number(maxStr) };
}

/**
 * Heuristic ReDoS and syntax safety checker for user-supplied regex patterns.
 * Rejects nested quantifiers (e.g. `(a+)+`, `(a*)*`, `([a-z]+){2,}`),
 * overlapping quantified alternations (e.g. `(a|aa)+`), excessive repetition bounds,
 * backreferences under repetition, and invalid regex syntax/flags.
 */
export function isSafeRegexPattern(
  pattern: string,
  flags?: string,
): RegexSafetyResult {
  if (pattern.length === 0) {
    return { safe: false, reason: "Regex pattern must not be empty." };
  }
  if (pattern.length > MAX_REGEX_LENGTH) {
    return {
      safe: false,
      reason: `Regex pattern exceeds maximum length of ${MAX_REGEX_LENGTH} characters.`,
    };
  }

  if (flags !== undefined) {
    const seen = new Set<string>();
    for (const ch of flags) {
      if (!VALID_REGEX_FLAGS.has(ch) || seen.has(ch)) {
        return {
          safe: false,
          reason: `Invalid or duplicate regex flag "${ch}".`,
        };
      }
      seen.add(ch);
    }
  }

  // Validate syntax via RegExp constructor
  try {
    new RegExp(pattern, flags);
  } catch {
    return { safe: false, reason: "Regex pattern failed syntax compilation." };
  }

  interface GroupFrame {
    hasQuantifierInside: boolean;
    hasAlternation: boolean;
    hasBackreference: boolean;
    alternatives: string[];
    currentAlt: string;
  }

  const stack: GroupFrame[] = [];
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;

    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next !== undefined && next >= "1" && next <= "9") {
        for (const frame of stack) {
          frame.hasBackreference = true;
        }
      }
      const top = stack[stack.length - 1];
      if (top && !inCharClass) {
        top.currentAlt += ch + (next ?? "");
      }
      i += 1;
      continue;
    }

    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
      }
      continue;
    }

    if (ch === "[") {
      inCharClass = true;
      continue;
    }

    if (ch === "(") {
      stack.push({
        hasQuantifierInside: false,
        hasAlternation: false,
        hasBackreference: false,
        alternatives: [],
        currentAlt: "",
      });
      // Skip non-capturing / lookaround prefix like (?: (?= (?! (?<= (?<!
      if (pattern[i + 1] === "?") {
        if (pattern[i + 2] === ":" || pattern[i + 2] === "=" || pattern[i + 2] === "!") {
          i += 2;
        } else if (
          pattern[i + 2] === "<" &&
          (pattern[i + 3] === "=" || pattern[i + 3] === "!")
        ) {
          i += 3;
        }
      }
      continue;
    }

    if (ch === "|") {
      const top = stack[stack.length - 1];
      if (top) {
        top.hasAlternation = true;
        top.alternatives.push(top.currentAlt);
        top.currentAlt = "";
      }
      continue;
    }

    if (ch === ")") {
      const closed = stack.pop();
      if (!closed) continue;
      closed.alternatives.push(closed.currentAlt);

      // Check if this group is followed by a quantifier (+, *, {m,n})
      const next = pattern[i + 1];
      let groupQuantifiedUnboundedOrRepeat = false;
      if (next === "+" || next === "*") {
        groupQuantifiedUnboundedOrRepeat = true;
      } else if (next === "{") {
        const brace = readBraceQuantifier(pattern, i + 1);
        if (brace) {
          if (brace.maxCount !== null && brace.maxCount > 1) {
            groupQuantifiedUnboundedOrRepeat = true;
          }
          if (
            brace.maxCount !== null &&
            Number.isFinite(brace.maxCount) &&
            brace.maxCount > MAX_REGEX_QUANTIFIER_BOUND
          ) {
            return {
              safe: false,
              reason: `Regex quantifier bound exceeds maximum of ${MAX_REGEX_QUANTIFIER_BOUND}.`,
            };
          }
        }
      }

      if (groupQuantifiedUnboundedOrRepeat) {
        if (closed.hasQuantifierInside) {
          return {
            safe: false,
            reason:
              "Nested quantifiers inside a repeated group are disallowed (ReDoS risk).",
          };
        }
        if (closed.hasBackreference) {
          return {
            safe: false,
            reason:
              "Backreference inside a repeated group is disallowed (ReDoS risk).",
          };
        }
        if (closed.hasAlternation) {
          // Check simple overlapping alternation such as (a|a)+ or (a|aa)+
          const nonEmptyAlts = closed.alternatives.filter((a) => a.length > 0);
          for (let a = 0; a < nonEmptyAlts.length; a += 1) {
            for (let b = a + 1; b < nonEmptyAlts.length; b += 1) {
              const left = nonEmptyAlts[a]!;
              const right = nonEmptyAlts[b]!;
              if (
                left === right ||
                left.startsWith(right) ||
                right.startsWith(left)
              ) {
                return {
                  safe: false,
                  reason:
                    "Overlapping alternation inside a repeated group is disallowed (ReDoS risk).",
                };
              }
            }
          }
        }
      }

      // Propagate quantifier status to parent group
      const parent = stack[stack.length - 1];
      if (parent && (closed.hasQuantifierInside || groupQuantifiedUnboundedOrRepeat)) {
        parent.hasQuantifierInside = true;
      }
      continue;
    }

    if (ch === "+" || ch === "*") {
      // Check for adjacent quantifier like a++ or a** (invalid or possessive)
      if (isQuantifierChar(pattern[i - 1]) && pattern[i - 1] !== "?") {
        return {
          safe: false,
          reason: "Adjacent quantifiers are disallowed (ReDoS risk).",
        };
      }
      const top = stack[stack.length - 1];
      if (top) {
        top.hasQuantifierInside = true;
      }
      continue;
    }

    if (ch === "{") {
      const brace = readBraceQuantifier(pattern, i);
      if (brace) {
        if (
          brace.maxCount !== null &&
          Number.isFinite(brace.maxCount) &&
          brace.maxCount > MAX_REGEX_QUANTIFIER_BOUND
        ) {
          return {
            safe: false,
            reason: `Regex quantifier bound exceeds maximum of ${MAX_REGEX_QUANTIFIER_BOUND}.`,
          };
        }
        if (brace.maxCount !== null && brace.maxCount > 1) {
          const top = stack[stack.length - 1];
          if (top) {
            top.hasQuantifierInside = true;
          }
        }
        i = brace.endIdx;
        continue;
      }
    }

    const top = stack[stack.length - 1];
    if (top) {
      top.currentAlt += ch;
    }
  }

  // Catch top-level adjacent wildcard loops like .*.* or .+.+
  if (/(?:\.\*|\.\+){2,}/.test(pattern)) {
    return {
      safe: false,
      reason: "Consecutive wildcard quantifiers are disallowed (ReDoS risk).",
    };
  }

  return { safe: true };
}

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const aiqDimensionSchema: z.ZodType<AIQDimension> = z.enum([
  "logic_reasoning",
  "mathematics",
  "coding",
  "instruction_following",
  "factuality",
]);

const promptMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().min(1),
});

const generationParametersSchema = z.object({
  temperature: z.number().finite().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  topP: z.number().finite().min(0).max(1).optional(),
  seed: z.number().int().optional(),
  stop: z.array(z.string()).optional(),
  responseFormat: z.enum(["text", "json_object"]).optional(),
});

const objectiveVerifierSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("exact_text"),
    expected: z.array(z.string().min(1)).min(1),
    trim: z.boolean(),
    caseSensitive: z.boolean(),
  }),
  z.object({
    kind: z.literal("regex"),
    pattern: z.string().min(1),
    flags: z.string().optional(),
  }),
  z.object({
    kind: z.literal("numeric"),
    expected: z.number().finite(),
    absoluteTolerance: z.number().finite().min(0),
    relativeTolerance: z.number().finite().min(0).optional(),
  }),
  z.object({
    kind: z.literal("json_deep_equal"),
    expected: jsonValueSchema,
    ignoredJsonPointers: z.array(z.string()).optional(),
  }),
  z.object({
    kind: z.literal("multiple_choice"),
    acceptedOptionIds: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    kind: z.literal("code_tests"),
    harnessId: z.string().min(1),
    language: z.string().min(1),
    timeoutMs: z.number().int().positive(),
  }),
]);

const judgeCriterionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  weight: z.number().finite(),
  minScore: z.number().finite(),
  maxScore: z.number().finite(),
  anchors: z.record(z.string(), z.string()),
});

const judgeRubricSchema = z.object({
  version: z.string().min(1),
  instructions: z.string().min(1),
  criteria: z.array(judgeCriterionSchema).min(1),
  requireEvidence: z.boolean(),
  maxPoints: z.number().finite(),
});

const benchmarkCaseBaseShape = {
  id: z.string().min(1),
  version: z.number().int().positive(),
  title: z.string().min(1),
  prompt: z.array(promptMessageSchema).min(1),
  generation: generationParametersSchema,
  tags: z.array(z.string()),
  timeoutMs: z.number().int().positive(),
};

const performanceCaseSchema = z.object({
  ...benchmarkCaseBaseShape,
  kind: z.literal("performance"),
  targetOutputTokens: z.number().int().positive(),
  warmup: z.boolean(),
});

const objectiveAiqCaseSchema = z.object({
  ...benchmarkCaseBaseShape,
  kind: z.literal("aiq"),
  dimension: aiqDimensionSchema,
  evaluation: z.object({
    mode: z.literal("objective"),
    verifier: objectiveVerifierSchema,
    maxPoints: z.number().finite(),
  }),
});

const judgedAiqCaseSchema = z.object({
  ...benchmarkCaseBaseShape,
  kind: z.literal("aiq"),
  dimension: aiqDimensionSchema,
  evaluation: z.object({
    mode: z.literal("llm_judge"),
    rubric: judgeRubricSchema,
    judgeProviderId: z.string().min(1),
  }),
});

const benchmarkCaseSchema = z.union([
  performanceCaseSchema,
  objectiveAiqCaseSchema,
  judgedAiqCaseSchema,
]);

const datasetZodSchema = z.object({
  schema: z.literal("aiqmeter.dataset"),
  schemaVersion: z.literal("1.0"),
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  locale: z.string().min(1),
  license: z.string().optional(),
  description: z.string().optional(),
  cases: z.array(benchmarkCaseSchema).min(1),
  integrity: z
    .object({
      algorithm: z.literal("sha256"),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
});

function formatZodPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "$";
  let result = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      result += `[${segment}]`;
    } else {
      const key = String(segment);
      result += result.length === 0 ? key : `.${key}`;
    }
  }
  return result;
}

export function createDatasetValidator(
  options: DatasetValidatorOptions = {},
): DatasetValidator {
  const allowedHarnesses = new Set(
    options.allowedHarnesses ?? DEFAULT_ALLOWED_CODE_HARNESSES,
  );

  return {
    validate(input: unknown): DatasetValidationResult {
      const parsed = datasetZodSchema.safeParse(input);
      if (!parsed.success) {
        const issues: DatasetValidationIssue[] = parsed.error.issues.map(
          (issue) => ({
            path: formatZodPath(issue.path),
            code: "schema_invalid",
            message: issue.message,
          }),
        );
        return { ok: false, issues };
      }

      const dataset = parsed.data as unknown as DatasetSchema;
      const issues: DatasetValidationIssue[] = [];
      const seenCaseIds = new Set<string>();

      for (let i = 0; i < dataset.cases.length; i += 1) {
        const item = dataset.cases[i] as BenchmarkCase;
        const casePath = `cases[${i}]`;

        if (seenCaseIds.has(item.id)) {
          issues.push({
            path: `${casePath}.id`,
            code: "duplicate_case_id",
            message: `Duplicate case id "${item.id}".`,
          });
        } else {
          seenCaseIds.add(item.id);
        }

        if (item.kind !== "aiq") {
          continue;
        }

        if (item.evaluation.mode === "objective") {
          if (item.evaluation.maxPoints <= 0) {
            issues.push({
              path: `${casePath}.evaluation.maxPoints`,
              code: "invalid_weight",
              message: "Objective case maxPoints must be greater than 0.",
            });
          }

          const verifier = item.evaluation.verifier;
          if (verifier.kind === "regex") {
            const safety = isSafeRegexPattern(verifier.pattern, verifier.flags);
            if (!safety.safe) {
              issues.push({
                path: `${casePath}.evaluation.verifier.pattern`,
                code: "unsafe_regex",
                message: safety.reason ?? "Unsafe regex pattern.",
              });
            }
          } else if (verifier.kind === "code_tests") {
            if (!allowedHarnesses.has(verifier.harnessId)) {
              issues.push({
                path: `${casePath}.evaluation.verifier.harnessId`,
                code: "unknown_harness",
                message: `Unknown code test harness "${verifier.harnessId}".`,
              });
            }
          }
        } else {
          const rubric = item.evaluation.rubric;
          if (rubric.maxPoints <= 0) {
            issues.push({
              path: `${casePath}.evaluation.rubric.maxPoints`,
              code: "invalid_weight",
              message: "Judge rubric maxPoints must be greater than 0.",
            });
          }

          let weightSum = 0;
          const seenCriterionIds = new Set<string>();

          for (let j = 0; j < rubric.criteria.length; j += 1) {
            const criterion = rubric.criteria[j]!;
            const critPath = `${casePath}.evaluation.rubric.criteria[${j}]`;

            if (seenCriterionIds.has(criterion.id)) {
              issues.push({
                path: `${critPath}.id`,
                code: "duplicate_case_id",
                message: `Duplicate judge criterion id "${criterion.id}" in case "${item.id}".`,
              });
            } else {
              seenCriterionIds.add(criterion.id);
            }

            if (criterion.weight < 0) {
              issues.push({
                path: `${critPath}.weight`,
                code: "invalid_weight",
                message: `Judge criterion "${criterion.id}" weight must be >= 0.`,
              });
            } else {
              weightSum += criterion.weight;
            }

            if (criterion.maxScore <= criterion.minScore) {
              issues.push({
                path: `${critPath}.maxScore`,
                code: "invalid_weight",
                message: `Judge criterion "${criterion.id}" maxScore (${criterion.maxScore}) must be greater than minScore (${criterion.minScore}).`,
              });
            }
          }

          if (weightSum <= 0) {
            issues.push({
              path: `${casePath}.evaluation.rubric.criteria`,
              code: "invalid_weight",
              message: `Sum of judge criterion weights in case "${item.id}" must be greater than 0.`,
            });
          }
        }
      }

      if (dataset.integrity !== undefined) {
        const computed = computeDatasetIntegrityDigest(dataset);
        if (computed !== dataset.integrity.digest) {
          issues.push({
            path: "integrity.digest",
            code: "integrity_mismatch",
            message: `Dataset integrity digest mismatch: expected ${dataset.integrity.digest}, computed ${computed}.`,
          });
        }
      }

      if (issues.length > 0) {
        return { ok: false, issues };
      }

      return { ok: true, dataset };
    },
  };
}

export function validateDataset(
  input: unknown,
  options?: DatasetValidatorOptions,
): DatasetValidationResult {
  return createDatasetValidator(options).validate(input);
}
