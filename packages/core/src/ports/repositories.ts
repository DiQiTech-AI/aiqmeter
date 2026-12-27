import type { DatasetSchema } from "../types/benchmark";
import type { DatasetId, RunId } from "../types/provider";
import type { CaseAttemptResult, RunCheckpoint, RunResult } from "../types/run";

export interface RunRepositoryPort {
  saveRun(run: RunResult): Promise<void>;
  getRun(runId: RunId): Promise<RunResult | null>;
  listRuns(): Promise<readonly RunResult[]>;
}

export interface CheckpointCommitPayload {
  readonly run: RunResult;
  readonly checkpoint: RunCheckpoint;
  readonly latestAttempt?: CaseAttemptResult;
}

export interface CheckpointRepositoryPort {
  /**
   * Atomically persists the run state, latest committed attempt, and checkpoint revision.
   */
  commitCheckpoint(payload: CheckpointCommitPayload): Promise<void>;
  getCheckpoint(runId: RunId): Promise<RunCheckpoint | null>;
}

export interface DatasetRepositoryPort {
  getDataset(datasetId: DatasetId, version?: string): Promise<DatasetSchema | null>;
  listDatasets(): Promise<readonly DatasetSchema[]>;
}
