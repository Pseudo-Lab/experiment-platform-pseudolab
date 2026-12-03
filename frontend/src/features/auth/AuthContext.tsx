import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { authApi, type AuthUser } from '@/services/authApi';
import { advanceSessionVersion } from '@/services/http';

type AuthState = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  state: AuthState;
  user: AuthUser | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);

  const revision = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const expireSession = () => {
      revision.current += 1;
      advanceSessionVersion();
      setUser(null);
      setState('anonymous');
    };
    const restoreSession = () => {
      const restoreRevision = revision.current;
      return authApi.me()
        .then((status) => {
          if (cancelled || revision.current !== restoreRevision) return;
          setUser(status.user);
          setState(status.authenticated ? 'authenticated' : 'anonymous');
        })
        .catch(() => {
          if (cancelled || revision.current !== restoreRevision) return;
          setUser(null);
          setState('anonymous');
        });
    };
    const restoreCachedPage = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // A restored document retains React state even after logout in another
      // document. Unmount private views before rechecking current authority.
      revision.current += 1;
      advanceSessionVersion();
      setUser(null);
      setState('loading');
      void restoreSession();
    };
    window.addEventListener('auth:unauthorized', expireSession);
    window.addEventListener('pageshow', restoreCachedPage);
    void restoreSession();
    return () => {
      cancelled = true;
      window.removeEventListener('auth:unauthorized', expireSession);
      window.removeEventListener('pageshow', restoreCachedPage);
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    state,
    user,
    login: async (username: string, password: string) => {
      const status = await authApi.login(username, password);
      revision.current += 1;
      advanceSessionVersion();
      setUser(status.user);
      setState(status.authenticated ? 'authenticated' : 'anonymous');
    },
    logout: async () => {
      await authApi.logout();
      revision.current += 1;
      advanceSessionVersion();
      setUser(null);
      setState('anonymous');
    },
  }), [state, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
