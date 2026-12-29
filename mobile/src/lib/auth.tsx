import { type User, keys } from '@enose/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, session } from './api';

interface AuthState {
  ready: boolean;
  user: User | null;
  isAdmin: boolean;
  signIn: (server: string, email: string, password: string) => Promise<void>;
  /** Resolves to true when the account waits for an admin's approval. */
  signUp: (server: string, email: string, name: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [hydrated, setHydrated] = useState(false);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    session.hydrate().then(({ token: t }) => {
      setToken(t);
      setHydrated(true);
    });
  }, []);

  const me = useQuery({ queryKey: keys.me, queryFn: api.me, enabled: hydrated && !!token, retry: false });

  const signOut = useCallback(async () => {
    await session.setToken(null);
    setToken(null);
    qc.clear();
  }, [qc]);

  useEffect(() => session.onUnauthorized(() => void signOut()), [signOut]);

  const signIn = useCallback(
    async (server: string, email: string, password: string) => {
      await session.setServer(server);
      const res = await api.login(email, password);
      await session.setToken(res.access_token);
      qc.setQueryData(keys.me, res.user);
      setToken(res.access_token);
    },
    [qc],
  );

  const signUp = useCallback(
    async (server: string, email: string, name: string, password: string) => {
      await session.setServer(server);
      const res = await api.signup({ email, name, password });
      if (!res.access_token) return true;
      await session.setToken(res.access_token);
      qc.setQueryData(keys.me, res.user);
      setToken(res.access_token);
      return false;
    },
    [qc],
  );

  // A token we can't verify because the server is unreachable still counts as signed in,
  // so the app opens offline and shows connection errors instead of the sign-in screen.
  const user = token ? (me.data ?? null) : null;
  const ready = hydrated && (!token || !me.isPending);
  const offlineButSignedIn = !!token && !!me.error && !user;

  return (
    <AuthContext.Provider
      value={{
        ready,
        user: user ?? (offlineButSignedIn ? OFFLINE_USER : null),
        isAdmin: user?.role === 'admin',
        signIn,
        signUp,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

const OFFLINE_USER: User = {
  id: 0,
  email: '',
  name: 'Offline',
  role: 'viewer',
  is_active: true,
  is_approved: true,
  created_at: '',
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
