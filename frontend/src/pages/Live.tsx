import {
  days,
  formatTime,
  freshnessColors,
  FRESHNESS_LABEL,
  keys,
  num,
  pct,
  POLL_MS,
  shelfRange,
  timeAgo,
  ppm,
  capPpm,
} from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { Activity, CircleDot } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ClimateChart, GasChart } from '../components/charts';
import { NewBatchButton } from '../components/NewBatch';
import {
  Banner,
  Card,
  Empty,
  FreshnessBadge,
  Metric,
  OnlineBadge,
  PageHeader,
  ProbabilityBar,
  QueryView,
} from '../components/ui';
import { api } from '../lib/api';
import { useTheme } from '../lib/theme';

export function Live() {
  const [params, setParams] = useSearchParams();
  const devices = useQuery({ queryKey: keys.devices, queryFn: api.devices });
  const active = devices.data?.filter((d) => d.is_active) ?? [];
  const deviceId = Number(params.get('device')) || active[0]?.id;

  return (
    <>
      <PageHeader
        title="Live monitor"
        description="The latest readings from one device, refreshed every 5 seconds."
        actions={
          active.length > 0 && (
            <select
              className="select"
              aria-label="Device"
              style={{ width: 220 }}
              value={deviceId ?? ''}
              onChange={(e) => setParams({ device: e.target.value })}
            >
              {active.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )
        }
      />
      <QueryView
        query={devices}
        empty={() => active.length === 0}
        emptyView={
          <div className="card">
            <Empty icon={<Activity size={20} />} title="No active devices">
              Add or enable a device on the <Link to="/app/devices">Devices</Link> page.
            </Empty>
          </div>
        }
      >
        {() => (deviceId ? <DeviceLive deviceId={deviceId} /> : null)}
      </QueryView>
    </>
  );
}

function DeviceLive({ deviceId }: { deviceId: number }) {
  const { palette } = useTheme();
  const latest = useQuery({
    queryKey: keys.latest(deviceId),
    queryFn: () => api.latest(deviceId),
    refetchInterval: POLL_MS.live,
  });
  const filters = { device_id: deviceId, limit: 120 };
  const recent = useQuery({
    queryKey: keys.readings(filters),
    queryFn: () => api.readings(filters),
    refetchInterval: POLL_MS.live,
  });

  const series = useMemo(
    () =>
      (recent.data?.items ?? [])
        .slice()
        .reverse()
        .map((r) => ({ t: r.recorded_at, mq135: capPpm(r.mq135_ppm, 'mq135'), mq4: capPpm(r.mq4_ppm, 'mq4'), temp: r.temperature_c, hum: r.humidity_pct })),
    [recent.data],
  );

  return (
    <QueryView query={latest}>
      {(list) => {
        const l = list[0];
        if (!l) return <Empty title="Device not found" />;
        const { device, reading, advice } = l;
        const p = reading?.prediction;
        const c = freshnessColors(palette, p?.freshness);
        return (
          <div className="stack-lg">
            <div className="row wrap" style={{ gap: 12 }}>
              <OnlineBadge online={device.online} />
              <span className="muted">
                Last reading {timeAgo(reading?.recorded_at)} · {device.fruit}
                {device.location ? ` · ${device.location}` : ''}
                {device.batch_started_at ? ` · batch since ${timeAgo(device.batch_started_at)}` : ''}
              </span>
              {reading?.session_id && (
                <span className="badge" style={{ color: palette.spoiled, background: palette.spoiledSoft }}>
                  <CircleDot size={12} /> Recording as {reading.label}
                </span>
              )}
              <span style={{ marginLeft: 'auto' }}>
                <NewBatchButton device={device} />
              </span>
            </div>

            {!reading ? (
              <div className="card">
                <Empty title="Waiting for the first reading">
                  Flash the firmware with this device's key and power it on.
                </Empty>
              </div>
            ) : !p ? (
              <>
                <Banner tone="warn">
                  The latest reading wasn't scored: it arrived while the server had no model loaded. Sensor values are still recorded.
                </Banner>
                <div className="metric-row">
                  <Metric label="MQ-135" value={ppm(reading.mq135_ppm, 'mq135')} unit="ppm" />
                  <Metric label="MQ-4" value={ppm(reading.mq4_ppm, 'mq4')} unit="ppm" />
                  <Metric label="Temperature" value={num(reading.temperature_c)} unit="°C" />
                  <Metric label="Humidity" value={num(reading.humidity_pct, 0)} unit="%" />
                  <Metric label="Gas trigger" value={reading.gas_trigger ? 'On' : 'Off'} />
                </div>
              </>
            ) : (
              <>
                {!device.online && (
                  <Banner tone="warn">This device is offline, so the verdict below may be out of date.</Banner>
                )}
                <div className="grid grid-2">
                  <section className="card big-verdict" style={{ background: c.bg }}>
                    <ConfidenceRing value={p.confidence} color={c.fg} track={palette.border} />
                    <div className="stack" style={{ gap: 6 }}>
                      <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>
                        Current verdict
                      </span>
                      <h2 style={{ color: c.fg }}>{FRESHNESS_LABEL[p.freshness]}</h2>
                      <p>{advice}</p>
                    </div>
                  </section>
                  <Card title="Shelf life" description={`Likely range ${shelfRange(p.shelf_life_low, p.shelf_life_high)}`}>
                    <div className="stack">
                      <div className="stat-value">{days(p.shelf_life_days)}</div>
                      <ProbabilityBar p={p} />
                      {p.raw_freshness !== p.freshness && (
                        <span className="muted" style={{ fontSize: 13 }}>
                          The latest single reading said {FRESHNESS_LABEL[p.raw_freshness]}; the verdict is smoothed over recent readings.
                        </span>
                      )}
                      {p.out_of_range && (
                        <Banner tone="warn">These values are outside what the model was trained on. Treat the verdict with care.</Banner>
                      )}
                    </div>
                  </Card>
                </div>

                <div className="metric-row">
                  <Metric label="MQ-135" value={ppm(reading.mq135_ppm, 'mq135')} unit="ppm" />
                  <Metric label="MQ-4" value={ppm(reading.mq4_ppm, 'mq4')} unit="ppm" />
                  <Metric label="Temperature" value={num(reading.temperature_c)} unit="°C" />
                  <Metric label="Humidity" value={num(reading.humidity_pct, 0)} unit="%" />
                  <Metric label="Gas trigger" value={reading.gas_trigger ? 'On' : 'Off'} />
                  <Metric label="Confidence" value={pct(p.confidence)} />
                </div>
              </>
            )}

            <div className="grid grid-2">
              <Card title="Gas sensors" description="Last 120 readings">
                {series.length ? <GasChart data={series} mode="second" /> : <Empty title="No readings yet" />}
              </Card>
              <Card title="Temperature and humidity" description="Last 120 readings">
                {series.length ? <ClimateChart data={series} mode="second" /> : <Empty title="No readings yet" />}
              </Card>
            </div>

            <Card title="Recent readings" flush>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Verdict</th>
                      <th className="num">Confidence</th>
                      <th className="num">MQ-135 ppm</th>
                      <th className="num">MQ-4 ppm</th>
                      <th className="num">°C</th>
                      <th className="num">RH %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(recent.data?.items ?? []).slice(0, 15).map((r) => (
                      <tr key={r.id}>
                        <td className="mono">{formatTime(r.recorded_at)}</td>
                        <td>
                          <FreshnessBadge value={r.prediction?.freshness} />
                        </td>
                        <td className="num mono">{pct(r.prediction?.confidence)}</td>
                        <td className="num mono">{ppm(r.mq135_ppm, 'mq135')}</td>
                        <td className="num mono">{ppm(r.mq4_ppm, 'mq4')}</td>
                        <td className="num mono">{num(r.temperature_c)}</td>
                        <td className="num mono">{num(r.humidity_pct, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        );
      }}
    </QueryView>
  );
}

function ConfidenceRing({ value, color, track }: { value: number; color: string; track: string }) {
  const r = 38;
  const c = 2 * Math.PI * r;
  return (
    <svg className="ring" viewBox="0 0 88 88" role="img" aria-label={`${pct(value)} confidence`}>
      <circle cx="44" cy="44" r={r} fill="none" stroke={track} strokeWidth="7" />
      <circle
        cx="44"
        cy="44"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${c * value} ${c}`}
        transform="rotate(-90 44 44)"
      />
      <text x="44" y="49" textAnchor="middle" fontSize="16" fontWeight="700" fill={color} fontFamily="var(--font-mono)">
        {pct(value)}
      </text>
    </svg>
  );
}
