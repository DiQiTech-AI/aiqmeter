import AsyncStorage from "@react-native-async-storage/async-storage";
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

const ASYNC_STORAGE_PREFS_KEY = "aiqmeter.prefs.v1";

export function createPrefsStore(): PrefsStorePort {
  return createPrefsStoreFromBackend({
    async read(): Promise<AppPreferences> {
      try {
        const raw = await AsyncStorage.getItem(ASYNC_STORAGE_PREFS_KEY);
        if (raw === null || raw.length === 0) {
          return DEFAULT_APP_PREFERENCES;
        }
        return normalizeAppPreferences(JSON.parse(raw));
      } catch {
        return DEFAULT_APP_PREFERENCES;
      }
    },

    async write(prefs: AppPreferences): Promise<void> {
      await AsyncStorage.setItem(ASYNC_STORAGE_PREFS_KEY, JSON.stringify(prefs));
    },
  });
}
