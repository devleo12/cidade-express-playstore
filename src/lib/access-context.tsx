import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
export interface StoreAccess {
  id: string;
  name: string;
  owner: boolean;
  permissions: string[];
}
interface AccessData {
  stores: StoreAccess[];
  platformPermissions: string[];
  principal: boolean;
}
const empty: AccessData = {
  stores: [],
  platformPermissions: [],
  principal: false,
};
const AccessContext = createContext<
  AccessData & { loading: boolean; error: string; refresh: () => Promise<void> }
>({ ...empty, loading: true, error: "", refresh: async () => {} });
export function AccessProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  const [state, setState] = useState<{
    ownerId: string | null;
    data: AccessData;
  }>({ ownerId: null, data: empty });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const currentId = useRef(userId);
  const refreshInFlight = useRef(false);
  const lastRefreshAt = useRef(0);
  currentId.current = userId;
  const refresh = useCallback(async () => {
    if (!userId) {
      setState({ ownerId: null, data: empty });
      setError("");
      setLoading(false);
      return;
    }
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    const id = userId;
    try {
      const { data, error: failure } = await supabase.rpc("ce_access_context");
      if (currentId.current !== id) return;
      setState({ ownerId: id, data: failure ? empty : (data as AccessData) });
      setError(
        failure
          ? "Não foi possível consultar seus acessos. Confira a conexão e a implantação da migração de equipes."
          : "",
      );
      lastRefreshAt.current = Date.now();
      setLoading(false);
    } catch (failure) {
      if (currentId.current !== id) return;
      console.warn("[Access] Falha ao consultar acessos:", failure);
      setState({ ownerId: id, data: empty });
      setError("Não foi possível consultar seus acessos agora. Tente novamente em instantes.");
      setLoading(false);
    } finally {
      refreshInFlight.current = false;
    }
  }, [userId]);
  useEffect(() => {
    setLoading(true);
    void refresh();
    const refreshIfStale = () => {
      if (!document.hidden && Date.now() - lastRefreshAt.current >= 60_000) void refresh();
    };
    const timer = window.setInterval(refreshIfStale, 300_000);
    const focus = () => refreshIfStale();
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [refresh]);
  const visible = state.ownerId === (user?.id ?? null) ? state.data : empty;
  return (
    <AccessContext.Provider
      value={{
        ...visible,
        loading: loading || state.ownerId !== (user?.id ?? null),
        error,
        refresh,
      }}
    >
      {children}
    </AccessContext.Provider>
  );
}
export const useAccess = () => useContext(AccessContext);
