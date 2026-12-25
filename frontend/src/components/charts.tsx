import { type TimeBucket, parseDate } from '@enose/shared';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../lib/theme';

function useAxis() {
  const { palette } = useTheme();
  const tick = { fill: palette.textMuted, fontSize: 12 };
  return {
    palette,
    grid: <CartesianGrid stroke={palette.chart.grid} vertical={false} />,
    tooltip: {
      contentStyle: {
        background: palette.surface,
        border: `1px solid ${palette.border}`,
        borderRadius: 10,
        fontSize: 13,
        color: palette.text,
      },
      labelStyle: { color: palette.textMuted, marginBottom: 4 },
    },
    tick,
  };
}

export function timeLabel(iso: string, mode: 'hour' | 'day' | 'second') {
  const d = parseDate(iso);
  if (!d) return '';
  if (mode === 'day') return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  if (mode === 'second')
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return d.toLocaleString(undefined, { day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface Point {
  t: string;
  [k: string]: number | string | null;
}

/** Gas readings over time: MQ-135 and MQ-4 in ppm. */
export function GasChart({ data, mode, small }: { data: Point[]; mode: 'hour' | 'day' | 'second'; small?: boolean }) {
  const { palette, grid, tooltip, tick } = useAxis();
  return (
    <div className={`chart-box ${small ? 'chart-box-sm' : ''}`}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          {grid}
          <XAxis dataKey="t" tickFormatter={(v) => timeLabel(v, mode)} tick={tick} minTickGap={40} axisLine={false} tickLine={false} />
          <YAxis tick={tick} axisLine={false} tickLine={false} />
          <Tooltip {...tooltip} labelFormatter={(v) => timeLabel(String(v), mode)} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="mq135" name="MQ-135 (ppm)" stroke={palette.chart.mq135} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          <Line type="monotone" dataKey="mq4" name="MQ-4 (ppm)" stroke={palette.chart.mq4} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ClimateChart({ data, mode }: { data: Point[]; mode: 'hour' | 'day' | 'second' }) {
  const { palette, grid, tooltip, tick } = useAxis();
  return (
    <div className="chart-box chart-box-sm">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          {grid}
          <XAxis dataKey="t" tickFormatter={(v) => timeLabel(v, mode)} tick={tick} minTickGap={40} axisLine={false} tickLine={false} />
          <YAxis tick={tick} axisLine={false} tickLine={false} />
          <Tooltip {...tooltip} labelFormatter={(v) => timeLabel(String(v), mode)} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="temp" name="Temperature (°C)" stroke={palette.chart.temperature} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          <Line type="monotone" dataKey="hum" name="Humidity (%)" stroke={palette.chart.humidity} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Stacked count of verdicts per bucket. */
export function VerdictChart({ data, mode }: { data: TimeBucket[]; mode: 'hour' | 'day' }) {
  const { palette, grid, tooltip, tick } = useAxis();
  return (
    <div className="chart-box">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          {grid}
          <XAxis dataKey="start" tickFormatter={(v) => timeLabel(v, mode)} tick={tick} minTickGap={40} axisLine={false} tickLine={false} />
          <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip {...tooltip} labelFormatter={(v) => timeLabel(String(v), mode)} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" stackId="1" dataKey="fresh" name="Fresh" stroke={palette.fresh} fill={palette.fresh} fillOpacity={0.25} isAnimationActive={false} />
          <Area type="monotone" stackId="1" dataKey="medium" name="Ageing" stroke={palette.medium} fill={palette.medium} fillOpacity={0.25} isAnimationActive={false} />
          <Area type="monotone" stackId="1" dataKey="spoiled" name="Spoiled" stroke={palette.spoiled} fill={palette.spoiled} fillOpacity={0.25} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HBarChart({ data, color }: { data: { name: string; value: number }[]; color?: string }) {
  const { palette, tooltip, tick } = useAxis();
  return (
    <div className="chart-box" style={{ height: Math.max(160, data.length * 36) }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" width={170} tick={tick} axisLine={false} tickLine={false} />
          <Tooltip {...tooltip} cursor={{ fill: palette.surfaceAlt }} formatter={(v) => Number(v).toFixed(3)} />
          <Bar dataKey="value" name="Importance" fill={color ?? palette.accent} radius={[0, 4, 4, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
