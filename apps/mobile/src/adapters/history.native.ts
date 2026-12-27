import * as SQLite from "expo-sqlite";
import type {
  CheckpointCommitPayload,
  RunCheckpoint,
  RunId,
  RunResult,
} from "@aiqmeter/core";
import type { AppHistoryRepository } from "./history-types";

export type { AppHistoryRepository } from "./history-types";

const DB_NAME = "aiqmeter_history.db";
const TARGET_SCHEMA_VERSION = 1;

async function initializeDatabase(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  await db.execAsync("PRAGMA journal_mode = WAL;");

  const versionRow = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version;",
  );
  const currentVersion = versionRow?.user_version ?? 0;

  if (currentVersion < TARGET_SCHEMA_VERSION) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS runs (
          run_id TEXT PRIMARY KEY NOT NULL,
          schema_version TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_runs_started_at
          ON runs (started_at DESC);

        CREATE TABLE IF NOT EXISTS checkpoints (
          run_id TEXT PRIMARY KEY NOT NULL,
          revision INTEGER NOT NULL,
          state_hash TEXT NOT NULL,
          persisted_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
      `);
      await db.execAsync(`PRAGMA user_version = ${TARGET_SCHEMA_VERSION};`);
    });
  }

  return db;
}

export function createHistoryRepository(): AppHistoryRepository {
  let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

  const getDb = (): Promise<SQLite.SQLiteDatabase> => {
    if (!dbPromise) {
      dbPromise = initializeDatabase();
    }
    return dbPromise;
  };

  return {
    async saveRun(run: RunResult): Promise<void> {
      const db = await getDb();
      const nowIso = new Date().toISOString();
      await db.runAsync(
        `INSERT INTO runs (
          run_id, schema_version, status, started_at, completed_at, payload_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          schema_version = excluded.schema_version,
          status = excluded.status,
          started_at = excluded.started_at,
          completed_at = excluded.completed_at,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at;`,
        [
          run.runId,
          run.schemaVersion,
          run.status,
          run.startedAt,
          run.completedAt ?? null,
          JSON.stringify(run),
          nowIso,
        ],
      );
    },

    async getRun(runId: RunId): Promise<RunResult | null> {
      const db = await getDb();
      const row = await db.getFirstAsync<{ payload_json: string }>(
        "SELECT payload_json FROM runs WHERE run_id = ?;",
        [runId],
      );
      if (!row) return null;
      return JSON.parse(row.payload_json) as RunResult;
    },

    async listRuns(): Promise<readonly RunResult[]> {
      const db = await getDb();
      const rows = await db.getAllAsync<{ payload_json: string }>(
        "SELECT payload_json FROM runs ORDER BY started_at DESC;",
      );
      return rows.map((row) => JSON.parse(row.payload_json) as RunResult);
    },

    async deleteRun(runId: RunId): Promise<void> {
      const db = await getDb();
      await db.withTransactionAsync(async () => {
        await db.runAsync("DELETE FROM checkpoints WHERE run_id = ?;", [runId]);
        await db.runAsync("DELETE FROM runs WHERE run_id = ?;", [runId]);
      });
    },

    async commitCheckpoint(payload: CheckpointCommitPayload): Promise<void> {
      const db = await getDb();
      const nowIso = new Date().toISOString();
      const { run, checkpoint } = payload;

      await db.withTransactionAsync(async () => {
        await db.runAsync(
          `INSERT INTO runs (
            run_id, schema_version, status, started_at, completed_at, payload_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET
            schema_version = excluded.schema_version,
            status = excluded.status,
            started_at = excluded.started_at,
            completed_at = excluded.completed_at,
            payload_json = excluded.payload_json,
            updated_at = excluded.updated_at;`,
          [
            run.runId,
            run.schemaVersion,
            run.status,
            run.startedAt,
            run.completedAt ?? null,
            JSON.stringify(run),
            nowIso,
          ],
        );

        await db.runAsync(
          `INSERT INTO checkpoints (
            run_id, revision, state_hash, persisted_at, payload_json
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET
            revision = excluded.revision,
            state_hash = excluded.state_hash,
            persisted_at = excluded.persisted_at,
            payload_json = excluded.payload_json;`,
          [
            checkpoint.runId,
            checkpoint.revision,
            checkpoint.stateHash,
            checkpoint.persistedAt,
            JSON.stringify(checkpoint),
          ],
        );
      });
    },

    async getCheckpoint(runId: RunId): Promise<RunCheckpoint | null> {
      const db = await getDb();
      const row = await db.getFirstAsync<{ payload_json: string }>(
        "SELECT payload_json FROM checkpoints WHERE run_id = ?;",
        [runId],
      );
      if (!row) return null;
      return JSON.parse(row.payload_json) as RunCheckpoint;
    },
  };
}
