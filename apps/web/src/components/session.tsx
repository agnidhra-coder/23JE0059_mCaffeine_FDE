"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type User } from "@/lib/api";

interface Session {
  user: User;
  isCreator: boolean;
  isApprover: boolean;
  logout: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/**
 * Loads the logged-in user once (GET /api/auth/me). A 401 sends the browser to
 * /login. This is only for display — every API call is still authorised by
 * the server on its own.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ user: User }>("/api/auth/me")
      .then((r) => setUser(r.user))
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace("/login");
        else setError(e.message);
      });
  }, [router]);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
  }, [router]);

  if (error) {
    return <div className="p-6 text-sm text-danger">{error}</div>;
  }
  if (!user) {
    return <div className="p-6 text-sm text-muted">Loading…</div>;
  }

  return (
    <SessionContext.Provider
      value={{ user, isCreator: user.roles.includes("CREATOR"), isApprover: user.roles.includes("APPROVER"), logout }}
    >
      {children}
    </SessionContext.Provider>
  );
}
