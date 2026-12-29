// Design tokens shared by the web dashboard and the mobile app.
// Look: a light "lab instrument" surface with a citrus-orange accent, plus dark mode.
// Green / amber / red are reserved for Fresh / Medium / Spoiled; nothing else uses them.

import type { Freshness } from './types';

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  /** Fill for primary buttons and the active nav item. White text sits on it. */
  accent: string;
  accentHover: string;
  /** Orange that reads as text on `surface` (links, figures). */
  accentText: string;
  accentSoft: string;
  onAccent: string;
  info: string;
  infoSoft: string;
  fresh: string;
  freshSoft: string;
  medium: string;
  mediumSoft: string;
  spoiled: string;
  spoiledSoft: string;
  /** Chart series for the two gas sensors and the climate values. */
  chart: { mq135: string; mq4: string; temperature: string; humidity: string; grid: string };
  overlay: string;
}

export const light: Palette = {
  bg: '#F6F5F2',
  surface: '#FFFFFF',
  surfaceAlt: '#F0EEE9',
  border: '#E3E0D9',
  borderStrong: '#CFCBC2',
  text: '#1B1A18',
  textMuted: '#625F59',
  textFaint: '#8E8A83',
  accent: '#D9620B',
  accentHover: '#BF5508',
  accentText: '#B04F06',
  accentSoft: '#FCEBDC',
  onAccent: '#FFFFFF',
  info: '#2B64C9',
  infoSoft: '#E4EDFB',
  fresh: '#1E8A4C',
  freshSoft: '#E2F4E8',
  medium: '#A86F00',
  mediumSoft: '#FBF0D4',
  spoiled: '#C8372A',
  spoiledSoft: '#FBE3E0',
  chart: {
    mq135: '#D9620B',
    mq4: '#2B64C9',
    temperature: '#8B5CF6',
    humidity: '#0E9AA7',
    grid: '#ECE9E3',
  },
  overlay: 'rgba(20, 18, 15, 0.45)',
};

export const dark: Palette = {
  bg: '#0F1113',
  surface: '#171A1D',
  surfaceAlt: '#1F2327',
  border: '#2A2F34',
  borderStrong: '#3A4047',
  text: '#ECEAE6',
  textMuted: '#A3A7AC',
  textFaint: '#767B81',
  accent: '#F07A1E',
  accentHover: '#FF8E38',
  accentText: '#FF9A4D',
  accentSoft: '#3A2414',
  onAccent: '#1A0E04',
  info: '#6EA2FF',
  infoSoft: '#16243D',
  fresh: '#45C97E',
  freshSoft: '#12301F',
  medium: '#F2B632',
  mediumSoft: '#342810',
  spoiled: '#F26B5E',
  spoiledSoft: '#3A1916',
  chart: {
    mq135: '#F07A1E',
    mq4: '#6EA2FF',
    temperature: '#A78BFA',
    humidity: '#2CC5CF',
    grid: '#24282C',
  },
  overlay: 'rgba(0, 0, 0, 0.6)',
};

/** 4-point spacing scale. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;

export const radius = { sm: 6, md: 10, lg: 14, pill: 999 } as const;

export const font = {
  size: { xs: 12, sm: 13, md: 14, lg: 16, xl: 18, '2xl': 22, '3xl': 28, '4xl': 36 },
  weight: { regular: '400', medium: '500', semibold: '600', bold: '700' },
  family: {
    sans: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
} as const;

export const breakpoints = { sm: 640, md: 900, lg: 1200 } as const;

export function freshnessColors(p: Palette, f: Freshness | null | undefined) {
  switch (f) {
    case 'Fresh':
      return { fg: p.fresh, bg: p.freshSoft };
    case 'Medium':
      return { fg: p.medium, bg: p.mediumSoft };
    case 'Spoiled':
      return { fg: p.spoiled, bg: p.spoiledSoft };
    default:
      return { fg: p.textMuted, bg: p.surfaceAlt };
  }
}

export function severityColors(p: Palette, severity: string) {
  if (severity === 'critical') return { fg: p.spoiled, bg: p.spoiledSoft };
  if (severity === 'warning') return { fg: p.medium, bg: p.mediumSoft };
  return { fg: p.info, bg: p.infoSoft };
}

/** Write a palette as CSS custom properties (--c-bg, --c-chart-mq135, …). */
export function cssVars(p: Palette): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) {
    const name = k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    if (typeof v === 'string') out[`--c-${name}`] = v;
    else for (const [ck, cv] of Object.entries(v)) out[`--c-chart-${ck}`] = cv as string;
  }
  return out;
}
