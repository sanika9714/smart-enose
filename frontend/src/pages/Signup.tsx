import { keys } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Logo } from '../components/Logo';
import { Button, Empty, Field, FormError, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Signup() {
  const { user, signUp } = useAuth();
  const nav = useNavigate();
  const config = useQuery({ queryKey: keys.authConfig, queryFn: api.authConfig, staleTime: 5 * 60_000 });
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);

  if (user) return <Navigate to="/app" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const waiting = await signUp(email.trim(), name.trim(), password);
      if (waiting) setPending(true);
      else nav('/app', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  let body;
  if (config.isPending) body = <Spinner />;
  else if (pending)
    body = (
      <Empty icon={<CheckCircle2 size={20} />} title="Account created" action={<Link to="/login" className="btn">Back to sign in</Link>}>
        An admin needs to approve it before you can sign in.
      </Empty>
    );
  else if (config.data?.signup === 'closed')
    body = (
      <Empty title="Sign-up is closed" action={<Link to="/login" className="btn">Back to sign in</Link>}>
        Ask an admin to create an account for you.
      </Empty>
    );
  else
    body = (
      <>
        <h1>Create an account</h1>
        <p className="muted" style={{ marginTop: 4 }}>
          {config.data?.signup === 'approval'
            ? 'New accounts can monitor devices once an admin approves them.'
            : 'New accounts can monitor devices, acknowledge alerts and record sessions.'}
        </p>
        <form className="stack" style={{ marginTop: 24, gap: 16 }} onSubmit={submit}>
          <FormError error={error} />
          <Field label="Name" htmlFor="su-name">
            <input id="su-name" className="input" autoComplete="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Email" htmlFor="su-email">
            <input id="su-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password" htmlFor="su-password" hint="At least 8 characters">
            <input id="su-password" className="input" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" block loading={busy}>
            Create account
          </Button>
        </form>
        <p className="muted" style={{ marginTop: 16, fontSize: 13 }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </>
    );

  return (
    <div className="auth-page">
      <div className="card card-pad auth-card">
        <Logo />
        {body}
      </div>
    </div>
  );
}
