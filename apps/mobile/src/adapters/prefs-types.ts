import type {
  IsoDateTime,
  Provider,
  ProviderId,
  SecretRef,
} from "@aiqmeter/core";

export type AppThemeMode = "dark" | "light";
export type AppLocale = "zh" | "en";

export interface DefaultCorsProxyTemplate {
  readonly proxyBaseUrl: string;
  readonly routeId: string;
  readonly proxyTokenRef?: SecretRef;
  readonly trustAcknowledgedAt?: IsoDateTime;
}

/**
 * Non-sensitive application preferences (ADR-003).
 * Providers only carry SecretRef pointers; plaintext API keys / Proxy tokens MUST NEVER be stored here.
 */
export interface AppPreferences {
  readonly schemaVersion: 1;
  readonly theme: AppThemeMode;
  readonly locale?: AppLocale;
  readonly providers: readonly Provider[];
  readonly defaultJudgeProviderId?: ProviderId;
  readonly defaultCorsProxy?: DefaultCorsProxyTemplate;
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  schemaVersion: 1,
  theme: "dark",
  providers: [],
};

export function normalizeAppPreferences(raw: unknown): AppPreferences {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_APP_PREFERENCES;
  }
  const obj = raw as Record<string, unknown>;
  const theme: AppThemeMode = obj["theme"] === "light" ? "light" : "dark";
  const locale: AppLocale | undefined =
    obj["locale"] === "en" ? "en" : obj["locale"] === "zh" ? "zh" : undefined;
  const providers = Array.isArray(obj["providers"])
    ? (obj["providers"] as Provider[])
    : [];
  const defaultJudgeProviderId =
    typeof obj["defaultJudgeProviderId"] === "string" &&
    obj["defaultJudgeProviderId"].length > 0
      ? (obj["defaultJudgeProviderId"] as ProviderId)
      : undefined;

  let defaultCorsProxy: DefaultCorsProxyTemplate | undefined;
  const rawProxy = obj["defaultCorsProxy"];
  if (typeof rawProxy === "object" && rawProxy !== null) {
    const proxyObj = rawProxy as Record<string, unknown>;
    if (
      typeof proxyObj["proxyBaseUrl"] === "string" &&
      typeof proxyObj["routeId"] === "string"
    ) {
      defaultCorsProxy = {
        proxyBaseUrl: proxyObj["proxyBaseUrl"],
        routeId: proxyObj["routeId"],
        ...(typeof proxyObj["proxyTokenRef"] === "string" &&
        proxyObj["proxyTokenRef"].length > 0
          ? { proxyTokenRef: proxyObj["proxyTokenRef"] as SecretRef }
          : {}),
        ...(typeof proxyObj["trustAcknowledgedAt"] === "string" &&
        proxyObj["trustAcknowledgedAt"].length > 0
          ? { trustAcknowledgedAt: proxyObj["trustAcknowledgedAt"] as IsoDateTime }
          : {}),
      };
    }
  }

  return {
    schemaVersion: 1,
    theme,
    ...(locale !== undefined ? { locale } : {}),
    providers,
    ...(defaultJudgeProviderId !== undefined ? { defaultJudgeProviderId } : {}),
    ...(defaultCorsProxy !== undefined ? { defaultCorsProxy } : {}),
  };
}

export interface PrefsStorePort {
  load(): Promise<AppPreferences>;
  save(prefs: AppPreferences): Promise<void>;
  update(
    updater: (current: AppPreferences) => AppPreferences,
  ): Promise<AppPreferences>;
  getTheme(): Promise<AppThemeMode>;
  setTheme(theme: AppThemeMode): Promise<void>;
  getLocale(): Promise<AppLocale | undefined>;
  setLocale(locale: AppLocale): Promise<void>;
  getProviders(): Promise<readonly Provider[]>;
  setProviders(providers: readonly Provider[]): Promise<void>;
  getDefaultJudgeProviderId(): Promise<ProviderId | undefined>;
  setDefaultJudgeProviderId(providerId: ProviderId | undefined): Promise<void>;
  getDefaultCorsProxy(): Promise<DefaultCorsProxyTemplate | undefined>;
  setDefaultCorsProxy(
    template: DefaultCorsProxyTemplate | undefined,
  ): Promise<void>;
}

export function createPrefsStoreFromBackend(backend: {
  readonly read: () => Promise<AppPreferences>;
  readonly write: (prefs: AppPreferences) => Promise<void>;
}): PrefsStorePort {
  let writeQueue: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = writeQueue.then(task, task);
    writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return {
    load(): Promise<AppPreferences> {
      return backend.read();
    },

    save(prefs: AppPreferences): Promise<void> {
      const normalized = normalizeAppPreferences(prefs);
      return enqueue(() => backend.write(normalized));
    },

    update(
      updater: (current: AppPreferences) => AppPreferences,
    ): Promise<AppPreferences> {
      return enqueue(async () => {
        const current = await backend.read();
        const next = normalizeAppPreferences(updater(current));
        await backend.write(next);
        return next;
      });
    },

    async getTheme(): Promise<AppThemeMode> {
      const prefs = await this.load();
      return prefs.theme;
    },

    async setTheme(theme: AppThemeMode): Promise<void> {
      await this.update((current) => ({ ...current, theme }));
    },

    async getLocale(): Promise<AppLocale | undefined> {
      const prefs = await this.load();
      return prefs.locale;
    },

    async setLocale(locale: AppLocale): Promise<void> {
      await this.update((current) => ({ ...current, locale }));
    },

    async getProviders(): Promise<readonly Provider[]> {
      const prefs = await this.load();
      return prefs.providers;
    },

    async setProviders(providers: readonly Provider[]): Promise<void> {
      await this.update((current) => ({ ...current, providers: [...providers] }));
    },

    async getDefaultJudgeProviderId(): Promise<ProviderId | undefined> {
      const prefs = await this.load();
      return prefs.defaultJudgeProviderId;
    },

    async setDefaultJudgeProviderId(
      providerId: ProviderId | undefined,
    ): Promise<void> {
      await this.update((current) => {
        const next: AppPreferences = {
          schemaVersion: 1,
          theme: current.theme,
          ...(current.locale !== undefined ? { locale: current.locale } : {}),
          providers: current.providers,
          ...(providerId !== undefined ? { defaultJudgeProviderId: providerId } : {}),
          ...(current.defaultCorsProxy !== undefined
            ? { defaultCorsProxy: current.defaultCorsProxy }
            : {}),
        };
        return next;
      });
    },

    async getDefaultCorsProxy(): Promise<DefaultCorsProxyTemplate | undefined> {
      const prefs = await this.load();
      return prefs.defaultCorsProxy;
    },

    async setDefaultCorsProxy(
      template: DefaultCorsProxyTemplate | undefined,
    ): Promise<void> {
      await this.update((current) => {
        const next: AppPreferences = {
          schemaVersion: 1,
          theme: current.theme,
          ...(current.locale !== undefined ? { locale: current.locale } : {}),
          providers: current.providers,
          ...(current.defaultJudgeProviderId !== undefined
            ? { defaultJudgeProviderId: current.defaultJudgeProviderId }
            : {}),
          ...(template !== undefined ? { defaultCorsProxy: template } : {}),
        };
        return next;
      });
    },
  };
}
