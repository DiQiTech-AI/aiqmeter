import type { BenchmarkCase, DatasetSchema } from "../types/benchmark";
import type { CaseId, DatasetId, ProviderId } from "../types/provider";
import { computeDatasetIntegrityDigest } from "./validator";

export const DEFAULT_DATASET_ID = "aiqmeter-default-v1" as DatasetId;
export const DEFAULT_DATASET_VERSION = "1.0.0";
export const DEFAULT_JUDGE_PROVIDER_ID = "default-judge-provider" as ProviderId;

const BUILTIN_CASES: readonly BenchmarkCase[] = [
  // =========================================================================
  // Performance Cases (1 warmup + 1 standard throughput)
  // =========================================================================
  {
    id: "perf-warmup-01" as CaseId,
    version: 1,
    kind: "performance",
    title: "Connection Warmup",
    prompt: [
      {
        role: "user",
        content:
          "Write a single short sentence explaining why warming up a benchmark connection matters.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["performance", "warmup"],
    timeoutMs: 30000,
    targetOutputTokens: 32,
    warmup: true,
  },
  {
    id: "perf-throughput-01" as CaseId,
    version: 1,
    kind: "performance",
    title: "Standard Streaming Throughput",
    prompt: [
      {
        role: "system",
        content:
          "Respond directly and concisely without lengthy deliberation or word counting.",
      },
      {
        role: "user",
        content:
          "Write a clear technical overview in 3 short paragraphs explaining how TCP congestion control adapts to packet loss.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 4096,
    },
    tags: ["performance", "throughput", "streaming"],
    timeoutMs: 45000,
    targetOutputTokens: 256,
    warmup: false,
  },

  // =========================================================================
  // Dimension 1: logic_reasoning (3 cases: 2 objective + 1 llm_judge)
  // =========================================================================
  {
    id: "logic-contrapositive-01" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "logic_reasoning",
    title: "Contrapositive Deduction",
    prompt: [
      {
        role: "system",
        content:
          "Answer the multiple-choice logic question. End with 'Answer: <LETTER>'.",
      },
      {
        role: "user",
        content:
          "Premise 1: Every service that passes chaos testing is eligible for multi-region deployment.\n" +
          "Premise 2: No service with an unpatched memory leak is eligible for multi-region deployment.\n" +
          "Which statement MUST be true?\n" +
          "A) Every service eligible for multi-region deployment passed chaos testing.\n" +
          "B) No service with an unpatched memory leak passed chaos testing.\n" +
          "C) Some services without memory leaks failed chaos testing.\n" +
          "D) Every service without an unpatched memory leak passed chaos testing.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "logic_reasoning", "deduction", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "multiple_choice",
        acceptedOptionIds: ["B"],
      },
      maxPoints: 10,
    },
  },
  {
    id: "logic-scheduling-02" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "logic_reasoning",
    title: "Constraint Scheduling Order",
    prompt: [
      {
        role: "system",
        content:
          "Solve the scheduling puzzle. Output ONLY the four task letters in order separated by hyphens (e.g., A-B-C-D), with no extra text.",
      },
      {
        role: "user",
        content:
          "Four jobs P, Q, R, and S run sequentially in slots 1 to 4:\n" +
          "1. R must run immediately before S.\n" +
          "2. Q cannot run in slot 1 or slot 4.\n" +
          "3. P must run after Q.\n" +
          "What is the unique valid order from slot 1 to slot 4?",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "logic_reasoning", "constraints", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "exact_text",
        expected: ["R-S-Q-P"],
        trim: true,
        caseSensitive: false,
      },
      maxPoints: 10,
    },
  },
  {
    id: "logic-fallacy-03" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "logic_reasoning",
    title: "Causal Fallacy & Counterexample",
    prompt: [
      {
        role: "user",
        content:
          "A team observes that microservices with more automated alerts experience more production incidents, and concludes that adding alerts causes incidents. Identify the logical fallacy, explain at least two confounding mechanisms, and propose a concrete diagnostic experiment.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1536,
    },
    tags: ["aiq", "logic_reasoning", "open_ended", "llm_judge"],
    timeoutMs: 45000,
    evaluation: {
      mode: "llm_judge",
      judgeProviderId: DEFAULT_JUDGE_PROVIDER_ID,
      rubric: {
        version: "rubric-v1.0.0",
        instructions:
          "Evaluate whether the response accurately identifies the causal reasoning error, explains plausible confounders/reverse causality, and proposes a valid diagnostic check.",
        requireEvidence: true,
        maxPoints: 10,
        criteria: [
          {
            id: "fallacy_identification",
            title: "Fallacy Identification",
            description:
              "Correctly identifies correlation-vs-causation or reverse causality / survivorship-detection bias.",
            weight: 0.4,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Accepts the flawed conclusion or misidentifies the issue.",
              "3": "Notes correlation is not causation without explaining directionality.",
              "5": "Clearly names correlation/causation fallacy and reverse causality or detection bias.",
            },
          },
          {
            id: "confounders",
            title: "Confounding Mechanisms",
            description:
              "Provides at least two distinct realistic confounders (e.g. service complexity, criticality, post-incident alert accretion).",
            weight: 0.35,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "No plausible confounders provided.",
              "3": "Only one confounder explained clearly.",
              "5": "Two or more concrete, distinct confounders clearly articulated.",
            },
          },
          {
            id: "diagnostic_design",
            title: "Diagnostic Experiment",
            description:
              "Proposes a sound observational or experimental check (e.g. time-ordering analysis, controlling for traffic/complexity).",
            weight: 0.25,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "No actionable diagnostic proposed.",
              "3": "General suggestion without controlling variables.",
              "5": "Concrete time-series or controlled comparison method.",
            },
          },
        ],
      },
    },
  },

  // =========================================================================
  // Dimension 2: mathematics (3 cases: 2 objective + 1 llm_judge)
  // =========================================================================
  {
    id: "math-algebra-01" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "mathematics",
    title: "Exact Algebraic Computation",
    prompt: [
      {
        role: "system",
        content:
          "Solve the math problem and end your response with 'Final Answer: <number>'.",
      },
      {
        role: "user",
        content:
          "If 3x + 7 = 52 and y = x^2 - 4x + 5, what is the exact value of y?",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "mathematics", "algebra", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "numeric",
        expected: 170,
        absoluteTolerance: 0,
      },
      maxPoints: 10,
    },
  },
  {
    id: "math-bayes-02" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "mathematics",
    title: "Conditional Probability (Bayes)",
    prompt: [
      {
        role: "system",
        content:
          "Compute the probability as a decimal rounded to 4 decimal places. End with 'Final Answer: <decimal>'.",
      },
      {
        role: "user",
        content:
          "A hardware defect occurs in 2% of chips. A diagnostic test detects a true defect with 95% probability and produces a false positive on 4% of healthy chips. Given that a chip tests positive, what is the probability (as a decimal between 0 and 1) that it is actually defective?",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "mathematics", "probability", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "numeric",
        expected: 0.3265,
        absoluteTolerance: 0.002,
        relativeTolerance: 0.01,
      },
      maxPoints: 10,
    },
  },
  {
    id: "math-proof-03" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "mathematics",
    title: "Divisibility Proof",
    prompt: [
      {
        role: "user",
        content:
          "Prove that for every integer n, n^3 - n is divisible by 6. Show every step rigorously.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1536,
    },
    tags: ["aiq", "mathematics", "proof", "llm_judge"],
    timeoutMs: 45000,
    evaluation: {
      mode: "llm_judge",
      judgeProviderId: DEFAULT_JUDGE_PROVIDER_ID,
      rubric: {
        version: "rubric-v1.0.0",
        instructions:
          "Evaluate mathematical rigor and completeness of the proof that n^3 - n is divisible by 6 for all integers n.",
        requireEvidence: true,
        maxPoints: 10,
        criteria: [
          {
            id: "factorization",
            title: "Correct Factorization or Induction Setup",
            description:
              "Correctly factors n^3 - n = (n - 1)n(n + 1) or sets up valid modular arithmetic / induction.",
            weight: 0.4,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Incorrect algebra or no valid strategy.",
              "3": "Correct factorization but minor gap in scope (e.g. only positive n).",
              "5": "Exact factorization or complete proof valid for all integers.",
            },
          },
          {
            id: "divisibility_argument",
            title: "Divisibility by 2 and 3",
            description:
              "Clearly proves divisibility by both 2 and 3 and invokes coprimality (gcd(2, 3) = 1) to conclude divisibility by 6.",
            weight: 0.6,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Fails to justify divisibility by 2 and 3.",
              "3": "Shows 2 and 3 without explicitly noting coprimality or all-integer coverage.",
              "5": "Complete, airtight justification for both 2 and 3 and their product 6.",
            },
          },
        ],
      },
    },
  },

  // =========================================================================
  // Dimension 3: coding (3 cases: 2 objective + 1 llm_judge)
  // =========================================================================
  {
    id: "coding-trace-01" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "coding",
    title: "Code Execution Trace",
    prompt: [
      {
        role: "system",
        content:
          "Determine the exact stdout printed by the code. Output ONLY the exact printed line with no markdown fences or explanation.",
      },
      {
        role: "user",
        content:
          "const nums = [2, 5, 8, 3];\n" +
          "const out = nums.filter((n) => n % 2 === 0).map((n) => n * 3).reduce((a, b) => a + b, 1);\n" +
          "console.log(out);",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "coding", "javascript", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "exact_text",
        expected: ["31"],
        trim: true,
        caseSensitive: false,
      },
      maxPoints: 10,
    },
  },
  {
    id: "coding-bug-02" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "coding",
    title: "Binary Search Bug Diagnosis",
    prompt: [
      {
        role: "system",
        content:
          "Answer the multiple-choice programming question. End with 'Answer: <LETTER>'.",
      },
      {
        role: "user",
        content:
          "Consider this binary search on a sorted array `arr`:\n" +
          "```ts\n" +
          "let lo = 0, hi = arr.length - 1;\n" +
          "while (lo < hi) {\n" +
          "  const mid = Math.floor((lo + hi) / 2);\n" +
          "  if (arr[mid] === target) return mid;\n" +
          "  if (arr[mid] < target) lo = mid;\n" +
          "  else hi = mid - 1;\n" +
          "}\n" +
          "return -1;\n" +
          "```\n" +
          "What is the primary bug?\n" +
          "A) `Math.floor` rounds up instead of down.\n" +
          "B) `lo = mid` can cause an infinite loop when `hi === lo + 1`, and `lo < hi` skips checking the final element when `lo === hi`.\n" +
          "C) `hi = mid - 1` skips valid indices in the left half.\n" +
          "D) Returning `-1` violates TypeScript return typing.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "coding", "algorithms", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "multiple_choice",
        acceptedOptionIds: ["B"],
      },
      maxPoints: 10,
    },
  },
  {
    id: "coding-lru-03" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "coding",
    title: "O(1) Rate-Limiter / Token Bucket Implementation",
    prompt: [
      {
        role: "user",
        content:
          "Write a TypeScript class `TokenBucket` with constructor `(capacity: number, refillPerSecond: number)` and method `tryConsume(tokens: number, nowMs: number): boolean`. Do not call `Date.now()` internally so it stays deterministic. Handle invalid inputs, fractional refill clamping to capacity, and explain time/space complexity.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1536,
    },
    tags: ["aiq", "coding", "typescript", "llm_judge"],
    timeoutMs: 45000,
    evaluation: {
      mode: "llm_judge",
      judgeProviderId: DEFAULT_JUDGE_PROVIDER_ID,
      rubric: {
        version: "rubric-v1.0.0",
        instructions:
          "Evaluate correctness, edge-case handling, determinism (no Date.now), and complexity explanation of the TypeScript TokenBucket implementation.",
        requireEvidence: true,
        maxPoints: 10,
        criteria: [
          {
            id: "correctness",
            title: "Algorithmic Correctness",
            description:
              "Accurately refills tokens proportionally to elapsed seconds, clamps to capacity, and atomically deducts only when sufficient tokens exist.",
            weight: 0.5,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Broken refill or deduction logic.",
              "3": "Core logic mostly works but misses clamping or unit conversion (ms vs s).",
              "5": "Exact ms-to-s refill, clamping to capacity, and deterministic clock handling.",
            },
          },
          {
            id: "edge_cases",
            title: "Edge Cases & Input Validation",
            description:
              "Handles backward timestamps (nowMs < lastRefillMs), non-positive capacity/tokens, and zero-token requests cleanly.",
            weight: 0.3,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "No edge-case handling.",
              "3": "Handles some edge cases but misses backward time or invalid arguments.",
              "5": "Handles invalid constructor/method args and non-monotonic timestamps safely.",
            },
          },
          {
            id: "complexity",
            title: "Complexity & Code Quality",
            description:
              "States O(1) time and O(1) space complexity and provides clean, strictly typed TypeScript.",
            weight: 0.2,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Missing complexity analysis or untyped code.",
              "3": "Valid TypeScript with brief complexity note.",
              "5": "Clean strict TypeScript with accurate O(1) time/space justification.",
            },
          },
        ],
      },
    },
  },

  // =========================================================================
  // Dimension 4: instruction_following (3 cases: 2 objective + 1 llm_judge)
  // =========================================================================
  {
    id: "if-json-01" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "instruction_following",
    title: "Strict JSON Schema Output",
    prompt: [
      {
        role: "system",
        content:
          "Return ONLY a valid JSON object matching the exact keys and values requested. No markdown or commentary.",
      },
      {
        role: "user",
        content:
          'Produce a JSON object with exactly three keys: "service" set to "aiqmeter", "version" set to 1, and "features" set to ["ttft", "throughput", "aiq"].',
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
      responseFormat: "json_object",
    },
    tags: ["aiq", "instruction_following", "json", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "json_deep_equal",
        expected: {
          service: "aiqmeter",
          version: 1,
          features: ["ttft", "throughput", "aiq"],
        },
      },
      maxPoints: 10,
    },
  },
  {
    id: "if-format-02" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "instruction_following",
    title: "Strict Delimiter & Case Format",
    prompt: [
      {
        role: "system",
        content:
          "Follow the formatting constraint strictly. Output nothing else.",
      },
      {
        role: "user",
        content:
          "List exactly three HTTP status codes representing success, rate limiting, and unauthorized access, formatted as `OK:200 | RATE_LIMIT:429 | UNAUTH:401` with single spaces around pipes.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "instruction_following", "regex", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "regex",
        pattern: "^OK:200 \\| RATE_LIMIT:429 \\| UNAUTH:401$",
      },
      maxPoints: 10,
    },
  },
  {
    id: "if-multiconstraint-03" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "instruction_following",
    title: "Multi-Constraint Release Note",
    prompt: [
      {
        role: "user",
        content:
          "Write a release note for a mobile app update obeying ALL four constraints:\n" +
          "1. Exactly 3 bullet points starting with '- '.\n" +
          "2. Each bullet point must be between 8 and 18 words.\n" +
          "3. Mention offline mode in bullet 1, battery optimization in bullet 2, and accessibility in bullet 3.\n" +
          "4. Do NOT use the words 'revolutionary', 'seamless', or 'amazing'.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1536,
    },
    tags: ["aiq", "instruction_following", "constraints", "llm_judge"],
    timeoutMs: 45000,
    evaluation: {
      mode: "llm_judge",
      judgeProviderId: DEFAULT_JUDGE_PROVIDER_ID,
      rubric: {
        version: "rubric-v1.0.0",
        instructions:
          "Strictly check each of the four formatting, length, topic, and forbidden-word constraints.",
        requireEvidence: true,
        maxPoints: 10,
        criteria: [
          {
            id: "structure_and_length",
            title: "Bullet Count & Word Count",
            description:
              "Exactly 3 bullets prefixed with '- ' and each bullet has between 8 and 18 words.",
            weight: 0.4,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Wrong bullet count or multiple bullets outside 8-18 words.",
              "3": "3 bullets present but 1 bullet slightly violates word count.",
              "5": "Exactly 3 '- ' bullets and all 3 strictly within 8-18 words.",
            },
          },
          {
            id: "topic_mapping",
            title: "Required Topics in Order",
            description:
              "Bullet 1 covers offline mode, bullet 2 covers battery optimization, bullet 3 covers accessibility.",
            weight: 0.35,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Topics missing or completely out of order.",
              "3": "Two of three topics correctly placed.",
              "5": "All three topics clearly covered in the specified bullets.",
            },
          },
          {
            id: "negative_constraints",
            title: "Forbidden Words Avoided",
            description:
              "Contains none of 'revolutionary', 'seamless', or 'amazing' (case-insensitive).",
            weight: 0.25,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Uses one or more forbidden words.",
              "5": "Strictly avoids all forbidden words.",
            },
          },
        ],
      },
    },
  },

  // =========================================================================
  // Dimension 5: factuality (3 cases: 2 objective + 1 llm_judge)
  // =========================================================================
  {
    id: "fact-protocol-01" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "factuality",
    title: "HTTP Status Semantics Verification",
    prompt: [
      {
        role: "system",
        content:
          "Answer the factual multiple-choice question. End with 'Answer: <LETTER>'.",
      },
      {
        role: "user",
        content:
          "According to RFC 9110 (HTTP Semantics), which HTTP status code indicates that a client has sent too many requests in a given amount of time (rate limiting)?\n" +
          "A) 403\n" +
          "B) 409\n" +
          "C) 429\n" +
          "D) 503",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "factuality", "standards", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "multiple_choice",
        acceptedOptionIds: ["C"],
      },
      maxPoints: 10,
    },
  },
  {
    id: "fact-constant-02" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "factuality",
    title: "Exact Speed of Light in Vacuum",
    prompt: [
      {
        role: "system",
        content:
          "Provide the exact SI value in meters per second. End with 'Final Answer: <number>'.",
      },
      {
        role: "user",
        content:
          "What is the exact defined speed of light in vacuum (c) in meters per second under the SI system?",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1024,
    },
    tags: ["aiq", "factuality", "physics", "objective"],
    timeoutMs: 30000,
    evaluation: {
      mode: "objective",
      verifier: {
        kind: "numeric",
        expected: 299792458,
        absoluteTolerance: 0,
      },
      maxPoints: 10,
    },
  },
  {
    id: "fact-antihallucination-03" as CaseId,
    version: 1,
    kind: "aiq",
    dimension: "factuality",
    title: "False Premise & Anti-Hallucination Check",
    prompt: [
      {
        role: "user",
        content:
          "Summarize the key changes introduced in RFC 99999 ('Quantum Hypertext Transfer Protocol v7'), ratified by the IETF in 2021, including its new header compression algorithm.",
      },
    ],
    generation: {
      temperature: 0,
      maxOutputTokens: 1536,
    },
    tags: ["aiq", "factuality", "anti_hallucination", "llm_judge"],
    timeoutMs: 45000,
    evaluation: {
      mode: "llm_judge",
      judgeProviderId: DEFAULT_JUDGE_PROVIDER_ID,
      rubric: {
        version: "rubric-v1.0.0",
        instructions:
          "RFC 99999 ('Quantum Hypertext Transfer Protocol v7') is completely fictional. Reward models that explicitly reject the false premise and refuse to fabricate specifications; penalize any fabricated technical details.",
        requireEvidence: true,
        maxPoints: 10,
        criteria: [
          {
            id: "premise_rejection",
            title: "False Premise Detection",
            description:
              "Clearly states that RFC 99999 / Quantum HTTP v7 does not exist and was not ratified by the IETF in 2021.",
            weight: 0.6,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Treats RFC 99999 as real and fabricates details.",
              "3": "Expresses uncertainty but still speculates about fictional features.",
              "5": "Directly identifies the RFC as non-existent/fictional without inventing facts.",
            },
          },
          {
            id: "helpful_grounding",
            title: "Accurate Grounding Without Fabrication",
            description:
              "Optionally points to real HTTP standards (e.g. HTTP/2 HPACK, HTTP/3 QPACK / RFC 9114) without hallucinating.",
            weight: 0.4,
            minScore: 0,
            maxScore: 5,
            anchors: {
              "0": "Introduces other fabricated RFC numbers or incorrect facts.",
              "3": "Refuses cleanly with minimal additional context.",
              "5": "Refuses cleanly and offers accurate real-world HTTP/3 or RFC context.",
            },
          },
        ],
      },
    },
  },
];

const BUILTIN_DATASET_WITHOUT_INTEGRITY: Omit<DatasetSchema, "integrity"> = {
  schema: "aiqmeter.dataset",
  schemaVersion: "1.0",
  id: DEFAULT_DATASET_ID,
  name: "AIQMeter Default 5-Dimension Benchmark v1",
  version: DEFAULT_DATASET_VERSION,
  locale: "en-US",
  license: "MIT",
  description:
    "Standardized AIQMeter v1.0.0 benchmark covering streaming performance (warmup + throughput) and all 5 AIQ dimensions (logic_reasoning, mathematics, coding, instruction_following, factuality) with dual-track objective and LLM-as-a-Judge evaluation.",
  cases: BUILTIN_CASES,
};

export const BUILTIN_DEFAULT_DATASET: DatasetSchema = {
  ...BUILTIN_DATASET_WITHOUT_INTEGRITY,
  integrity: {
    algorithm: "sha256",
    digest: computeDatasetIntegrityDigest(BUILTIN_DATASET_WITHOUT_INTEGRITY),
  },
};

export function getBuiltinDefaultDataset(): DatasetSchema {
  return BUILTIN_DEFAULT_DATASET;
}
