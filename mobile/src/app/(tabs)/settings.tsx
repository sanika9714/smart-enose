import { keys } from '@enose/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert as RNAlert, View } from 'react-native';
import { Button, Card, Field, FormError, Input, Screen, Segmented, Text } from '../../components/ui';
import { api, session } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { type ThemeMode, useTheme } from '../../lib/theme';

export default function Settings() {
  const { user, signOut } = useAuth();
  const { mode, setMode } = useTheme();
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, refetchInterval: 30_000 });
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [mismatch, setMismatch] = useState(false);

  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setRepeat('');
      RNAlert.alert('Password changed');
    },
  });

  function submit() {
    if (next !== repeat) return setMismatch(true);
    setMismatch(false);
    change.mutate();
  }

  const status = health.data ? (health.data.status === 'ok' ? 'OK' : 'Degraded') : health.isError ? 'Unreachable' : 'Checking…';

  return (
    <Screen onRefresh={() => health.refetch()} refreshing={health.isRefetching}>
      <Card>
        <Text variant="heading">Account</Text>
        <View style={{ gap: 2 }}>
          <Text style={{ fontWeight: '600' }}>{user?.name}</Text>
          <Text variant="muted">{user?.email}</Text>
          <Text variant="muted">{user?.role === 'admin' ? 'Admin' : 'Viewer'}</Text>
        </View>
        <Button title="Sign out" onPress={() => void signOut()} />
      </Card>

      <Card>
        <Text variant="heading">Appearance</Text>
        <Segmented<ThemeMode>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </Card>

      <Card>
        <Text variant="heading">Server</Text>
        <Text variant="muted" selectable>{session.server()}</Text>
        <Text>Status: {status}</Text>
        {health.data && (
          <>
            <Text variant="muted">Database: {health.data.database ? 'connected' : 'down'}</Text>
            <Text variant="muted">Model: {health.data.model_version ?? 'not loaded'}</Text>
          </>
        )}
        <Text variant="small">To use another server, sign out and change it on the sign-in screen.</Text>
      </Card>

      <Card>
        <Text variant="heading">Change password</Text>
        <FormError error={mismatch ? new Error("The new passwords don't match") : change.error} />
        <Field label="Current password">
          <Input value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" />
        </Field>
        <Field label="New password" hint="At least 8 characters">
          <Input value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" />
        </Field>
        <Field label="Repeat new password">
          <Input value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" />
        </Field>
        <Button variant="primary" title="Change password" onPress={submit} loading={change.isPending} disabled={!current || next.length < 8} />
      </Card>
    </Screen>
  );
}
