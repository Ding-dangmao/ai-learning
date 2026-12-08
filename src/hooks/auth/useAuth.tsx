import { createContext, useContext, useEffect, useState, useRef, useCallback } from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  fetchMe,
  loadStoredSession,
  loginWithStudentId,
  logoutSession,
  storeSession,
  toCompatSession,
  type TopcAuthSession,
} from "@/integrations/topc-auth/client";
import { syncAuthorIdentity } from "@/utils/syncAuthorIdentity";
import {
  clearArchiveClaimCache,
  hydrateArchiveGate,
  prepareArchiveLoginInvite,
} from "@/hooks/home/archiveGate";

type AuthContextType = {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signInWithStudentId: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function asSession(raw: TopcAuthSession): Session {
  return toCompatSession(raw) as unknown as Session;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const initializedRef = useRef(false);

  const apply = useCallback((raw: TopcAuthSession | null) => {
    if (!raw) {
      storeSession(null);
      setSession(null);
      setUser(null);
      return;
    }
    storeSession(raw);
    const compat = asSession(raw);
    setSession(compat);
    setUser(compat.user);
    void syncAuthorIdentity(compat.user);
  }, []);

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const boot = async () => {
      const stored = loadStoredSession();
      if (!stored) {
        await hydrateArchiveGate(null);
        setLoading(false);
        return;
      }
      // Hydrate synchronously so refresh on /content/* doesn't race to "/" before fetchMe.
      apply(stored);
      try {
        const me = await fetchMe(stored.access_token);
        apply({ ...stored, user: me });
        await hydrateArchiveGate(String(me.id));
      } catch {
        apply(null);
        clearArchiveClaimCache();
      } finally {
        setLoading(false);
      }
    };

    void boot();
  }, [apply]);

  const signInWithStudentId = async (username: string, password: string) => {
    const raw = await loginWithStudentId(username, password);
    apply(raw);
    const uid = raw?.user?.id;
    const uname = raw?.user?.username || username;
    if (uid) await prepareArchiveLoginInvite(String(uid), uname);
  };

  const signOut = async () => {
    const token = session?.access_token || loadStoredSession()?.access_token || null;
    await logoutSession(token);
    clearArchiveClaimCache();
    apply(null);
  };

  return (
    <AuthContext.Provider value={{ session, user, loading, signInWithStudentId, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
