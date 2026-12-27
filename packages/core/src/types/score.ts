import type { AIQDimension } from "./benchmark";
import type {
  CloudVendor,
  DatasetId,
  IsoDateTime,
  LocalRuntimeProvider,
  ProviderSnapshot,
  Sha256,
} from "./provider";
import type { PerformanceAggregate } from "./run";

export interface DimensionScore {
  readonly dimension: AIQDimension;
  readonly earnedPoints: number;
  readonly availablePoints: number;
  readonly normalizedScore: number | null;
  readonly weight: number;
  readonly weightedContribution: number | null;
  readonly caseCount: number;
}

export interface AIQFormula {
  readonly algorithmVersion: "aiq-v1.0.0";
  readonly range: readonly [0, 100];
  readonly weights: Readonly<Record<AIQDimension, number>>;
  readonly normalization: "100 * earnedPoints / availablePoints";
  readonly aggregation: "sum(normalizedDimensionScore * dimensionWeight)";
  readonly rounding: "round_half_up_2_decimals";
  readonly missingDimensionPolicy: "ineligible_no_total";
}

export interface AIQScore {
  readonly algorithmVersion: AIQFormula["algorithmVersion"];
  readonly formula: AIQFormula;
  readonly dimensions: Readonly<Record<AIQDimension, DimensionScore>>;
  readonly totalAIQ: number | null;
  readonly eligible: boolean;
  readonly missingDimensions: readonly AIQDimension[];
  readonly scoredAt: IsoDateTime;
}

export interface AnonymousLeaderboardSubmission {
  readonly schemaVersion: "1.0";
  readonly submissionId: string;
  readonly runFingerprint: Sha256;
  readonly provider: {
    readonly kind: ProviderSnapshot["kind"];
    readonly vendor?: CloudVendor;
    readonly model: string;
    readonly localRuntime?: LocalRuntimeProvider["runtime"];
  };
  readonly datasetId: DatasetId;
  readonly datasetVersion: string;
  readonly performance: PerformanceAggregate;
  readonly aiqScore: AIQScore;
  readonly client: {
    readonly appVersion: string;
    readonly platform: "ios" | "android" | "web" | "unknown";
  };
  readonly consent: {
    readonly policyVersion: string;
    readonly grantedAt: IsoDateTime;
  };
  readonly nonce: string;
}

export type LeaderboardSubmissionResult =
  | { readonly accepted: true; readonly receiptId: string }
  | {
      readonly accepted: false;
      readonly code:
        | "consent_invalid"
        | "schema_unsupported"
        | "rate_limited"
        | "rejected";
      readonly message: string;
      readonly retryAfterMs?: number;
    };

export interface LeaderboardSubmissionPort {
  submit(
    submission: AnonymousLeaderboardSubmission,
  ): Promise<LeaderboardSubmissionResult>;
}
