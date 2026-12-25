import { type User, keys } from '@enose/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api';

interface AuthState {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Resolves to true when the account waits for an admin's approval. */
  signUp: (email: string, name: string, password: string) => Promise<boolean>;
  signOut: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [token, setToken] = useState(tokenStore.get);

  const me = useQuery({
    queryKey: keys.me,
    queryFn: api.me,
    enabled: !!token,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const signOut = useCallback(() => {
    tokenStore.clear();
    setToken(null);
    qc.clear();
  }, [qc]);

  useEffect(() => onUnauthorized(signOut), [signOut]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await api.login(email, password);
      tokenStore.set(res.access_token);
      qc.setQueryData(keys.me, res.user);
      setToken(res.access_token);
    },
    [qc],
  );

  const signUp = useCallback(
    async (email: string, name: string, password: string) => {
      const res = await api.signup({ email, name, password });
      if (!res.access_token) return true;
      tokenStore.set(res.access_token);
      qc.setQueryData(keys.me, res.user);
      setToken(res.access_token);
      return false;
    },
    [qc],
  );

  const user = token ? (me.data ?? null) : null;
  return (
    <AuthContext.Provider
      value={{
        user,
        loading: !!token && me.isPending,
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

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
