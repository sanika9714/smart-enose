import { capPpm, FRESHNESS, FRESHNESS_LABEL, isoDaysAgo, keys, num, pct } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ClimateChart, GasChart, VerdictChart } from '../components/charts';
import { Button, Card, Empty, FreshnessBadge, PageHeader, QueryView, Segmented, Stat, errorMessage, useToast } from '../components/ui';
import { api } from '../lib/api';

type Range = '1' | '7' | '30';

export function Analytics() {
  const toast = useToast();
  const [range, setRange] = useState<Range>('7');
  const [deviceId, setDeviceId] = useState<number | undefined>();
  const [exporting, setExporting] = useState(false);
  const devices = useQuery({ queryKey: keys.devices, queryFn: api.devices });

  // Rounded to the minute so the query key stays stable between renders.
  const from = useMemo(() => isoDaysAgo(Number(range)).slice(0, 16), [range]);
  const bucket = range === '1' ? 'hour' : range === '7' ? 'hour' : 'day';
  const q = { device_id: deviceId, from, bucket } as const;
  const summary = useQuery({ queryKey: keys.summary(q), queryFn: () => api.summary(q) });
  const series = useQuery({ queryKey: keys.timeseries(q), queryFn: () => api.timeseries(q) });

  const points = useMemo(
    () => (series.data ?? []).map((b) => ({ t: b.start, mq135: capPpm(b.mq135_ppm, 'mq135'), mq4: capPpm(b.mq4_ppm, 'mq4'), temp: b.temperature_c, hum: b.humidity_pct })),
    [series.data],
  );

  async function exportCsv() {
    setExporting(true);
    try {
      const blob = await api.exportCsv({ device_id: deviceId, from });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `enose-readings-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Verdicts and sensor trends over time."
        actions={
          <>
            <select
              className="select"
              aria-label="Device"
              style={{ width: 200 }}
              value={deviceId ?? ''}
              onChange={(e) => setDeviceId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">All devices</option>
              {devices.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <Segmented
              label="Time range"
              value={range}
              onChange={setRange}
              options={[
                { value: '1', label: '24 h' },
                { value: '7', label: '7 days' },
                { value: '30', label: '30 days' },
              ]}
            />
            <Button onClick={exportCsv} loading={exporting}>
              <Download size={15} /> Export CSV
            </Button>
          </>
        }
      />
      <QueryView
        query={summary}
        empty={(s) => s.total === 0}
        emptyView={
          <div className="card">
            <Empty icon={<BarChart3 size={20} />} title="No readings in this range">
              Pick a longer range or another device.
            </Empty>
          </div>
        }
      >
        {(s) => (
          <>
            <div className="grid grid-stats">
              <Stat label="Readings" value={s.total.toLocaleString()} />
              <Stat label="Average confidence" value={pct(s.average_confidence)} />
              {FRESHNESS.map((f) => (
                <Stat
                  key={f}
                  label={FRESHNESS_LABEL[f]}
                  value={s.by_class[f].count.toLocaleString()}
                  sub={pct(s.by_class[f].count / s.total)}
                />
              ))}
            </div>
            <Card title="Verdicts over time" description={bucket === 'day' ? 'Readings per day' : 'Readings per hour'}>
              {series.data?.length ? <VerdictChart data={series.data} mode={bucket} /> : <Empty title="No data" />}
            </Card>
            <div className="grid grid-2">
              <Card title="Gas sensors" description="Average per bucket">
                <GasChart data={points} mode={bucket} />
              </Card>
              <Card title="Temperature and humidity" description="Average per bucket">
                <ClimateChart data={points} mode={bucket} />
              </Card>
            </div>
            <Card title="Averages by verdict" flush>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Verdict</th>
                      <th className="num">Readings</th>
                      <th className="num">MQ-135 ppm</th>
                      <th className="num">MQ-4 ppm</th>
                      <th className="num">°C</th>
                      <th className="num">RH %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {FRESHNESS.map((f) => {
                      const c = s.by_class[f];
                      return (
                        <tr key={f}>
                          <td>
                            <FreshnessBadge value={f} />
                          </td>
                          <td className="num mono">{c.count.toLocaleString()}</td>
                          <td className="num mono">{num(c.mq135_ppm, 0)}</td>
                          <td className="num mono">{num(c.mq4_ppm, 0)}</td>
                          <td className="num mono">{num(c.temperature_c)}</td>
                          <td className="num mono">{num(c.humidity_pct, 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </QueryView>
    </>
  );
}
