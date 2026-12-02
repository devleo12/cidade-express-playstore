import { supabase } from '@/integrations/supabase/client';

export interface PlatformSettings {
  id: string;
  platform_name: string;
  main_city: string;
  base_delivery_fee: number;
  extra_km_fee: number;
  included_delivery_km: number;
  platform_fee_percent: number;
  courier_fee_percent: number;
  created_at: string;
  updated_at: string;
}

export interface City {
  id: string;
  name: string;
  state: string;
  active: boolean;
  created_at: string;
}

class PlatformService {
  // Configurações da plataforma
  async getSettings(): Promise<PlatformSettings | null> {
    const { data, error } = await supabase
      .from('platform_settings')
      .select('*')
      .limit(1)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw error;
    }

    return data;
  }

  async updateSettings(settings: {
    platform_name?: string;
    main_city?: string;
    base_delivery_fee?: number;
    extra_km_fee?: number;
    included_delivery_km?: number;
    platform_fee_percent?: number;
    courier_fee_percent?: number;
  }): Promise<PlatformSettings> {
    // Buscar configuração existente
    const existing = await this.getSettings();

    if (existing) {
      const { data, error } = await supabase
        .from('platform_settings')
        .update({
          ...settings,
          updated_at: new Date().toISOString()
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (error) throw error;
      return data;
    } else {
      // Criar nova configuração
      const { data, error } = await supabase
        .from('platform_settings')
        .insert({
          platform_name: settings.platform_name || 'Cidade Express',
          main_city: settings.main_city || 'São Paulo',
          base_delivery_fee: settings.base_delivery_fee ?? 5,
          extra_km_fee: settings.extra_km_fee ?? 0.5,
          included_delivery_km: settings.included_delivery_km ?? 3,
          platform_fee_percent: settings.platform_fee_percent ?? 10,
          courier_fee_percent: settings.courier_fee_percent ?? 100
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    }
  }

  // Cidades
  async getCities(): Promise<City[]> {
    const { data, error } = await supabase
      .from('cities')
      .select('*')
      .eq('active', true)
      .order('name', { ascending: true });

    if (error) throw error;
    return data || [];
  }

  async getAllCities(): Promise<City[]> {
    const { data, error } = await supabase
      .from('cities')
      .select('*')
      .order('name', { ascending: true });

    if (error) throw error;
    return data || [];
  }

  async createCity(city: { name: string; state: string; active?: boolean }): Promise<City> {
    const { data, error } = await supabase
      .from('cities')
      .insert({
        name: city.name,
        state: city.state,
        active: city.active ?? true
      })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async updateCity(id: string, city: { name?: string; state?: string; active?: boolean }): Promise<City> {
    const { data, error } = await supabase
      .from('cities')
      .update(city)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async deleteCity(id: string): Promise<void> {
    const { error } = await supabase
      .from('cities')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  async toggleCityActive(id: string, isActive: boolean): Promise<City> {
    const { data, error } = await supabase
      .from('cities')
      .update({ active: isActive })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }
}

export default new PlatformService();
