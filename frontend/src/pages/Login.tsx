import { keys } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { Logo } from '../components/Logo';
import { Button, Field, FormError } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Login() {
  const { user, signIn } = useAuth();
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/app';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const config = useQuery({ queryKey: keys.authConfig, queryFn: api.authConfig, staleTime: 5 * 60_000 });

  if (user) return <Navigate to={from} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
      nav(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="card card-pad auth-card">
        <Logo />
        <h1>Sign in</h1>
        <p className="muted" style={{ marginTop: 4 }}>
          Sign in to monitor your devices.
        </p>
        <form className="stack" style={{ marginTop: 24, gap: 16 }} onSubmit={submit}>
          <FormError error={error} />
          <Field label="Email" htmlFor="email">
            <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password" htmlFor="password">
            <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" block loading={busy}>
            Sign in
          </Button>
        </form>
        {config.data && config.data.signup !== 'closed' && (
          <p className="muted" style={{ marginTop: 16, fontSize: 13 }}>
            No account yet? <Link to="/signup">Create one</Link>
          </p>
        )}
      </div>
    </div>
  );
}
