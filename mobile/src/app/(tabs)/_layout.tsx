import { keys, POLL_MS } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'expo-router';
import { Bell, FlaskConical, LayoutDashboard, Settings } from 'lucide-react-native';
import { api } from '../../lib/api';
import { useTheme } from '../../lib/theme';

export default function TabsLayout() {
  const { c } = useTheme();
  const open = useQuery({ queryKey: keys.alerts('open'), queryFn: () => api.alerts({ state: 'open' }), refetchInterval: POLL_MS.alerts });
  const count = open.data?.length ?? 0;

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        headerTitleStyle: { fontWeight: '600' },
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
        tabBarActiveTintColor: c.accentText,
        tabBarInactiveTintColor: c.textMuted,
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Overview', tabBarIcon: ({ color, size }) => <LayoutDashboard color={color} size={size} /> }} />
      <Tabs.Screen
        name="alerts"
        options={{
          title: 'Alerts',
          tabBarIcon: ({ color, size }) => <Bell color={color} size={size} />,
          tabBarBadge: count ? (count > 99 ? '99+' : count) : undefined,
          tabBarBadgeStyle: { backgroundColor: c.spoiled, color: c.surface },
        }}
      />
      <Tabs.Screen name="collect" options={{ title: 'Record', tabBarIcon: ({ color, size }) => <FlaskConical color={color} size={size} /> }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: ({ color, size }) => <Settings color={color} size={size} /> }} />
    </Tabs>
  );
}
