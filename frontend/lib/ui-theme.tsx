"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type UiTheme = "meow" | "scc" | "christmas";

const KEY = "l12-ui-theme";
const PICKED_KEY = "l12-ui-theme-picked";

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

/** December 1 through December 25, local time. The boot script in app/layout.tsx matches this. */
export function inSantaSeason(date: Date): boolean {
  return date.getMonth() === 11 && date.getDate() >= 1 && date.getDate() <= 25;
}

export function seasonalDefault(date: Date): UiTheme {
  return inSantaSeason(date) ? "christmas" : "meow";
}

function storedTheme(key: string): UiTheme | null {
  try {
    const raw = window.localStorage.getItem(key);
    return isTheme(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function resolveTheme(date = new Date()): UiTheme {
  const picked = storedTheme(PICKED_KEY);
  if (picked) return picked;
  // Production and Christmas were saved only by a choice. Meow was written automatically.
  const stored = storedTheme(KEY);
  if (stored === "scc" || stored === "christmas") return stored;
  return seasonalDefault(date);
}

function applyDom(next: UiTheme) {
  document.documentElement.setAttribute("data-theme", next);
  document.documentElement.style.removeProperty("color-scheme");
}

function persistPick(next: UiTheme) {
  try {
    window.localStorage.setItem(KEY, next);
    window.localStorage.setItem(PICKED_KEY, next);
  } catch {
    /* ignore */
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<UiTheme>("meow");

  useEffect(() => {
    const next = resolveTheme();
    setThemeState(next);
    applyDom(next);
  }, []);

  useEffect(() => {
    document.title = theme === "scc" ? "Libra" : "L12 App";
  }, [theme]);

  const setTheme = useCallback((next: UiTheme) => {
    setThemeState(next);
    applyDom(next);
    persistPick(next);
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
