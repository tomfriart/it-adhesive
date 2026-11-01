import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";
import { api, ensureCsrf, MePayload, User, OidcPublic } from "./api";

interface AuthState {
  user: User | null;
  oidc: OidcPublic | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  setSession: (payload: MePayload) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [oidc, setOidc] = useState<OidcPublic | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      await ensureCsrf();
      const data = await api<MePayload>("/api/auth/me");
      setUser(data.user);
      setOidc(data.oidc);
    } catch {
      setUser(null);
      try {
        const pub = await api<OidcPublic>("/api/auth/oidc/config");
        setOidc(pub);
      } catch {
        setOidc(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST", json: {} });
    } finally {
      setUser(null);
    }
  }, []);

  const setSession = useCallback((payload: MePayload) => {
    setUser(payload.user);
    setOidc(payload.oidc);
  }, []);

  return (
    <AuthContext.Provider value={{ user, oidc, loading, refresh, logout, setSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
