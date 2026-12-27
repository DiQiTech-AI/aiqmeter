import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { TamaguiProvider, Theme } from "tamagui";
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

export default function RootLayout() {
  const [themeName, setThemeName] = useState<AppThemeName>("dark");

  const toggleTheme = useCallback(() => {
    setThemeName((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const contextValue = useMemo<ThemeModeContextValue>(
    () => ({ themeName, toggleTheme, setThemeName }),
    [themeName, toggleTheme],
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
            }}
          >
            <Stack.Screen name="index" options={{ title: "AIQMeter" }} />
            <Stack.Screen name="reports/index" options={{ title: "Reports" }} />
          </Stack>
        </Theme>
      </TamaguiProvider>
    </ThemeModeContext.Provider>
  );
}
