import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";

export type ThemeMode = "light" | "gray" | "dark";
export type AccentId = "blue" | "gray" | "violet" | "emerald" | "rose" | "amber";

export const ACCENTS: { id: AccentId; label: string; swatch: string }[] = [
  { id: "blue", label: "Blue", swatch: "#2563eb" },
  { id: "gray", label: "Gray", swatch: "#52525b" },
  { id: "violet", label: "Violet", swatch: "#7c3aed" },
  { id: "emerald", label: "Emerald", swatch: "#059669" },
  { id: "rose", label: "Rose", swatch: "#e11d48" },
  { id: "amber", label: "Amber", swatch: "#d97706" },
];

export const MODES: { id: ThemeMode; label: string }[] = [
  { id: "light", label: "Light" },
  { id: "gray", label: "Gray" },
  { id: "dark", label: "Dark" },
];

const STORAGE_KEY = "itadhesive-theme";

interface ThemeState {
  mode: ThemeMode;
  accent: AccentId;
  setMode: (m: ThemeMode) => void;
  setAccent: (a: AccentId) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

function readStored(): { mode: ThemeMode; accent: AccentId } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // v1 records auto-persisted the old light default on first visit —
      // flip those to dark once. Records with `v: 2` are deliberate choices.
      if (parsed && typeof parsed === "object" && parsed.v === undefined && parsed.mode === "light") {
        return { mode: "dark", accent: parsed.accent || "blue" };
      }
      if (["light", "gray", "dark"].includes(parsed.mode)) return parsed;
    }
  } catch {
    /* ignore */
  }
  return { mode: "dark", accent: "blue" };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [{ mode, accent }, setState] = useState(readStored);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.mode = mode;
    root.dataset.accent = accent;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 2, mode, accent }));
  }, [mode, accent]);

  const setMode = useCallback((m: ThemeMode) => setState((s) => ({ ...s, mode: m })), []);
  const setAccent = useCallback((a: AccentId) => setState((s) => ({ ...s, accent: a })), []);

  return (
    <ThemeContext.Provider value={{ mode, accent, setMode, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
