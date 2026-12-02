import { supabase } from '@/integrations/supabase/client';

export interface Address {
  id: string;
  userId: string;
  label: string;
  address: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city: string;
  state?: string;
  cep?: string;
  latitude?: number;
  longitude?: number;
  isDefault: boolean;
  createdAt?: string;
}

export interface CreateAddressRequest {
  label: string;
  address: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city: string;
  state?: string;
  cep?: string;
  latitude?: number;
  longitude?: number;
  isDefault?: boolean;
}

export async function fetchAddressByCEP(cep: string): Promise<Address | null> {
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    const data = await response.json();
    
    if (data.erro) return null;
    
    return {
      id: '',
      userId: '',
      label: '',
      address: data.logradouro || '',
      neighborhood: data.bairro || '',
      city: data.localidade || '',
      state: data.uf || '',
      cep: cep,
      isDefault: false,
    };
  } catch {
    return null;
  }
}

class AddressService {
  async getAddresses(userId: string): Promise<Address[]> {
    const { data, error } = await supabase
      .from('addresses')
      .select('*')
      .eq('user_id', userId)
      .order('is_default', { ascending: false });
    
    if (error) throw error;
    return data || [];
  }

  async createAddress(userId: string, address: CreateAddressRequest): Promise<Address> {
    const { data, error } = await supabase
      .from('addresses')
      .insert({ ...address, user_id: userId })
      .select()
      .single();
    
    if (error) throw error;
    return data;
  }

  async updateAddress(id: string, updates: Partial<Address>): Promise<void> {
    const { error } = await supabase
      .from('addresses')
      .update(updates)
      .eq('id', id);
    
    if (error) throw error;
  }

  async deleteAddress(id: string): Promise<void> {
    const { error } = await supabase
      .from('addresses')
      .delete()
      .eq('id', id);
    
    if (error) throw error;
  }
}

export const addressService = new AddressService();
