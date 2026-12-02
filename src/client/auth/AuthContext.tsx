import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, setUnauthorizedHandler } from '../lib/api';
import { authApi } from '../lib/auth';
import type { AuthUser, Permissao } from '../types/domain';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'error';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  error: string | null;
  setAuthenticatedUser: (user: AuthUser) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permissao: Permissao) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setStatus('loading');
    setError(null);
    try {
      const { user: me } = await authApi.me(signal);
      setUser(me);
      setStatus('authenticated');
    } catch (err) {
      if (signal?.aborted) return;
      setUser(null);
      if (err instanceof ApiError && err.status === 401) {
        setStatus('unauthenticated');
      } else {
        setError(err instanceof ApiError ? err.message : 'Não foi possível verificar sua sessão.');
        setStatus('error');
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setStatus('unauthenticated');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const setAuthenticatedUser = useCallback((u: AuthUser) => {
    setUser(u);
    setError(null);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // O estado local é encerrado mesmo se a API falhar.
    }
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const hasPermission = useCallback((p: Permissao) => user?.permissoes.includes(p) ?? false, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, error, setAuthenticatedUser, refresh: () => load(), logout, hasPermission }),
    [status, user, error, setAuthenticatedUser, load, logout, hasPermission],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>');
  return ctx;
}
