import { supabase } from '@/integrations/supabase/client';

export interface UserData {
  id: string;
  name: string;
  email: string;
  phone?: string;
  cpf?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  avatar_url?: string;
  asaas_customer_id?: string;
}

export interface ProfileData {
  id: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  cpf?: string;
  postal_code?: string;
  address?: string;
  address_number?: string;
  address_complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  avatar_url?: string;
}

export interface ClientValidationResult {
  isValid: boolean;
  missingFields: string[];
  hasCpf: boolean;
  hasAddress: boolean;
}

class UserService {
  /**
   * Get current user data from users table
   */
  async getCurrentUser(): Promise<UserData | null> {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return null;

      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', authUser.id)
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      console.error('[UserService] Error getting current user:', error);
      return null;
    }
  }

  /**
   * Get user profile from profiles table
   */
  async getProfile(): Promise<ProfileData | null> {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return null;

      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .single();

      if (error && error.code !== 'PGRST116') throw error;
      return data;
    } catch (error) {
      console.error('[UserService] Error getting profile:', error);
      return null;
    }
  }

  /**
   * Validate if client has all required data for making a purchase
   */
  async validateClientForPurchase(): Promise<ClientValidationResult> {
    const result: ClientValidationResult = {
      isValid: true,
      missingFields: [],
      hasCpf: false,
      hasAddress: false
    };

    try {
      const user = await this.getCurrentUser();
      const profile = await this.getProfile();

      // Check CPF
      const cpf = profile?.cpf || user?.cpf;
      if (!cpf || cpf.replace(/\D/g, '').length !== 11) {
        result.missingFields.push('CPF');
        result.hasCpf = false;
      } else {
        result.hasCpf = true;
      }

      // Check address
      const hasAddress = !!(
        (profile?.postal_code || user?.address) &&
        profile?.address &&
        profile?.address_number &&
        profile?.city &&
        profile?.state
      );

      if (!hasAddress) {
        if (!profile?.postal_code && !user?.address) result.missingFields.push('CEP');
        if (!profile?.address) result.missingFields.push('Endereço');
        if (!profile?.address_number) result.missingFields.push('Número');
        if (!profile?.city) result.missingFields.push('Cidade');
        if (!profile?.state) result.missingFields.push('Estado');
        result.hasAddress = false;
      } else {
        result.hasAddress = true;
      }

      result.isValid = result.hasCpf && result.hasAddress;
      return result;
    } catch (error) {
      console.error('[UserService] Error validating client:', error);
      result.isValid = false;
      result.missingFields = ['Erro ao validar dados'];
      return result;
    }
  }

  /**
   * Save CPF to user profile
   */
  async saveCpf(cpf: string): Promise<boolean> {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return false;

      const cpfNumbers = cpf.replace(/\D/g, '');

      // Update users table
      const { error: userError } = await supabase
        .from('users')
        .update({ cpf: cpfNumbers })
        .eq('id', authUser.id);

      if (userError) throw userError;

      // Update or create profile
      const { error: profileError } = await supabase
        .from('profiles')
        .upsert({
          id: authUser.id,
          cpf: cpfNumbers,
          updated_at: new Date().toISOString()
        }, { onConflict: 'id' });

      if (profileError) throw profileError;

      return true;
    } catch (error) {
      console.error('[UserService] Error saving CPF:', error);
      return false;
    }
  }

  /**
   * Update user profile with full data
   */
  async updateProfile(data: Partial<ProfileData>): Promise<boolean> {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return false;

      // Update users table if needed
      if (data.phone) {
        await supabase
          .from('users')
          .update({ phone: data.phone })
          .eq('id', authUser.id);
      }

      // Update profiles table
      const { error } = await supabase
        .from('profiles')
        .upsert({
          id: authUser.id,
          ...data,
          updated_at: new Date().toISOString()
        }, { onConflict: 'id' });

      if (error) throw error;

      return true;
    } catch (error) {
      console.error('[UserService] Error updating profile:', error);
      return false;
    }
  }

  /**
   * Get user's CPF (from profile or user table)
   */
  async getCpf(): Promise<string | null> {
    try {
      const user = await this.getCurrentUser();
      const profile = await this.getProfile();

      return profile?.cpf || user?.cpf || null;
    } catch (error) {
      console.error('[UserService] Error getting CPF:', error);
      return null;
    }
  }

  /**
   * Check if user has made any previous orders
   */
  async hasPreviousOrders(): Promise<boolean> {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return false;

      const { count, error } = await supabase
        .from('orders')
        .select('*', { count: 'exact', head: true })
        .eq('client_id', authUser.id);

      if (error) throw error;

      return (count || 0) > 0;
    } catch (error) {
      console.error('[UserService] Error checking previous orders:', error);
      return false;
    }
  }
}

export const userService = new UserService();
export default userService;
