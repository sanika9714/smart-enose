import { type Palette, dark, light } from '@enose/shared';
import * as SecureStore from 'expo-secure-store';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';

export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'enose.theme';

interface ThemeState {
  mode: ThemeMode;
  scheme: 'light' | 'dark';
  c: Palette;
  setMode: (m: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    SecureStore.getItemAsync(KEY).then((v) => v && setModeState(v as ThemeMode));
  }, []);

  const scheme = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
  const value = useMemo(
    () => ({
      mode,
      scheme,
      c: scheme === 'dark' ? dark : light,
      setMode: (m: ThemeMode) => {
        setModeState(m);
        if (Platform.OS !== 'web') SecureStore.setItemAsync(KEY, m);
      },
    }),
    [mode, scheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
