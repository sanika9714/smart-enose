import { type FormEvent, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Logo } from '../components/Logo';
import { Button, Field, FormError } from '../components/ui';
import { useAuth } from '../lib/auth';

export function Login() {
  const { user, signIn } = useAuth();
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/app';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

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
          Use the account your administrator created for you.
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
      </div>
    </div>
  );
}
