import { supabase } from '@/integrations/supabase/client';

export interface LoginRequest {
  email: string;
  password: string;
  captchaToken: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  phone?: string;
  cpf?: string;
  userType: 'client' | 'company' | 'courier';
  captchaToken: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
  userType?: string;
  createdAt?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
}

export interface AuthResponse {
  user: User;
  token: string;
}

class AuthService {
  async login(data: LoginRequest): Promise<AuthResponse> {
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: data.email,
      password: data.password,
      options: { captchaToken: data.captchaToken },
    });

    if (authError) throw authError;

    // Buscar usuário na tabela users
    const { data: existingUserData, error: userError } = await supabase
      .from('users')
      .select('*')
      .eq('id', authData.user.id)
      .single();
    let userData = existingUserData;

    // Se usuário não existe na tabela users, criar automaticamente
    if (userError && userError.code === 'PGRST116') {
      const { data: newUserData, error: createError } = await supabase
        .from('users')
        .insert({
          id: authData.user.id,
          name: authData.user.user_metadata?.name || authData.user.email?.split('@')[0] || 'Usuário',
          email: authData.user.email!,
          phone: authData.user.user_metadata?.phone || null,
          password: '',
          user_type: authData.user.user_metadata?.user_type || 'client',
        })
        .select()
        .single();

      if (createError) throw createError;
      userData = newUserData;
    } else if (userError) {
      throw userError;
    }

    const user: User = {
      id: userData.id,
      name: userData.name,
      email: userData.email,
      phone: userData.phone,
      role: userData.user_type,
      userType: userData.user_type,
      createdAt: userData.created_at,
    };

    return {
      user,
      token: authData.session.access_token,
    };
  }

  async register(data: RegisterRequest): Promise<AuthResponse> {
    // Criar usuário com metadados - o trigger handle_new_user criará o registro na tabela users
    const { data: authData, error: authError } = await supabase.auth.signUp({
      email: data.email,
      password: data.password,
      options: {
        captchaToken: data.captchaToken,
        data: {
          name: data.name,
          phone: data.phone,
          cpf: data.cpf,
          user_type: data.userType,
        }
      }
    });

    if (authError) throw authError;
    if (!authData.user) throw new Error('Erro ao criar usuário');

    // Aguardar o trigger completar
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Buscar o usuário criado pelo trigger
    const { data: userData, error: userError } = await supabase
      .from('users')
      .select('*')
      .eq('id', authData.user.id)
      .single();

    if (userError) {
      // Se ainda não existe, criar manualmente
      if (userError.code === 'PGRST116') {
        const { data: newUserData, error: createError } = await supabase
          .from('users')
          .insert({
            id: authData.user.id,
            name: data.name,
            email: data.email,
            phone: data.phone || null,
            cpf: data.cpf || null,
            password: data.password,
            user_type: data.userType,
          })
          .select()
          .single();

        if (createError) throw createError;
        
        const user: User = {
          id: newUserData.id,
          name: newUserData.name,
          email: newUserData.email,
          phone: newUserData.phone,
          role: newUserData.user_type,
          userType: newUserData.user_type,
          createdAt: newUserData.created_at,
        };

        return {
          user,
          token: authData.session?.access_token || '',
        };
      }
      throw userError;
    }

    const user: User = {
      id: userData.id,
      name: userData.name,
      email: userData.email,
      phone: userData.phone,
      role: userData.user_type,
      userType: userData.user_type,
      createdAt: userData.created_at,
    };

    return {
      user,
      token: authData.session?.access_token || '',
    };
  }

  async getProfile(): Promise<User> {
    const { data: { user: authUser } } = await supabase.auth.getUser();
    if (!authUser) throw new Error('Usuário não autenticado');

    const { data: userData, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', authUser.id)
      .maybeSingle();

    if (error) throw error;

    // Se usuário não existe na tabela users, retorna dados básicos do auth
    if (!userData) {
      return {
        id: authUser.id,
        name: authUser.user_metadata?.name || authUser.email?.split('@')[0] || 'Usuário',
        email: authUser.email!,
        phone: authUser.user_metadata?.phone,
        role: authUser.user_metadata?.user_type || 'client',
        userType: authUser.user_metadata?.user_type || 'client',
      };
    }

    return {
      id: userData.id,
      name: userData.name,
      email: userData.email,
      phone: userData.phone,
      role: userData.user_type,
      userType: userData.user_type,
      createdAt: userData.created_at,
    };
  }

  async updateProfile(data: { name?: string; phone?: string }): Promise<User> {
    const { data: { user: authUser } } = await supabase.auth.getUser();
    if (!authUser) throw new Error('Usuário não autenticado');

    const { data: userData, error } = await supabase
      .from('users')
      .update(data)
      .eq('id', authUser.id)
      .select()
      .single();

    if (error) throw error;

    return {
      id: userData.id,
      name: userData.name,
      email: userData.email,
      phone: userData.phone,
      role: userData.user_type,
      userType: userData.user_type,
      createdAt: userData.created_at,
    };
  }

  async logout(): Promise<void> {
    await supabase.auth.signOut();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }
}

export default new AuthService();
export const authService = new AuthService();
