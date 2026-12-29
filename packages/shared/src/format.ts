import type { Freshness } from './types';

/** The backend stores UTC; SQLite drops the zone, so a bare timestamp is read as UTC. */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(s);
  const d = new Date(hasZone ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function timeAgo(s: string | null | undefined, now = Date.now()): string {
  const d = parseDate(s);
  if (!d) return 'never';
  const sec = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec} s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return `${days} d ago`;
}

export function formatDateTime(s: string | null | undefined): string {
  const d = parseDate(s);
  if (!d) return '—';
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTime(s: string | null | undefined): string {
  const d = parseDate(s);
  if (!d) return '—';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDate(s: string | null | undefined): string {
  const d = parseDate(s);
  if (!d) return '—';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v == null ? '—' : `${(v * 100).toFixed(digits)}%`;
}

export function num(v: number | null | undefined, digits = 1): string {
  return v == null ? '—' : v.toFixed(digits);
}

export function days(v: number | null | undefined): string {
  if (v == null) return '—';
  if (v < 1) return '< 1 day';
  const r = Math.round(v);
  return `${r} day${r === 1 ? '' : 's'}`;
}

export function shelfRange(low: number, high: number): string {
  return `${Math.round(low)}–${Math.round(high)} days`;
}

export const FRESHNESS_LABEL: Record<Freshness, string> = {
  Fresh: 'Fresh',
  Medium: 'Ageing',
  Spoiled: 'Spoiled',
};

export function alertKindLabel(kind: string): string {
  if (kind === 'spoiled') return 'Spoilage detected';
  if (kind === 'sensor_fault') return 'Sensor disconnected';
  if (kind === 'sensor_saturated') return 'Sensor saturated';
  if (kind === 'medium') return 'Fruit ageing';
  return kind.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function featureLabel(f: string): string {
  const map: Record<string, string> = {
    log_ratio_mq135: 'MQ-135 response',
    log_ratio_mq4: 'MQ-4 response',
    log_ratio_diff: 'Sensor contrast',
    gas_trigger: 'Gas trigger',
    temperature_c: 'Temperature',
    humidity_pct: 'Humidity',
    abs_humidity_gm3: 'Absolute humidity',
    fruit_lemon: 'Fruit: lemon',
    fruit_sweet_lime: 'Fruit: sweet lime',
    trend_mq135_per_day: 'MQ-135 trend per day',
    trend_mq4_per_day: 'MQ-4 trend per day',
  };
  return map[f] ?? f.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function isoDaysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

/** The backend caps ppm estimates at each sensor's datasheet range. A value at the cap
 * means "at least this much" (usually a saturated ADC), so show it as ≥. */
export const PPM_CAP = { mq135: 1000, mq4: 10000 } as const;

export function ppm(v: number | null | undefined, sensor: keyof typeof PPM_CAP): string {
  if (v == null) return '—';
  return v >= PPM_CAP[sensor] ? `≥${PPM_CAP[sensor]}` : v.toFixed(0);
}

export const isSensorAlert = (kind: string) => kind === 'sensor_fault' || kind === 'sensor_saturated';

/** For charts: clamp to the cap so old or saturated rows don't stretch the axis. */
export function capPpm(v: number | null, sensor: keyof typeof PPM_CAP): number | null {
  return v == null ? null : Math.min(v, PPM_CAP[sensor]);
}
