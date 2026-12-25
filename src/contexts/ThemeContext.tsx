import React, { createContext, useContext, useEffect, useState } from 'react';

export type UiTheme = 'light' | 'dark';

const STORAGE_KEY = 'lb_ui_theme';
const REDUCED_MOTION_KEY = 'lb_reduced_motion';

interface ThemeContextValue {
  theme: UiTheme;
  isDark: boolean;
  setTheme: (next: UiTheme) => void;
  toggleTheme: () => void;
  reducedMotion: boolean;
  setReducedMotion: (next: boolean) => void;
  toggleReducedMotion: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  isDark: false,
  setTheme: () => undefined,
  toggleTheme: () => undefined,
  reducedMotion: false,
  setReducedMotion: () => undefined,
  toggleReducedMotion: () => undefined,
});

function readStoredTheme(): UiTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readStoredReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(REDUCED_MOTION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<UiTheme>(readStoredTheme);
  const [reducedMotion, setReducedMotionState] = useState<boolean>(readStoredReducedMotion);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('reduce-motion', reducedMotion);
    try {
      window.localStorage.setItem(REDUCED_MOTION_KEY, String(reducedMotion));
    } catch {
      // Ignore storage quota errors
    }
  }, [reducedMotion]);

  const setTheme = (next: UiTheme) => setThemeState(next);
  const toggleTheme = () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  const setReducedMotion = (next: boolean) => setReducedMotionState(next);
  const toggleReducedMotion = () => setReducedMotionState((prev) => !prev);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isDark: theme === 'dark',
        setTheme,
        toggleTheme,
        reducedMotion,
        setReducedMotion,
        toggleReducedMotion,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
