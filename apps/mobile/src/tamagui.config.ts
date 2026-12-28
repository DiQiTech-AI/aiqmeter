import { defaultConfig } from "@tamagui/config/v6";
import { createTamagui } from "tamagui";

const tamaguiConfig = createTamagui({
  ...defaultConfig,
  settings: {
    ...defaultConfig.settings,
    onlyAllowShorthands: false,
  },
  media: {
    ...defaultConfig.media,
    sm: { maxWidth: 767 },
    md: { minWidth: 768, maxWidth: 1199 },
    lg: { minWidth: 1200 },
  },
  themes: {
    ...defaultConfig.themes,
    dark: {
      ...defaultConfig.themes.dark,
      background: "#0B1020",
      backgroundHover: "#131A30",
      backgroundPress: "#1A2340",
      backgroundFocus: "#131A30",
      color: "#F3F6FC",
      colorHover: "#FFFFFF",
      borderColor: "#243052",
      placeholderColor: "#94A3B8",
      accentBackground: "#3B82F6",
      accentColor: "#FFFFFF",
    },
    light: {
      ...defaultConfig.themes.light,
      background: "#F8FAFC",
      backgroundHover: "#EFF4FA",
      backgroundPress: "#E2E8F0",
      backgroundFocus: "#EFF4FA",
      color: "#0F172A",
      colorHover: "#020617",
      borderColor: "#CBD5E1",
      placeholderColor: "#64748B",
      accentBackground: "#2563EB",
      accentColor: "#FFFFFF",
    },
  },
});

export type AppTamaguiConfig = typeof tamaguiConfig;

declare module "tamagui" {
  interface TamaguiCustomConfig extends AppTamaguiConfig {}
}

export default tamaguiConfig;
