import type { CaseId, DatasetId, JsonValue, ProviderId, Sha256 } from "./provider";

export type AIQDimension =
  | "logic_reasoning"
  | "mathematics"
  | "coding"
  | "instruction_following"
  | "factuality";

export interface PromptMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface GenerationParameters {
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly topP?: number;
  readonly seed?: number;
  readonly stop?: readonly string[];
  readonly responseFormat?: "text" | "json_object";
}

export type ObjectiveVerifier =
  | {
      readonly kind: "exact_text";
      readonly expected: readonly string[];
      readonly trim: boolean;
      readonly caseSensitive: boolean;
    }
  | {
      readonly kind: "regex";
      readonly pattern: string;
      readonly flags?: string;
    }
  | {
      readonly kind: "numeric";
      readonly expected: number;
      readonly absoluteTolerance: number;
      readonly relativeTolerance?: number;
    }
  | {
      readonly kind: "json_deep_equal";
      readonly expected: JsonValue;
      readonly ignoredJsonPointers?: readonly string[];
    }
  | {
      readonly kind: "multiple_choice";
      readonly acceptedOptionIds: readonly string[];
    }
  | {
      readonly kind: "code_tests";
      readonly harnessId: string;
      readonly language: string;
      readonly timeoutMs: number;
    };

export interface JudgeCriterion {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly weight: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly anchors: Readonly<Record<string, string>>;
}

export interface JudgeRubric {
  readonly version: string;
  readonly instructions: string;
  readonly criteria: readonly JudgeCriterion[];
  readonly requireEvidence: boolean;
  readonly maxPoints: number;
}

export interface BenchmarkCaseBase {
  readonly id: CaseId;
  readonly version: number;
  readonly title: string;
  readonly prompt: readonly PromptMessage[];
  readonly generation: GenerationParameters;
  readonly tags: readonly string[];
  readonly timeoutMs: number;
}

export interface PerformanceBenchmarkCase extends BenchmarkCaseBase {
  readonly kind: "performance";
  readonly targetOutputTokens: number;
  readonly warmup: boolean;
}

export interface ObjectiveAIQCase extends BenchmarkCaseBase {
  readonly kind: "aiq";
  readonly dimension: AIQDimension;
  readonly evaluation: {
    readonly mode: "objective";
    readonly verifier: ObjectiveVerifier;
    readonly maxPoints: number;
  };
}

export interface JudgedAIQCase extends BenchmarkCaseBase {
  readonly kind: "aiq";
  readonly dimension: AIQDimension;
  readonly evaluation: {
    readonly mode: "llm_judge";
    readonly rubric: JudgeRubric;
    readonly judgeProviderId: ProviderId;
  };
}

export type AIQBenchmarkCase = ObjectiveAIQCase | JudgedAIQCase;
export type BenchmarkCase = PerformanceBenchmarkCase | AIQBenchmarkCase;

export interface DatasetSchema {
  readonly schema: "aiqmeter.dataset";
  readonly schemaVersion: "1.0";
  readonly id: DatasetId;
  readonly name: string;
  readonly version: string;
  readonly locale: string;
  readonly license?: string;
  readonly description?: string;
  readonly cases: readonly BenchmarkCase[];
  readonly integrity?: {
    readonly algorithm: "sha256";
    readonly digest: Sha256;
  };
}

export interface DatasetValidationIssue {
  readonly path: string;
  readonly code:
    | "schema_invalid"
    | "duplicate_case_id"
    | "invalid_weight"
    | "unsafe_regex"
    | "unknown_harness"
    | "integrity_mismatch";
  readonly message: string;
}

export type DatasetValidationResult =
  | { readonly ok: true; readonly dataset: DatasetSchema }
  | { readonly ok: false; readonly issues: readonly DatasetValidationIssue[] };

export interface DatasetValidator {
  validate(input: unknown): DatasetValidationResult;
}
