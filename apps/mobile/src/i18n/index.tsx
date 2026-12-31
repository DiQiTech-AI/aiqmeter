import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Pressable, Text as RNText } from "react-native";
import type { AIQDimension, RunStatus } from "@aiqmeter/core";
import type { AppLocale } from "@/adapters";
import { useCoreRuntime } from "@/services";

export type { AppLocale };

export interface I18nContextValue {
  readonly locale: AppLocale;
  readonly isEn: boolean;
  readonly setLocale: (locale: AppLocale) => void;
  readonly toggleLocale: () => void;
  readonly tr: (zh: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function detectSystemLocale(): AppLocale {
  try {
    const intlLocale =
      typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function"
        ? Intl.DateTimeFormat().resolvedOptions().locale
        : undefined;
    const navLocale =
      typeof globalThis !== "undefined" &&
      "navigator" in globalThis &&
      typeof (globalThis as { navigator?: { language?: unknown } }).navigator
        ?.language === "string"
        ? (globalThis as { navigator: { language: string } }).navigator.language
        : undefined;
    const raw = (intlLocale ?? navLocale ?? "en").toLowerCase();
    return raw.startsWith("zh") ? "zh" : "en";
  } catch {
    return "en";
  }
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const runtime = useCoreRuntime();
  const [locale, setLocaleState] = useState<AppLocale>(() =>
    detectSystemLocale(),
  );

  useEffect(() => {
    let active = true;
    void runtime.prefs
      .getLocale()
      .then((persisted) => {
        if (active && persisted !== undefined) {
          setLocaleState(persisted);
        }
      })
      .catch(() => {
        // Keep detected system locale on storage failure
      });
    return () => {
      active = false;
    };
  }, [runtime]);

  const setLocale = useCallback(
    (next: AppLocale) => {
      setLocaleState(next);
      void runtime.prefs.setLocale(next).catch(() => {
        // Non-fatal persistence error
      });
    },
    [runtime],
  );

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: AppLocale = prev === "zh" ? "en" : "zh";
      void runtime.prefs.setLocale(next).catch(() => {
        // Non-fatal persistence error
      });
      return next;
    });
  }, [runtime]);

  const tr = useCallback(
    (zh: string, en: string) => (locale === "en" ? en : zh),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      isEn: locale === "en",
      setLocale,
      toggleLocale,
      tr,
    }),
    [locale, setLocale, toggleLocale, tr],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: "zh",
      isEn: false,
      setLocale: () => {},
      toggleLocale: () => {},
      tr: (zh: string) => zh,
    };
  }
  return ctx;
}

export function getDimensionLabel(
  dim: AIQDimension,
  locale: AppLocale,
  compact = false,
): string {
  if (locale === "en") {
    switch (dim) {
      case "logic_reasoning":
        return compact ? "Logic" : "Logic & Reasoning";
      case "mathematics":
        return compact ? "Math" : "Mathematics";
      case "coding":
        return "Coding";
      case "instruction_following":
        return compact ? "Instruction" : "Instruction Following";
      case "factuality":
        return compact ? "Factuality" : "Factuality & Anti-Hallucination";
    }
  }
  switch (dim) {
    case "logic_reasoning":
      return compact ? "逻辑推理" : "逻辑推理";
    case "mathematics":
      return compact ? "数学计算" : "数学计算";
    case "coding":
      return compact ? "编程代码" : "编程与代码";
    case "instruction_following":
      return compact ? "指令遵循" : "指令遵循";
    case "factuality":
      return compact ? "事实抗幻觉" : "事实准确性 / 抗幻觉";
  }
}

export function getRunStatusMeta(
  status: RunStatus,
  locale: AppLocale,
): { readonly label: string; readonly color: string } {
  switch (status) {
    case "completed":
      return { label: locale === "en" ? "Completed" : "已完成", color: "#10B981" };
    case "completed_with_failures":
      return {
        label: locale === "en" ? "Partial" : "部分完成",
        color: "#F59E0B",
      };
    case "failed":
      return { label: locale === "en" ? "Failed" : "失败", color: "#FB7185" };
    case "cancelled":
      return {
        label: locale === "en" ? "Cancelled" : "已取消",
        color: "#F59E0B",
      };
    case "paused":
      return {
        label: locale === "en" ? "Paused" : "已暂停",
        color: "#F59E0B",
      };
    case "running":
      return {
        label: locale === "en" ? "Running" : "运行中",
        color: "#38BDF8",
      };
    case "planned":
      return {
        label: locale === "en" ? "Planned" : "待执行",
        color: "#94A3B8",
      };
  }
}

export function HeaderLanguageToggle({
  isDark,
}: {
  readonly isDark: boolean;
}) {
  const { locale, toggleLocale } = useI18n();
  return (
    <Pressable
      onPress={toggleLocale}
      accessibilityRole="button"
      accessibilityLabel={
        locale === "zh" ? "Switch interface to English" : "切换界面为中文"
      }
      style={{
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: isDark ? "#334155" : "#CBD5E1",
        backgroundColor: isDark ? "#131C31" : "#FFFFFF",
        marginRight: 4,
      }}
    >
      <RNText
        style={{
          fontSize: 12,
          fontWeight: "700",
          color: isDark ? "#E2E8F0" : "#0F172A",
        }}
      >
        {locale === "zh" ? "EN" : "中文"}
      </RNText>
    </Pressable>
  );
}
