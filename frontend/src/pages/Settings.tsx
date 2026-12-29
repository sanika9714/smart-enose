import { keys } from '@enose/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button, Card, Field, FormError, PageHeader, Segmented, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { type ThemeMode, useTheme } from '../lib/theme';

export function Settings() {
  const { user, signOut } = useAuth();
  const { mode, setMode } = useTheme();
  const toast = useToast();
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, refetchInterval: 30_000 });
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);

  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
      toast('Password changed');
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setMismatch(true);
    setMismatch(false);
    change.mutate();
  }

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid grid-2">
        <Card title="Account">
          <div className="stack">
            <div>
              <div style={{ fontWeight: 600 }}>{user?.name}</div>
              <div className="muted">{user?.email}</div>
              <div className="muted">{user?.role === 'admin' ? 'Admin' : 'Viewer'}</div>
            </div>
            <div>
              <Button onClick={signOut}>Sign out</Button>
            </div>
          </div>
        </Card>
        <Card title="Appearance">
          <Segmented<ThemeMode>
            label="Theme"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </Card>
        <Card title="Change password">
          <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
            <FormError error={mismatch ? new Error("The new passwords don't match") : change.error} />
            <Field label="Current password" htmlFor="pw-cur">
              <input id="pw-cur" className="input" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
            <Field label="New password" htmlFor="pw-new" hint="At least 8 characters">
              <input id="pw-new" className="input" type="password" autoComplete="new-password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
            </Field>
            <Field label="Repeat new password" htmlFor="pw-rep">
              <input id="pw-rep" className="input" type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            <div>
              <Button type="submit" variant="primary" loading={change.isPending}>
                Change password
              </Button>
            </div>
          </form>
        </Card>
        <Card title="Server">
          <div className="stack" style={{ gap: 6 }}>
            <div>
              Status:{' '}
              <strong>{health.data ? (health.data.status === 'ok' ? 'OK' : 'Degraded') : health.isError ? 'Unreachable' : '…'}</strong>
            </div>
            <div className="muted">Database: {health.data ? (health.data.database ? 'connected' : 'down') : '—'}</div>
            <div className="muted">
              Model: <span className="mono">{health.data?.model_version ?? 'not loaded'}</span>
            </div>
            <div className="muted">
              API: <span className="mono">{api.root()}</span>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
