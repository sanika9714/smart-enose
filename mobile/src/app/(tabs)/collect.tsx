import {
  type Freshness,
  FRESHNESS,
  FRESHNESS_LABEL,
  type Fruit,
  FRUITS,
  formatDateTime,
  keys,
  POLL_MS,
  space,
  timeAgo,
} from '@enose/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, FlaskConical, Square } from 'lucide-react-native';
import { useState } from 'react';
import { Alert as RNAlert, View } from 'react-native';
import { Banner, Button, Card, Choice, Empty, Field, FormError, FreshnessBadge, Input, QueryView, Row, Screen, Text, errorMessage } from '../../components/ui';
import { api } from '../../lib/api';
import { useTheme } from '../../lib/theme';

/** Bench recording: start and stop labelled sessions next to the fruit. */
export default function Collect() {
  const { c } = useTheme();
  const qc = useQueryClient();
  const devices = useQuery({ queryKey: keys.devices, queryFn: api.devices });
  const sessions = useQuery({ queryKey: keys.sessions, queryFn: () => api.sessions(), refetchInterval: POLL_MS.live });
  const active = devices.data?.filter((d) => d.is_active) ?? [];
  const recording = sessions.data?.filter((s) => !s.ended_at) ?? [];
  const busy = new Set(recording.map((s) => s.device_id));

  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [fruit, setFruit] = useState<Fruit>('Orange');
  const [label, setLabel] = useState<Freshness>('Fresh');
  const [notes, setNotes] = useState('');
  const chosen = deviceId ?? active.find((d) => !busy.has(d.id))?.id ?? null;

  const start = useMutation({
    mutationFn: (device_id: number) => api.startSession({ device_id, fruit, label, notes: notes.trim() || null }),
    onSuccess: () => {
      setNotes('');
      setDeviceId(null);
      qc.invalidateQueries({ queryKey: keys.sessions });
    },
  });
  const stop = useMutation({
    mutationFn: api.stopSession,
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: keys.sessions });
      RNAlert.alert('Session stopped', `${s.reading_count} labelled readings saved from ${s.device_name}.`);
    },
    onError: (e) => RNAlert.alert("Couldn't stop", errorMessage(e)),
  });

  return (
    <Screen onRefresh={() => { devices.refetch(); sessions.refetch(); }} refreshing={sessions.isRefetching}>
      <Banner>
        Put fruit of a known state under a device, start a session with that label, and leave it 15–30 minutes. Every reading meanwhile is saved
        with the label, for retraining.
      </Banner>

      {recording.length > 0 && (
        <Card>
          <Text variant="heading">Recording now</Text>
          {recording.map((s) => (
            <Row key={s.id} between style={{ padding: space[3], borderRadius: 10, backgroundColor: c.surfaceAlt }}>
              <View style={{ flex: 1, gap: 4 }}>
                <Row>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.spoiled }} />
                  <Text variant="heading" style={{ fontSize: 15 }}>{s.device_name}</Text>
                  <FreshnessBadge value={s.label} />
                </Row>
                <Text variant="small">
                  {s.fruit} · {s.reading_count} readings · {timeAgo(s.started_at)}
                </Text>
              </View>
              <Button small variant="danger" title="Stop" icon={<Square size={13} color={c.spoiled} />} onPress={() => stop.mutate(s.id)} loading={stop.isPending && stop.variables === s.id} />
            </Row>
          ))}
        </Card>
      )}

      <QueryView query={devices}>
        {() =>
          active.length === 0 ? (
            <Card>
              <Empty title="No active devices" icon={<FlaskConical size={20} color={c.textFaint} />}>An admin adds devices on the web dashboard.</Empty>
            </Card>
          ) : (
            <Card>
              <Text variant="heading">Start a session</Text>
              <FormError error={start.error} />
              <Field label="Device">
                <Choice
                  value={chosen ?? -1}
                  onChange={(v) => setDeviceId(Number(v))}
                  options={active.map((d) => ({ value: d.id, label: busy.has(d.id) ? `${d.name} (recording)` : d.name, disabled: busy.has(d.id) }))}
                />
              </Field>
              <Field label="Fruit">
                <Choice value={fruit} onChange={setFruit} options={FRUITS.map((f) => ({ value: f, label: f }))} />
              </Field>
              <Field label="True state of the fruit" hint="Saved with every reading in the session.">
                <Choice value={label} onChange={setLabel} options={FRESHNESS.map((f) => ({ value: f, label: FRESHNESS_LABEL[f] }))} />
              </Field>
              <Field label="Notes" hint="Optional: batch, days since purchase, storage.">
                <Input value={notes} onChangeText={setNotes} multiline maxLength={2000} />
              </Field>
              <Button
                variant="primary"
                title="Start recording"
                icon={<CircleDot size={16} color={c.onAccent} />}
                onPress={() => chosen != null && start.mutate(chosen)}
                loading={start.isPending}
                disabled={chosen == null}
              />
            </Card>
          )
        }
      </QueryView>

      {(sessions.data?.filter((s) => s.ended_at).length ?? 0) > 0 && (
        <Card padded={false}>
          <View style={{ padding: space[4], paddingBottom: space[2] }}>
            <Text variant="heading">Past sessions</Text>
          </View>
          {sessions.data!.filter((s) => s.ended_at).slice(0, 15).map((s, i) => (
            <Row key={s.id} between style={{ paddingHorizontal: space[4], paddingVertical: space[3], borderTopWidth: i ? 1 : 0, borderTopColor: c.border }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontWeight: '600' }}>{s.device_name}</Text>
                <Text variant="small">{formatDateTime(s.started_at)} · {s.fruit} · {s.reading_count} readings</Text>
              </View>
              <FreshnessBadge value={s.label} />
            </Row>
          ))}
        </Card>
      )}
    </Screen>
  );
}
