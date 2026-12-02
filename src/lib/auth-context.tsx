import { createContext, useContext, useEffect, useState, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User } from '@supabase/supabase-js';
import { hasPasswordRecoveryParameters, markPasswordRecovery } from '@/lib/password-recovery';
import { friendlyRegistrationError } from '@/lib/registration-error';

type UserRole = 'client' | 'company' | 'courier' | 'admin' | 'staff';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  role: UserRole | null;
  login: (email: string, password: string, captchaToken: string) => Promise<void>;
  register: (data: { email: string; password: string; name: string; user_type: UserRole; captchaToken: string; phone?: string; cpf?: string; city?: string; state?: string; latitude?: number; longitude?: number; cep?: string; address?: string; addressNumber?: string; neighborhood?: string; addressComplement?: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

function roleFromAppMetadata(user: User): UserRole {
  const candidate = user.app_metadata?.user_type ?? user.app_metadata?.role;
  return ['client', 'company', 'courier', 'admin', 'staff'].includes(candidate)
    ? candidate as UserRole
    : 'client';
}

function friendlyLoginError(error: { message?: string; status?: number }): Error {
  const message = (error.message || '').toLowerCase();
  if (message.includes('invalid login credentials')) return new Error('Email ou senha incorretos');
  if (message.includes('email not confirmed')) return new Error('Confirme seu email antes de fazer login');
  if (message.includes('captcha')) return new Error('A verificação de segurança expirou ou não foi aceita. Tente novamente.');
  if (error.status === 429) return new Error('Muitas tentativas. Aguarde um minuto e tente novamente.');
  if (message.includes('timeout') || message.includes('tempo limite') || message.includes('fetch') || message.includes('signal') || message.includes('abort')) {
    return new Error('O serviço está respondendo lentamente. Aguarde alguns segundos e tente novamente.');
  }
  return new Error(error.message || 'Não foi possível entrar agora. Tente novamente.');
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser]       = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole]       = useState<UserRole | null>(null);
  const isMounted             = useRef(true);
  const sessionUserId = useRef<string | null>(null);

  const fetchUserRole = async (userId: string): Promise<UserRole> => {
    try {
      const { data, error } = await supabase
        .from('users').select('user_type').eq('id', userId).maybeSingle();
      if (error) console.error('[Auth] Falha ao ler tipo de usuário:', error.message);
      const type = data?.user_type;
      if (type === 'admin') return 'admin';
      if (type === 'staff') return 'staff';
      if (type === 'courier' || type === 'entregador' || type === 'driver') return 'courier';
      if (type === 'company' || type === 'empresa') return 'company';
      // Cadastros legados podem ter user_type=client embora o perfil
      // especializado exista. A RLS continua protegendo os dados.
      const { data: courier } = await supabase.from('couriers').select('id').eq('user_id', userId).maybeSingle();
      if (courier) return 'courier';
      const { data: company } = await supabase.from('companies').select('id').eq('owner_id', userId).maybeSingle();
      if (company) return 'company';
      return 'client';
    } catch {
      return 'client';
    }
  };

  useEffect(() => {
    isMounted.current = true;
    const recoveryCallback = hasPasswordRecoveryParameters(window.location.href);
    if (recoveryCallback && window.location.pathname !== '/reset-password') {
      const callbackUrl = new URL(window.location.href);
      window.location.replace(`${window.location.origin}/reset-password${callbackUrl.search}${callbackUrl.hash}`);
      return;
    }

    // 1. Verificar sessão inicial
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (!isMounted.current) return;
      sessionUserId.current = session?.user.id ?? null;
      setUser(session?.user ?? null);
      setRole(session?.user ? roleFromAppMetadata(session.user) : null);
      // A sessão local é suficiente para renderizar. A consulta de perfil não
      // deve manter o aplicativo inteiro em branco durante saturação de E/S.
      setLoading(false);
      if (session?.user) {
        void fetchUserRole(session.user.id).then(r => {
          if (isMounted.current && sessionUserId.current === session.user.id) setRole(r);
        });
      }
    }).catch((error) => {
      console.error('[Auth] Falha ao restaurar sessão:', error);
      if (isMounted.current) setLoading(false);
    });

    // 2. Ouvir mudanças de sessão
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isMounted.current) return;

      if (event === 'PASSWORD_RECOVERY') {
        markPasswordRecovery(session?.user.id);
        if (window.location.pathname !== '/reset-password') {
          window.location.replace(`${window.location.origin}/reset-password`);
          return;
        }
      }

      if (event === 'SIGNED_OUT') {
        sessionUserId.current = null;
        setUser(null);
        setRole(null);
        setLoading(false);
        return;
      }

      const sameAccount = sessionUserId.current === (session?.user.id ?? null);
      sessionUserId.current = session?.user.id ?? null;
      setUser(session?.user ?? null);
      if (!session?.user) {
        setRole(null);
        setLoading(false);
        return;
      }

      if (!sameAccount) setRole(roleFromAppMetadata(session.user));
      // Nunca bloquear a navegação na consulta auxiliar de papel. As políticas
      // RLS continuam sendo a autoridade de segurança no servidor.
      setLoading(false);

      // Não faça consultas Supabase diretamente dentro do callback de auth:
      // o SDK mantém um lock interno durante o evento.
      setTimeout(() => {
        void fetchUserRole(session.user.id).then(r => {
          if (isMounted.current && sessionUserId.current === session.user.id) {
            setRole(r);
            setLoading(false);
          }
        });
      }, 0);
    });

    return () => {
      isMounted.current = false;
      subscription.unsubscribe();
    };
  }, []); // sem dependências — roda só uma vez

  const login = async (email: string, password: string, captchaToken: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    });
    if (error) {
      throw friendlyLoginError(error);
    }
  };

  const register = async (data: { email: string; password: string; name: string; user_type: UserRole; captchaToken: string; phone?: string; cpf?: string; city?: string; state?: string; latitude?: number; longitude?: number; cep?: string; address?: string; addressNumber?: string; neighborhood?: string; addressComplement?: string }) => {
    const { data: authData, error } = await supabase.auth.signUp({
      email: data.email,
      password: data.password,
      options: { captchaToken: data.captchaToken, data: {
        name: data.name, user_type: data.user_type, phone: data.phone, cpf: data.cpf,
        city: data.city, state: data.state, latitude: data.latitude, longitude: data.longitude,
        cep: data.cep, address: data.address, address_number: data.addressNumber,
        neighborhood: data.neighborhood, address_complement: data.addressComplement,
      } },
    });
    if (error) throw friendlyRegistrationError(error, 'client');
    if (authData.user && (data.city || data.state)) {
      await supabase
        .from('users')
        .update({
          city: data.city || null,
          state: data.state || null,
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
        })
        .eq('id', authData.user.id);
    }
  };

  const logout = async () => {
    sessionUserId.current = null;
    // Limpar estado local imediatamente — não esperar o onAuthStateChange
    setUser(null);
    setRole(null);
    // Depois sinalizar ao Supabase (best-effort)
    await supabase.auth.signOut().catch(console.error);
  };

  if (loading) return null;

  return (
    <AuthContext.Provider value={{
      user,
      isLoading: loading,
      isAuthenticated: !!user,
      role,
      login,
      register,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
};
