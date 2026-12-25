import { type Latest, days, num, pct, space, timeAgo, ppm } from '@enose/shared';
import { router } from 'expo-router';
import { ChevronRight, MapPin } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useTheme } from '../lib/theme';
import { Banner, Card, FreshnessBadge, Metric, Metrics, OnlineBadge, ProbabilityBar, Row, Text } from './ui';

/** One device's latest verdict; tap for the live screen. Mirrors the web DeviceCard. */
export function DeviceCard({ latest }: { latest: Latest }) {
  const { c } = useTheme();
  const { device, reading, advice } = latest;
  const p = reading?.prediction;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${device.name}, open live view`}
      onPress={() => router.push(`/device/${device.id}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <Card>
        <Row between>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading">{device.name}</Text>
            <Row style={{ gap: 4 }}>
              <Text variant="small">{device.fruit}</Text>
              {device.location ? (
                <>
                  <MapPin size={12} color={c.textMuted} />
                  <Text variant="small" numberOfLines={1}>{device.location}</Text>
                </>
              ) : null}
            </Row>
            {device.batch_started_at ? <Text variant="small">Batch since {timeAgo(device.batch_started_at)}</Text> : null}
          </View>
          <OnlineBadge online={device.online} />
          <ChevronRight size={18} color={c.textFaint} />
        </Row>

        {!reading ? (
          <Text variant="muted">No readings yet. They appear once the device posts with its key.</Text>
        ) : !p ? (
          <>
            <Banner tone="warn">The last reading ({timeAgo(reading.recorded_at)}) wasn't scored: it arrived while the server had no model loaded.</Banner>
            <Metrics>
              <Metric label="MQ-135" value={ppm(reading.mq135_ppm, 'mq135')} unit="ppm" />
              <Metric label="MQ-4" value={ppm(reading.mq4_ppm, 'mq4')} unit="ppm" />
            </Metrics>
          </>
        ) : (
          <>
            <Row between style={{ flexWrap: 'wrap', gap: space[2] }}>
              <FreshnessBadge value={p.freshness} large />
              <Text variant="small">
                {pct(p.confidence)} confidence · {timeAgo(reading.recorded_at)}
              </Text>
            </Row>
            {advice ? <Text>{advice}</Text> : null}
            <ProbabilityBar p={p} />
            <Metrics>
              <Metric label="Shelf life" value={days(p.shelf_life_days)} />
              <Metric label="Temp" value={num(reading.temperature_c)} unit="°C" />
            </Metrics>
          </>
        )}
      </Card>
    </Pressable>
  );
}
