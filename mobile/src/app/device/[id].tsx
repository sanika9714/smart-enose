import {
  days,
  formatTime,
  freshnessColors,
  FRESHNESS_LABEL,
  keys,
  num,
  pct,
  POLL_MS,
  radius,
  shelfRange,
  space,
  timeAgo,
  ppm,
  capPpm,
} from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import {
  Banner,
  Card,
  Empty,
  FreshnessBadge,
  Metric,
  Metrics,
  OnlineBadge,
  ProbabilityBar,
  QueryView,
  Row,
  Screen,
  Text,
} from '../../components/ui';
import { NewBatch } from '../../components/NewBatch';
import { api } from '../../lib/api';
import { useTheme } from '../../lib/theme';

export default function DeviceLive() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const deviceId = Number(id);
  const { c } = useTheme();
  const latest = useQuery({ queryKey: keys.latest(deviceId), queryFn: () => api.latest(deviceId), refetchInterval: POLL_MS.live });
  const filters = { device_id: deviceId, limit: 60 };
  const recent = useQuery({ queryKey: keys.readings(filters), queryFn: () => api.readings(filters), refetchInterval: POLL_MS.live });
  const items = recent.data?.items ?? [];

  return (
    <Screen onRefresh={() => { latest.refetch(); recent.refetch(); }} refreshing={latest.isRefetching}>
      <QueryView query={latest}>
        {(list) => {
          const l = list[0];
          if (!l) return <Empty title="Device not found" />;
          const { device, reading, advice } = l;
          const p = reading?.prediction;
          const col = freshnessColors(c, p?.freshness);
          return (
            <>
              <Stack.Screen options={{ title: device.name }} />
              <Row style={{ flexWrap: 'wrap' }}>
                <OnlineBadge online={device.online} />
                <Text variant="muted">Last reading {timeAgo(reading?.recorded_at)}</Text>
              </Row>
              {device.batch_started_at ? <Text variant="small">Batch since {timeAgo(device.batch_started_at)} · {device.fruit}</Text> : null}
              {reading?.session_id ? <Banner>Recording as {reading.label} for retraining.</Banner> : null}

              {!reading ? (
                <Card>
                  <Empty title="Waiting for the first reading">Flash the firmware with this device's key and power it on.</Empty>
                </Card>
              ) : !p ? (
                <Banner tone="warn">The latest reading wasn't scored: it arrived while the server had no model loaded. Sensor values are still recorded.</Banner>
              ) : (
                <>
                  {!device.online && <Banner tone="warn">This device is offline, so the verdict may be out of date.</Banner>}
                  <View style={{ backgroundColor: col.bg, borderRadius: radius.lg, padding: space[5], gap: space[2] }}>
                    <Text variant="label">Current verdict · {pct(p.confidence)} confidence</Text>
                    <Text variant="title" style={{ color: col.fg, fontSize: 36 }}>{FRESHNESS_LABEL[p.freshness]}</Text>
                    {advice ? <Text>{advice}</Text> : null}
                  </View>
                  <Card>
                    <Row between>
                      <Text variant="heading">Shelf life</Text>
                      <Text variant="small">Range {shelfRange(p.shelf_life_low, p.shelf_life_high)}</Text>
                    </Row>
                    <Text variant="value">{days(p.shelf_life_days)}</Text>
                    <ProbabilityBar p={p} />
                    {p.out_of_range && <Banner tone="warn">Values are outside what the model was trained on. Treat this verdict with care.</Banner>}
                  </Card>
                </>
              )}

              {reading && (
                <Metrics>
                  <Metric label="MQ-135" value={ppm(reading.mq135_ppm, 'mq135')} unit="ppm" />
                  <Metric label="MQ-4" value={ppm(reading.mq4_ppm, 'mq4')} unit="ppm" />
                  <Metric label="Temperature" value={num(reading.temperature_c)} unit="°C" />
                  <Metric label="Humidity" value={num(reading.humidity_pct, 0)} unit="%" />
                </Metrics>
              )}

              <NewBatch device={device} />

              {items.length > 1 && (
                <Card>
                  <Text variant="heading">Gas trend</Text>
                  <Text variant="small">Last {items.length} readings</Text>
                  <Spark values={items.map((r) => capPpm(r.mq135_ppm, 'mq135') ?? 0).reverse()} color={c.chart.mq135} />
                  <Spark values={items.map((r) => capPpm(r.mq4_ppm, 'mq4') ?? 0).reverse()} color={c.chart.mq4} />
                  <Row style={{ gap: space[4] }}>
                    <Legend color={c.chart.mq135} label="MQ-135" />
                    <Legend color={c.chart.mq4} label="MQ-4" />
                  </Row>
                </Card>
              )}

              {items.length > 0 && (
                <Card padded={false}>
                  <View style={{ padding: space[4], paddingBottom: space[2] }}>
                    <Text variant="heading">Recent readings</Text>
                  </View>
                  {items.slice(0, 10).map((r, i) => (
                    <Row key={r.id} between style={{ paddingHorizontal: space[4], paddingVertical: space[3], borderTopWidth: i ? 1 : 0, borderTopColor: c.border }}>
                      <Text variant="small" style={{ fontVariant: ['tabular-nums'], width: 74 }}>{formatTime(r.recorded_at)}</Text>
                      <FreshnessBadge value={r.prediction?.freshness} />
                      <Text variant="small" style={{ fontVariant: ['tabular-nums'] }}>{ppm(r.mq135_ppm, 'mq135')} / {ppm(r.mq4_ppm, 'mq4')} ppm</Text>
                    </Row>
                  ))}
                </Card>
              )}
            </>
          );
        }}
      </QueryView>
    </Screen>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const [w, setW] = useState(0);
  const h = 56;
  const points = useMemo(() => {
    if (!w || values.length < 2) return '';
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    return values
      .map((v, i) => `${(i / (values.length - 1)) * w},${h - 4 - ((v - min) / span) * (h - 8)}`)
      .join(' ');
  }, [values, w]);
  return (
    <View style={{ height: h }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <Svg width={w} height={h}>
          <Polyline points={points} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        </Svg>
      )}
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <Row style={{ gap: 6 }}>
      <View style={{ width: 10, height: 3, borderRadius: 2, backgroundColor: color }} />
      <Text variant="small">{label}</Text>
    </Row>
  );
}
