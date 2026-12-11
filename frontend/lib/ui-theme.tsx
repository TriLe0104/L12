"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type UiTheme = "meow" | "scc" | "christmas";

const KEY = "l12-ui-theme";

type ThemeState = {
  theme: UiTheme;
  setTheme: (next: UiTheme) => void;
  productName: string;
};

const ThemeContext = createContext<ThemeState>({
  theme: "meow",
  setTheme: () => {},
  productName: "L12",
});

function isTheme(value: string | null): value is UiTheme {
  return value === "scc" || value === "meow" || value === "christmas";
}

function readStored(): UiTheme {
  if (typeof document !== "undefined") {
    const attr = document.documentElement.getAttribute("data-theme");
    if (isTheme(attr)) return attr;
  }
  try {
    const raw = window.localStorage.getItem(KEY);
    if (isTheme(raw)) return raw;
  } catch {
    /* ignore */
  }
  return "meow";
}

function applyTheme(next: UiTheme) {
  document.documentElement.setAttribute("data-theme", next);
  document.documentElement.style.removeProperty("color-scheme");
  try {
    window.localStorage.setItem(KEY, next);
  } catch {
    /* ignore */
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<UiTheme>("meow");

  useEffect(() => {
    const stored = readStored();
    setThemeState(stored);
    applyTheme(stored);
  }, []);

  useEffect(() => {
    document.title = theme === "scc" ? "Libra" : "L12 App";
  }, [theme]);

  const setTheme = useCallback((next: UiTheme) => {
    setThemeState(next);
    applyTheme(next);
  }, []);

  const value = useMemo<ThemeState>(
    () => ({
      theme,
      setTheme,
      productName: theme === "scc" ? "Libra" : "L12",
    }),
    [theme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useUiTheme() {
  return useContext(ThemeContext);
}
