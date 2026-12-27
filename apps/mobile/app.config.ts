import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "AIQMeter",
  slug: "aiqmeter",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "aiqmeter",
  userInterfaceStyle: "automatic",
  web: {
    bundler: "metro",
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  ios: {
    bundleIdentifier: "com.aiqmeter.app",
    supportsTablet: true,
    icon: "./assets/expo.icon",
  },
  android: {
    package: "com.aiqmeter.app",
    adaptiveIcon: {
      backgroundColor: "#0B1020",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    [
      "expo-splash-screen",
      {
        backgroundColor: "#0B1020",
        image: "./assets/images/splash-icon.png",
        imageWidth: 76,
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default { expo: config };
