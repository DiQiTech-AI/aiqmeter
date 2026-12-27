import {
  createContext,
  createElement,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { Platform } from "react-native";
import type {
  CheckpointRepositoryPort,
  ClockPort,
  DatasetId,
  DatasetRepositoryPort,
  DatasetSchema,
  HttpTransport,
} from "@aiqmeter/core";
import {
  createClock,
  createHistoryRepository,
  createHttpTransport,
  createPrefsStore,
  createSecretStore,
  type AppHistoryRepository,
  type AppSecretStore,
  type PrefsStorePort,
} from "@/adapters";
import { DEFAULT_BENCHMARK_DATASET } from "@/datasets/default-dataset";

export type RuntimePlatform = "ios" | "android" | "web" | "unknown";

export interface CoreRuntime {
  readonly platform: RuntimePlatform;
  readonly clock: ClockPort;
  readonly transport: HttpTransport;
  readonly secrets: AppSecretStore;
  readonly runs: AppHistoryRepository;
  readonly checkpoints: CheckpointRepositoryPort;
  readonly datasets: DatasetRepositoryPort;
  readonly prefs: PrefsStorePort;
}

function detectRuntimePlatform(): RuntimePlatform {
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "android") return "android";
  if (Platform.OS === "web") return "web";
  return "unknown";
}

function createBuiltinDatasetRepository(): DatasetRepositoryPort {
  const builtinDatasets: readonly DatasetSchema[] = [DEFAULT_BENCHMARK_DATASET];

  return {
    async getDataset(
      datasetId: DatasetId,
      version?: string,
    ): Promise<DatasetSchema | null> {
      const found = builtinDatasets.find(
        (ds) =>
          ds.id === datasetId &&
          (version === undefined || ds.version === version),
      );
      return found ?? null;
    },

    async listDatasets(): Promise<readonly DatasetSchema[]> {
      return builtinDatasets;
    },
  };
}

export function createCoreRuntime(): CoreRuntime {
  const clock = createClock();
  const transport = createHttpTransport();
  const secrets = createSecretStore();
  const history = createHistoryRepository();
  const datasets = createBuiltinDatasetRepository();
  const prefs = createPrefsStore();

  return {
    platform: detectRuntimePlatform(),
    clock,
    transport,
    secrets,
    runs: history,
    checkpoints: history,
    datasets,
    prefs,
  };
}

let singletonRuntime: CoreRuntime | null = null;

export function getCoreRuntime(): CoreRuntime {
  if (!singletonRuntime) {
    singletonRuntime = createCoreRuntime();
  }
  return singletonRuntime;
}

const CoreRuntimeContext = createContext<CoreRuntime | null>(null);

export interface CoreRuntimeProviderProps {
  readonly runtime?: CoreRuntime;
  readonly children: ReactNode;
}

export function CoreRuntimeProvider({
  runtime,
  children,
}: CoreRuntimeProviderProps) {
  const resolvedRuntime = useMemo<CoreRuntime>(
    () => runtime ?? getCoreRuntime(),
    [runtime],
  );

  return createElement(
    CoreRuntimeContext.Provider,
    { value: resolvedRuntime },
    children,
  );
}

export function useCoreRuntime(): CoreRuntime {
  const ctx = useContext(CoreRuntimeContext);
  if (!ctx) {
    throw new Error("useCoreRuntime must be used within CoreRuntimeProvider");
  }
  return ctx;
}
