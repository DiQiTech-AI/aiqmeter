import type {
  CheckpointCommitPayload,
  CheckpointRepositoryPort,
  RunCheckpoint,
  RunId,
  RunRepositoryPort,
  RunResult,
} from "@aiqmeter/core";

export interface AppHistoryRepository
  extends RunRepositoryPort,
    CheckpointRepositoryPort {
  saveRun(run: RunResult): Promise<void>;
  getRun(runId: RunId): Promise<RunResult | null>;
  listRuns(): Promise<readonly RunResult[]>;
  deleteRun(runId: RunId): Promise<void>;
  commitCheckpoint(payload: CheckpointCommitPayload): Promise<void>;
  getCheckpoint(runId: RunId): Promise<RunCheckpoint | null>;
}
