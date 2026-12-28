import { isSafeRegexPattern } from "../datasets/validator";
import type { ObjectiveVerifier } from "../types/benchmark";
import type { CaseId, JsonValue } from "../types/provider";
import type { ObjectiveEvaluationEvidence } from "../types/run";

export interface CodeTestExecutionInput {
  readonly harnessId: string;
  readonly language: string;
  readonly timeoutMs: number;
  readonly responseText: string;
  readonly caseId?: CaseId;
}

export interface CodeTestExecutionResult {
  readonly passed: boolean;
  readonly explanation: string;
  readonly extractedValue?: JsonValue;
}

export interface CodeTestRunnerPort {
  run(
    input: CodeTestExecutionInput,
  ): Promise<CodeTestExecutionResult> | CodeTestExecutionResult;
}

export interface ObjectiveGradeOptions {
  readonly codeTestRunner?: CodeTestRunnerPort;
  readonly caseId?: CaseId;
}

function normalizeExactText(
  value: string,
  trim: boolean,
  caseSensitive: boolean,
): string {
  const trimmed = trim ? value.trim() : value;
  return caseSensitive ? trimmed : trimmed.toLowerCase();
}

function parseNumericToken(token: string): number | null {
  const cleaned = token.trim().replace(/,/g, "");
  if (cleaned.length === 0) return null;

  // Handle simple fractions like -3/4 or 19/58
  const fractionMatch = /^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)$/.exec(
    cleaned,
  );
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const den = Number(fractionMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return num / den;
    }
    return null;
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Extracts the final numeric answer from a model's response text.
 * Prioritizes explicit final answer markers (e.g., `Final Answer:`, `Answer:`, `\boxed{...}`),
 * then falls back to the last numeric literal in the response.
 */
export function extractNumericValue(responseText: string): number | null {
  const trimmed = responseText.trim();
  if (trimmed.length === 0) return null;

  // 1. Direct numeric string
  const direct = parseNumericToken(trimmed);
  if (direct !== null) return direct;

  // 2. LaTeX \boxed{...} (use last occurrence)
  const boxedMatches = Array.from(trimmed.matchAll(/\\boxed\{([^{}]+)\}/g));
  if (boxedMatches.length > 0) {
    const lastBoxed = boxedMatches[boxedMatches.length - 1]![1]!;
    const val = extractLastNumberFromSegment(lastBoxed);
    if (val !== null) return val;
  }

  // 3. Explicit answer marker (use last occurrence)
  const markerRegex =
    /(?:final\s+answer|answer|result|答案|最终答案|结果)\s*[:：=]?\s*([^\n]+)/gi;
  const markerMatches = Array.from(trimmed.matchAll(markerRegex));
  if (markerMatches.length > 0) {
    const lastSegment = markerMatches[markerMatches.length - 1]![1]!;
    const val = extractLastNumberFromSegment(lastSegment);
    if (val !== null) return val;
  }

  // 4. Fallback: last number in full text
  return extractLastNumberFromSegment(trimmed);
}

function extractLastNumberFromSegment(segment: string): number | null {
  const tokenRegex =
    /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?(?:\s*\/\s*[+-]?\d+(?:\.\d+)?)?/g;
  const matches = Array.from(segment.matchAll(tokenRegex));
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const parsed = parseNumericToken(matches[i]![0]!);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
}

/**
 * Extracts a JSON value from raw text or fenced markdown code blocks.
 */
export function extractJsonValue(
  responseText: string,
): { readonly ok: true; readonly value: JsonValue } | { readonly ok: false } {
  const trimmed = responseText.trim();
  if (trimmed.length === 0) return { ok: false };

  // 1. Direct JSON parse
  try {
    return { ok: true, value: JSON.parse(trimmed) as JsonValue };
  } catch {
    // Continue to code-block / balanced extraction
  }

  // 2. Fenced code block (prefer ```json)
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenceRegex)) {
    const candidate = match[1]?.trim();
    if (!candidate) continue;
    try {
      return { ok: true, value: JSON.parse(candidate) as JsonValue };
    } catch {
      // Try next block
    }
  }

  // 3. Balanced top-level object or array scan
  const startChars = ["{", "["];
  for (let start = 0; start < trimmed.length; start += 1) {
    const open = trimmed[start];
    if (!open || !startChars.includes(open)) continue;
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let end = start; end < trimmed.length; end += 1) {
      const ch = trimmed[end]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          const slice = trimmed.slice(start, end + 1);
          try {
            return { ok: true, value: JSON.parse(slice) as JsonValue };
          } catch {
            break;
          }
        }
      }
    }
  }

  return { ok: false };
}

function escapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function normalizeIgnoredPointers(
  pointers?: readonly string[],
): ReadonlySet<string> {
  if (!pointers || pointers.length === 0) return new Set();
  return new Set(
    pointers.map((ptr) => (ptr.startsWith("/") ? ptr : `/${ptr}`)),
  );
}

function isPlainJsonObject(
  value: JsonValue,
): value is { readonly [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonDeepEqualWithPointers(
  actual: JsonValue,
  expected: JsonValue,
  ignored: ReadonlySet<string>,
  currentPointer: string,
): { readonly equal: boolean; readonly mismatchPath?: string } {
  if (currentPointer.length > 0 && ignored.has(currentPointer)) {
    return { equal: true };
  }

  if (actual === expected) {
    return { equal: true };
  }

  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) {
      return { equal: false, mismatchPath: currentPointer || "/" };
    }
    for (let i = 0; i < actual.length; i += 1) {
      const childPointer = `${currentPointer}/${i}`;
      const res = jsonDeepEqualWithPointers(
        actual[i]!,
        expected[i]!,
        ignored,
        childPointer,
      );
      if (!res.equal) return res;
    }
    return { equal: true };
  }

  if (isPlainJsonObject(actual) && isPlainJsonObject(expected)) {
    const allKeys = new Set([
      ...Object.keys(actual),
      ...Object.keys(expected),
    ]);
    for (const key of allKeys) {
      const childPointer = `${currentPointer}/${escapeJsonPointerSegment(key)}`;
      if (ignored.has(childPointer)) {
        continue;
      }
      const hasActual = Object.prototype.hasOwnProperty.call(actual, key);
      const hasExpected = Object.prototype.hasOwnProperty.call(expected, key);
      if (!hasActual || !hasExpected) {
        return { equal: false, mismatchPath: childPointer };
      }
      const res = jsonDeepEqualWithPointers(
        actual[key]!,
        expected[key]!,
        ignored,
        childPointer,
      );
      if (!res.equal) return res;
    }
    return { equal: true };
  }

  return { equal: false, mismatchPath: currentPointer || "/" };
}

/**
 * Extracts a multiple-choice option ID (e.g. A, B, C, D) from model output.
 */
export function extractMultipleChoiceOption(
  responseText: string,
): string | null {
  const trimmed = responseText.trim();
  if (trimmed.length === 0) return null;

  // 1. Standalone single option token like "B", "(B)", "B.", "**B**"
  const standalone = /^\*{0,2}\(?([A-Za-z0-9_-]{1,16})\)?\*{0,2}[.)]?$/.exec(
    trimmed,
  );
  if (standalone) {
    return standalone[1]!.toUpperCase();
  }

  // 2. Explicit answer declarations (last match wins)
  const explicitRegex =
    /(?:final\s+answer|correct\s+answer|answer|choice|option|答案|正确选项|选项|选择)\s*(?:is|为|:|：|=)\s*\*{0,2}\(?([A-Za-z0-9_-]{1,16})\)?\*{0,2}(?=[\s.,;:)）\]!！。]|$)/gi;
  const explicitMatches = Array.from(trimmed.matchAll(explicitRegex));
  if (explicitMatches.length > 0) {
    return explicitMatches[explicitMatches.length - 1]![1]!.toUpperCase();
  }

  // 3. Last non-empty line starting with a single option letter like "B) ..." or "B."
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const lastLine = lines[lines.length - 1];
  if (lastLine !== undefined) {
    const lineMatch = /^\*{0,2}\(?([A-Za-z])\)?\*{0,2}(?:[.):\]]|\s|$)/.exec(
      lastLine,
    );
    if (lineMatch) {
      return lineMatch[1]!.toUpperCase();
    }
  }

  return null;
}

/**
 * Evaluates a candidate model response against an ObjectiveVerifier.
 * Strictly binary scoring: passes -> maxPoints, fails -> 0.
 */
export async function verifyObjectiveResponse(
  verifier: ObjectiveVerifier,
  responseText: string,
  maxPoints: number,
  options: ObjectiveGradeOptions = {},
): Promise<ObjectiveEvaluationEvidence> {
  switch (verifier.kind) {
    case "exact_text": {
      const normalizedResponse = normalizeExactText(
        responseText,
        verifier.trim,
        verifier.caseSensitive,
      );
      const passed = verifier.expected.some(
        (candidate) =>
          normalizeExactText(
            candidate,
            verifier.trim,
            verifier.caseSensitive,
          ) === normalizedResponse,
      );
      return {
        mode: "objective",
        passed,
        pointsAwarded: passed ? maxPoints : 0,
        maxPoints,
        explanation: passed
          ? "Response matched expected exact text."
          : "Response did not match any expected exact text candidate.",
        extractedValue: normalizedResponse,
      };
    }

    case "regex": {
      const safety = isSafeRegexPattern(verifier.pattern, verifier.flags);
      if (!safety.safe) {
        return {
          mode: "objective",
          passed: false,
          pointsAwarded: 0,
          maxPoints,
          explanation: `Regex verification rejected unsafe pattern: ${safety.reason ?? "invalid regex"}.`,
          extractedValue: null,
        };
      }
      const regex = new RegExp(verifier.pattern, verifier.flags);
      const match = regex.exec(responseText) ?? regex.exec(responseText.trim());
      const passed = match !== null;
      return {
        mode: "objective",
        passed,
        pointsAwarded: passed ? maxPoints : 0,
        maxPoints,
        explanation: passed
          ? `Response matched regex /${verifier.pattern}/${verifier.flags ?? ""}.`
          : `Response did not match regex /${verifier.pattern}/${verifier.flags ?? ""}.`,
        extractedValue: match ? match[0] : null,
      };
    }

    case "numeric": {
      const extracted = extractNumericValue(responseText);
      if (extracted === null) {
        return {
          mode: "objective",
          passed: false,
          pointsAwarded: 0,
          maxPoints,
          explanation: "Could not extract a finite numeric value from response.",
          extractedValue: null,
        };
      }

      const diff = Math.abs(extracted - verifier.expected);
      const withinAbs = diff <= verifier.absoluteTolerance;
      const withinRel =
        verifier.relativeTolerance !== undefined &&
        diff <= Math.abs(verifier.expected) * verifier.relativeTolerance;
      const passed = withinAbs || withinRel;

      return {
        mode: "objective",
        passed,
        pointsAwarded: passed ? maxPoints : 0,
        maxPoints,
        explanation: passed
          ? `Extracted value ${extracted} is within tolerance of expected ${verifier.expected}.`
          : `Extracted value ${extracted} differs from expected ${verifier.expected} by ${diff}.`,
        extractedValue: extracted,
      };
    }

    case "json_deep_equal": {
      const extracted = extractJsonValue(responseText);
      if (!extracted.ok) {
        return {
          mode: "objective",
          passed: false,
          pointsAwarded: 0,
          maxPoints,
          explanation: "Could not extract valid JSON from response.",
          extractedValue: null,
        };
      }

      const ignored = normalizeIgnoredPointers(verifier.ignoredJsonPointers);
      const cmp = jsonDeepEqualWithPointers(
        extracted.value,
        verifier.expected,
        ignored,
        "",
      );
      return {
        mode: "objective",
        passed: cmp.equal,
        pointsAwarded: cmp.equal ? maxPoints : 0,
        maxPoints,
        explanation: cmp.equal
          ? "Extracted JSON deeply matched expected structure."
          : `JSON mismatch at pointer "${cmp.mismatchPath ?? "/"}".`,
        extractedValue: extracted.value,
      };
    }

    case "multiple_choice": {
      const extracted = extractMultipleChoiceOption(responseText);
      if (extracted === null) {
        return {
          mode: "objective",
          passed: false,
          pointsAwarded: 0,
          maxPoints,
          explanation: "Could not extract a multiple-choice option identifier.",
          extractedValue: null,
        };
      }

      const accepted = new Set(
        verifier.acceptedOptionIds.map((id) => id.trim().toUpperCase()),
      );
      const passed = accepted.has(extracted);

      return {
        mode: "objective",
        passed,
        pointsAwarded: passed ? maxPoints : 0,
        maxPoints,
        explanation: passed
          ? `Extracted option "${extracted}" matched accepted choice.`
          : `Extracted option "${extracted}" is not in accepted choices [${verifier.acceptedOptionIds.join(", ")}].`,
        extractedValue: extracted,
      };
    }

    case "code_tests": {
      if (!options.codeTestRunner) {
        return {
          mode: "objective",
          passed: false,
          pointsAwarded: 0,
          maxPoints,
          explanation: `Code test sandbox runner not configured; harness "${verifier.harnessId}" (${verifier.language}) was not executed.`,
          extractedValue: null,
        };
      }

      try {
        const result = await options.codeTestRunner.run({
          harnessId: verifier.harnessId,
          language: verifier.language,
          timeoutMs: verifier.timeoutMs,
          responseText,
          ...(options.caseId !== undefined ? { caseId: options.caseId } : {}),
        });
        return {
          mode: "objective",
          passed: result.passed,
          pointsAwarded: result.passed ? maxPoints : 0,
          maxPoints,
          explanation: result.explanation,
          ...(result.extractedValue !== undefined
            ? { extractedValue: result.extractedValue }
            : {}),
        };
      } catch (error: unknown) {
        const msg =
          error instanceof Error ? error.message : "Unknown sandbox error";
        return {
          mode: "objective",
          passed: false,
          pointsAwarded: 0,
          maxPoints,
          explanation: `Code test runner failed for harness "${verifier.harnessId}": ${msg}`,
          extractedValue: null,
        };
      }
    }
  }
}
