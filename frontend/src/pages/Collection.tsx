import {
  type CollectionSession,
  type Freshness,
  FRESHNESS,
  FRESHNESS_LABEL,
  type Fruit,
  FRUITS,
  formatDateTime,
  keys,
  POLL_MS,
  timeAgo,
} from '@enose/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, Download, FlaskConical, Square } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Banner, Button, Card, Empty, Field, FormError, FreshnessBadge, PageHeader, QueryView, errorMessage, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useTheme } from '../lib/theme';

export function Collection() {
  const qc = useQueryClient();
  const toast = useToast();
  const devices = useQuery({ queryKey: keys.devices, queryFn: api.devices });
  const sessions = useQuery({ queryKey: keys.sessions, queryFn: () => api.sessions(), refetchInterval: POLL_MS.live });
  const activeDevices = devices.data?.filter((d) => d.is_active) ?? [];
  const recording = sessions.data?.filter((s) => !s.ended_at) ?? [];

  const [deviceId, setDeviceId] = useState<number | ''>('');
  const [fruit, setFruit] = useState<Fruit>('Orange');
  const [label, setLabel] = useState<Freshness>('Fresh');
  const [notes, setNotes] = useState('');

  const start = useMutation({
    mutationFn: (device_id: number) => api.startSession({ device_id, fruit, label, notes: notes.trim() || null }),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: keys.sessions });
      setNotes('');
      toast(`Recording ${s.device_name} as ${FRESHNESS_LABEL[s.label]}`);
    },
  });
  const stop = useMutation({
    mutationFn: api.stopSession,
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: keys.sessions });
      toast(`Stopped. ${s.reading_count} readings saved.`);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const busyIds = new Set(recording.map((s) => s.device_id));
  const chosen = deviceId || activeDevices.find((d) => !busyIds.has(d.id))?.id || '';

  function submit(e: FormEvent) {
    e.preventDefault();
    if (chosen) start.mutate(Number(chosen));
  }

  async function exportLabelled() {
    try {
      const blob = await api.exportCsv({ labelled: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `enose-labelled-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  }

  return (
    <>
      <PageHeader
        title="Data collection"
        description="Record labelled readings from real fruit so the model can be retrained on them."
        actions={
          <Button onClick={exportLabelled}>
            <Download size={15} /> Export labelled CSV
          </Button>
        }
      />
      <Banner>
        Put fruit of a known state under a device, start a session with that label, and let it run for 15–30
        minutes. Every reading the device sends meanwhile is saved with the label. Retrain with{' '}
        <code className="mono">python -m training.train --real export.csv</code>.
      </Banner>

      <div className="grid grid-2">
        <Card title="Start a session">
          {activeDevices.length === 0 ? (
            <Empty icon={<FlaskConical size={20} />} title="No active devices" />
          ) : (
            <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
              <FormError error={start.error} />
              <div className="form-grid">
                <Field label="Device" htmlFor="c-device">
                  <select id="c-device" className="select" value={chosen} onChange={(e) => setDeviceId(Number(e.target.value))}>
                    {activeDevices.map((d) => (
                      <option key={d.id} value={d.id} disabled={busyIds.has(d.id)}>
                        {d.name}
                        {busyIds.has(d.id) ? ' (recording)' : ''}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Fruit" htmlFor="c-fruit">
                  <select id="c-fruit" className="select" value={fruit} onChange={(e) => setFruit(e.target.value as Fruit)}>
                    {FRUITS.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="True state of the fruit" htmlFor="c-label" hint="This label is saved with every reading in the session.">
                <select id="c-label" className="select" value={label} onChange={(e) => setLabel(e.target.value as Freshness)}>
                  {FRESHNESS.map((f) => (
                    <option key={f} value={f}>
                      {FRESHNESS_LABEL[f]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Notes" htmlFor="c-notes" hint="Optional: batch, days since purchase, storage.">
                <textarea id="c-notes" className="textarea" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              <Button type="submit" variant="primary" loading={start.isPending} disabled={!chosen}>
                <CircleDot size={15} /> Start recording
              </Button>
            </form>
          )}
        </Card>

        <Card title="Recording now" description={recording.length ? `${recording.length} active` : undefined}>
          {recording.length === 0 ? (
            <Empty title="Nothing is recording">Start a session to begin collecting labelled readings.</Empty>
          ) : (
            <div className="stack">
              {recording.map((s) => (
                <ActiveSession key={s.id} s={s} onStop={() => stop.mutate(s.id)} stopping={stop.isPending && stop.variables === s.id} />
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card title="All sessions" flush>
        <QueryView
          query={sessions}
          empty={(s) => s.length === 0}
          emptyView={<Empty title="No sessions yet" />}
        >
          {(list) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Started</th>
                    <th>Device</th>
                    <th>Fruit</th>
                    <th>Label</th>
                    <th className="num">Readings</th>
                    <th>Status</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((s) => (
                    <tr key={s.id}>
                      <td>{formatDateTime(s.started_at)}</td>
                      <td>{s.device_name}</td>
                      <td>{s.fruit}</td>
                      <td>
                        <FreshnessBadge value={s.label} />
                      </td>
                      <td className="num mono">{s.reading_count}</td>
                      <td className="muted">{s.ended_at ? `Ended ${timeAgo(s.ended_at)}` : 'Recording'}</td>
                      <td className="muted" style={{ maxWidth: 260 }}>{s.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryView>
      </Card>
    </>
  );
}

function ActiveSession({ s, onStop, stopping }: { s: CollectionSession; onStop: () => void; stopping: boolean }) {
  const { palette } = useTheme();
  return (
    <div className="row-between" style={{ padding: 12, borderRadius: 10, background: palette.surfaceAlt }}>
      <div className="stack" style={{ gap: 4 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="dot dot-live" style={{ color: palette.spoiled }} />
          <strong>{s.device_name}</strong>
          <FreshnessBadge value={s.label} />
        </div>
        <span className="muted" style={{ fontSize: 13 }}>
          {s.fruit} · {s.reading_count} readings · started {timeAgo(s.started_at)}
        </span>
      </div>
      <Button variant="danger" size="sm" onClick={onStop} loading={stopping}>
        <Square size={13} /> Stop
      </Button>
    </div>
  );
}
