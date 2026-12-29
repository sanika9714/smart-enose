import { type Palette, cssVars, dark, light } from '@enose/shared';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
const KEY = 'enose.theme';

interface ThemeState {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  palette: Palette;
  setMode: (m: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(
    () => (localStorage.getItem(KEY) as ThemeMode) || 'system',
  );
  const [systemDark, setSystemDark] = useState(() => media().matches);

  useEffect(() => {
    const m = media();
    const fn = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, []);

  const resolved = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
  const palette = resolved === 'dark' ? dark : light;

  useEffect(() => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(cssVars(palette))) root.style.setProperty(k, v);
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
  }, [palette, resolved]);

  const value = useMemo(
    () => ({
      mode,
      resolved,
      palette,
      setMode: (m: ThemeMode) => {
        localStorage.setItem(KEY, m);
        setModeState(m);
      },
    }),
    [mode, resolved, palette],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
