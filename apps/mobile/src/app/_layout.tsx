import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { TamaguiProvider, Theme } from "tamagui";
import { CoreRuntimeProvider, useCoreRuntime } from "@/services";
import tamaguiConfig from "../tamagui.config";

export type AppThemeName = "dark" | "light";

interface ThemeModeContextValue {
  readonly themeName: AppThemeName;
  readonly toggleTheme: () => void;
  readonly setThemeName: (mode: AppThemeName) => void;
}

const ThemeModeContext = createContext<ThemeModeContextValue | null>(null);

export function useThemeMode(): ThemeModeContextValue {
  const ctx = useContext(ThemeModeContext);
  if (!ctx) {
    throw new Error("useThemeMode must be used within RootLayout");
  }
  return ctx;
}

function RootLayoutContent() {
  const runtime = useCoreRuntime();
  const [themeName, setThemeNameState] = useState<AppThemeName>("dark");

  useEffect(() => {
    let active = true;
    void runtime.prefs
      .getTheme()
      .then((persisted) => {
        if (active) {
          setThemeNameState(persisted);
        }
      })
      .catch(() => {
        // Keep default dark theme on storage failure
      });
    return () => {
      active = false;
    };
  }, [runtime]);

  const setThemeName = useCallback(
    (mode: AppThemeName) => {
      setThemeNameState(mode);
      void runtime.prefs.setTheme(mode).catch(() => {
        // Non-fatal persistence error
      });
    },
    [runtime],
  );

  const toggleTheme = useCallback(() => {
    setThemeNameState((prev) => {
      const next: AppThemeName = prev === "dark" ? "light" : "dark";
      void runtime.prefs.setTheme(next).catch(() => {
        // Non-fatal persistence error
      });
      return next;
    });
  }, [runtime]);

  const contextValue = useMemo<ThemeModeContextValue>(
    () => ({ themeName, toggleTheme, setThemeName }),
    [themeName, toggleTheme, setThemeName],
  );

  const headerBackgroundColor = themeName === "dark" ? "#0B1020" : "#F8FAFC";
  const headerTintColor = themeName === "dark" ? "#F3F6FC" : "#0F172A";

  return (
    <ThemeModeContext.Provider value={contextValue}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
        <Theme name={themeName}>
          <StatusBar style={themeName === "dark" ? "light" : "dark"} />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: headerBackgroundColor },
              headerTintColor,
              contentStyle: { backgroundColor: headerBackgroundColor },
              statusBarStyle: themeName === "dark" ? "light" : "dark",
            }}
          >
            <Stack.Screen name="index" options={{ title: "AIQMeter" }} />
            <Stack.Screen
              name="providers/index"
              options={{ title: "模型与接口配置" }}
            />
            <Stack.Screen
              name="benchmark/index"
              options={{ title: "Benchmark" }}
            />
            <Stack.Screen name="reports/index" options={{ title: "Reports" }} />
            <Stack.Screen name="compare/index" options={{ title: "Compare" }} />
          </Stack>
        </Theme>
      </TamaguiProvider>
    </ThemeModeContext.Provider>
  );
}

export default function RootLayout() {
  return (
    <CoreRuntimeProvider>
      <RootLayoutContent />
    </CoreRuntimeProvider>
  );
}
