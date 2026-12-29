import {
  createPrefsStoreFromBackend,
  DEFAULT_APP_PREFERENCES,
  normalizeAppPreferences,
  type AppPreferences,
  type PrefsStorePort,
} from "./prefs-types";

export type {
  AppLocale,
  AppPreferences,
  AppThemeMode,
  DefaultCorsProxyTemplate,
  PrefsStorePort,
} from "./prefs-types";

const IDB_NAME = "aiqmeter_prefs";
const IDB_VERSION = 1;
const STORE_NAME = "prefs";
const RECORD_KEY = "app_prefs_v1";

function hasIndexedDB(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    typeof globalThis.indexedDB !== "undefined" &&
    globalThis.indexedDB !== null
  );
}

function openPrefsIdb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = globalThis.indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Failed to open IndexedDB prefs store."));
  });
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB prefs request failed."));
  });
}

function idbTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB prefs transaction failed."));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB prefs transaction aborted."));
  });
}

export function createPrefsStore(): PrefsStorePort {
  let memoryFallback: AppPreferences = DEFAULT_APP_PREFERENCES;
  let dbPromise: Promise<IDBDatabase> | null = null;
  let idbUnavailable = false;

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (idbUnavailable || !hasIndexedDB()) {
      return null;
    }
    try {
      if (!dbPromise) {
        dbPromise = openPrefsIdb();
      }
      return await dbPromise;
    } catch {
      idbUnavailable = true;
      dbPromise = null;
      return null;
    }
  };

  return createPrefsStoreFromBackend({
    async read(): Promise<AppPreferences> {
      const db = await getDb();
      if (!db) {
        return memoryFallback;
      }
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const raw = await idbRequestToPromise(
          tx.objectStore(STORE_NAME).get(RECORD_KEY),
        );
        return normalizeAppPreferences(raw);
      } catch {
        return memoryFallback;
      }
    },

    async write(prefs: AppPreferences): Promise<void> {
      memoryFallback = prefs;
      const db = await getDb();
      if (!db) {
        return;
      }
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(prefs, RECORD_KEY);
      await idbTransactionComplete(tx);
    },
  });
}
