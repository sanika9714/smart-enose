import { keys, POLL_MS } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Bell, Cpu, Radio, ScanLine } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { DeviceCard } from '../../components/DeviceCard';
import { Card, Empty, QueryView, Screen, Stat, Text } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useTheme } from '../../lib/theme';

export default function Overview() {
  const { c } = useTheme();
  const { user } = useAuth();
  const q = useQuery({ queryKey: keys.overview, queryFn: api.overview, refetchInterval: POLL_MS.overview });

  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <View style={{ gap: 2 }}>
        <Text variant="title">Hello, {user?.name.split(' ')[0]}</Text>
        <Text variant="muted">Every active device and its latest verdict.</Text>
      </View>
      <QueryView query={q}>
        {(o) => (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <Stat label="Online" icon={<Radio size={14} color={c.textMuted} />} value={`${o.devices_online}/${o.devices_total}`} />
              <Stat label="Last 24 h" icon={<ScanLine size={14} color={c.textMuted} />} value={o.readings_today.toLocaleString()} />
            </View>
            <Pressable accessibilityRole="button" onPress={() => router.push('/alerts')}>
              <Stat
                label="Open alerts"
                icon={<Bell size={14} color={c.textMuted} />}
                value={o.open_alerts}
                sub={o.open_alerts ? 'Tap to review' : 'Nothing needs attention'}
              />
            </Pressable>
            {o.latest.length === 0 ? (
              <Card>
                <Empty title="No devices yet" icon={<Cpu size={20} color={c.textFaint} />}>
                  An admin adds devices on the web dashboard.
                </Empty>
              </Card>
            ) : (
              o.latest.map((l) => <DeviceCard key={l.device.id} latest={l} />)
            )}
          </>
        )}
      </QueryView>
    </Screen>
  );
}
