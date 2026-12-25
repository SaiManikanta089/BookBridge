import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const DEFAULT_CONFIG = {
  collegeName: 'Anil Neerukonda Institute of Technology and Sciences (ANITS)',
  allowedDomain: 'anits.edu.in',
  departmentCodes: [],
  otpExpiryMinutes: 5,
  otpResendCooldownSeconds: 60,
  smtpConfigured: null,
};

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [authLoading, setAuthLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const data = await api.getMe();
      setUser(data.user || null);
      return data.user || null;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      const [configResult, meResult] = await Promise.allSettled([
        api.getConfig(),
        api.getMe(),
      ]);

      if (!active) return;

      if (configResult.status === 'fulfilled' && configResult.value) {
        setConfig((prev) => ({ ...prev, ...configResult.value }));
      }
      if (meResult.status === 'fulfilled' && meResult.value?.user) {
        setUser(meResult.value.user);
      } else {
        setUser(null);
      }
      setAuthLoading(false);
    }

    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        config,
        authLoading,
        refreshUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
