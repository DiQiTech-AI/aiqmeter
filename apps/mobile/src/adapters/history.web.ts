import type {
  CheckpointCommitPayload,
  RunCheckpoint,
  RunId,
  RunResult,
} from "@aiqmeter/core";
import type { AppHistoryRepository } from "./history-types";

export type { AppHistoryRepository } from "./history-types";

const IDB_NAME = "aiqmeter_history";
const IDB_VERSION = 1;
const RUNS_STORE = "runs";
const CHECKPOINTS_STORE = "checkpoints";

function hasIndexedDB(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    typeof globalThis.indexedDB !== "undefined" &&
    globalThis.indexedDB !== null
  );
}

function openHistoryIdb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = globalThis.indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RUNS_STORE)) {
        const runsStore = db.createObjectStore(RUNS_STORE, {
          keyPath: "runId",
        });
        runsStore.createIndex("startedAt", "startedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(CHECKPOINTS_STORE)) {
        db.createObjectStore(CHECKPOINTS_STORE, { keyPath: "runId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Failed to open IndexedDB history store."));
  });
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function idbTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed."));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted."));
  });
}

function createInMemoryHistoryFallback(): AppHistoryRepository {
  const runs = new Map<string, RunResult>();
  const checkpoints = new Map<string, RunCheckpoint>();

  return {
    async saveRun(run: RunResult): Promise<void> {
      runs.set(run.runId, run);
    },
    async getRun(runId: RunId): Promise<RunResult | null> {
      return runs.get(runId) ?? null;
    },
    async listRuns(): Promise<readonly RunResult[]> {
      return Array.from(runs.values()).sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      );
    },
    async deleteRun(runId: RunId): Promise<void> {
      runs.delete(runId);
      checkpoints.delete(runId);
    },
    async commitCheckpoint(payload: CheckpointCommitPayload): Promise<void> {
      runs.set(payload.run.runId, payload.run);
      checkpoints.set(payload.checkpoint.runId, payload.checkpoint);
    },
    async getCheckpoint(runId: RunId): Promise<RunCheckpoint | null> {
      return checkpoints.get(runId) ?? null;
    },
  };
}

export function createHistoryRepository(): AppHistoryRepository {
  const memoryFallback = createInMemoryHistoryFallback();
  let dbPromise: Promise<IDBDatabase> | null = null;
  let idbUnavailable = false;

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (idbUnavailable || !hasIndexedDB()) {
      return null;
    }
    try {
      if (!dbPromise) {
        dbPromise = openHistoryIdb();
      }
      return await dbPromise;
    } catch {
      idbUnavailable = true;
      dbPromise = null;
      return null;
    }
  };

  return {
    async saveRun(run: RunResult): Promise<void> {
      const db = await getDb();
      if (!db) {
        await memoryFallback.saveRun(run);
        return;
      }
      const tx = db.transaction(RUNS_STORE, "readwrite");
      tx.objectStore(RUNS_STORE).put(run);
      await idbTransactionComplete(tx);
    },

    async getRun(runId: RunId): Promise<RunResult | null> {
      const db = await getDb();
      if (!db) {
        return memoryFallback.getRun(runId);
      }
      const tx = db.transaction(RUNS_STORE, "readonly");
      const result = await idbRequestToPromise(
        tx.objectStore(RUNS_STORE).get(runId),
      );
      return (result as RunResult | undefined) ?? null;
    },

    async listRuns(): Promise<readonly RunResult[]> {
      const db = await getDb();
      if (!db) {
        return memoryFallback.listRuns();
      }
      const tx = db.transaction(RUNS_STORE, "readonly");
      const all = (await idbRequestToPromise(
        tx.objectStore(RUNS_STORE).getAll(),
      )) as RunResult[];
      return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    async deleteRun(runId: RunId): Promise<void> {
      const db = await getDb();
      if (!db) {
        await memoryFallback.deleteRun(runId);
        return;
      }
      const tx = db.transaction([RUNS_STORE, CHECKPOINTS_STORE], "readwrite");
      tx.objectStore(RUNS_STORE).delete(runId);
      tx.objectStore(CHECKPOINTS_STORE).delete(runId);
      await idbTransactionComplete(tx);
    },

    async commitCheckpoint(payload: CheckpointCommitPayload): Promise<void> {
      const db = await getDb();
      if (!db) {
        await memoryFallback.commitCheckpoint(payload);
        return;
      }
      const tx = db.transaction([RUNS_STORE, CHECKPOINTS_STORE], "readwrite");
      tx.objectStore(RUNS_STORE).put(payload.run);
      tx.objectStore(CHECKPOINTS_STORE).put(payload.checkpoint);
      await idbTransactionComplete(tx);
    },

    async getCheckpoint(runId: RunId): Promise<RunCheckpoint | null> {
      const db = await getDb();
      if (!db) {
        return memoryFallback.getCheckpoint(runId);
      }
      const tx = db.transaction(CHECKPOINTS_STORE, "readonly");
      const result = await idbRequestToPromise(
        tx.objectStore(CHECKPOINTS_STORE).get(runId),
      );
      return (result as RunCheckpoint | undefined) ?? null;
    },
  };
}
