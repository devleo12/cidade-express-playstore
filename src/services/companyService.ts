import { PUBLIC_COMPANY_COLUMNS } from '@/lib/public-company';
import { supabase } from '@/integrations/supabase/client';
import { Company } from '@/lib/types';
import { imageUploadService } from './imageUploadService';
import { isCompanyCurrentlyOpen, type WeeklyHours } from '@/lib/businessHours';

export interface CreateCompanyRequest {
  name: string;
  description?: string;
  category: string;
  address?: string;
  city?: string;
  state?: string;
  cep?: string;
  phone?: string;
  email?: string;
  cnpj?: string;
  logo?: File;
  banner?: File;
  deliveryFee?: number;
  minOrder?: number;
  openingTime?: string;
  closingTime?: string;
  daysOpen?: number[];
}

export interface CompanyFilters {
  category?: string;
  city?: string;
  isOpen?: boolean;
  status?: string;
}

class CompanyService {
  async getAll(filters?: { 
    category?: string; 
    city?: string; 
    isOpen?: boolean;
    status?: string;
  }): Promise<Company[]> {
    let query = supabase
      .from('public_companies')
      .select(PUBLIC_COMPANY_COLUMNS)
      .eq('status', 'aprovado') // Só mostrar aprovadas para clientes
      .order('name', { ascending: true });

    if (filters?.category) {
      query = query.eq('category', filters.category);
    }
    if (filters?.city) {
      query = query.eq('city', filters.city);
    }
    if (filters?.isOpen !== undefined) {
      query = query.eq('is_open', filters.isOpen);
    }

    const { data, error } = await query;

    if (error) throw error;

    return (data || []).map((company) => this.mapCompany(company));
  }

  async getById(id: string): Promise<Company | null> {
    // Validar ID antes de fazer a requisição
    if (!id || id === ':id' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      console.error('ID inválido:', id);
      return null;
    }

    const { data, error } = await supabase
      .from('public_companies')
      .select(PUBLIC_COMPANY_COLUMNS)
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw error;
    }

    return this.mapCompany(data);
  }

  async getMyCompany(): Promise<Company[]> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Usuário não autenticado');

    const { data, error } = await supabase
      .from('companies')
      .select('*')
      .eq('owner_id', user.id);

    if (error) throw error;

    return (data || []).map((company) => this.mapCompany(company));
  }

  async create(data: {
    name: string;
    description?: string;
    category: string;
    address?: string;
    city?: string;
    state?: string;
    cep?: string;
    phone?: string;
    email?: string;
    cnpj?: string;
    logo?: File;
    banner?: File;
    deliveryFee?: number;
    minOrder?: number;
    openingTime?: string;
    closingTime?: string;
    daysOpen?: number[];
    weeklyHours?: WeeklyHours;
  }): Promise<Company> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Usuário não autenticado');

    let logoUrl: string | undefined;
    let bannerUrl: string | undefined;

    if (data.logo) {
      logoUrl = await imageUploadService.uploadImage(data.logo, 'logos');
    }
    if (data.banner) {
      bannerUrl = await imageUploadService.uploadImage(data.banner, 'banners');
    }

    // Buscar taxa da plataforma (nunca deixar a empresa definir)
    let platformDeliveryFee = 3.99;
    try {
      const { data: ps } = await supabase
        .from('platform_settings').select('base_delivery_fee').limit(1).single();
      if (ps?.base_delivery_fee) platformDeliveryFee = ps.base_delivery_fee;
    } catch { /* usar fallback */ }

    const { data: company, error } = await supabase
      .from('companies')
      .insert({
        owner_id: user.id,
        name: data.name,
        description: data.description,
        category: data.category,
        address: data.address,
        city: data.city,
        state: data.state,
        cep: data.cep,
        phone: data.phone,
        email: data.email,
        cnpj: data.cnpj,
        logo_url: logoUrl,
        banner_url: bannerUrl,
        delivery_fee: platformDeliveryFee,
        min_order: data.minOrder,
        opening_time: data.openingTime,
        closing_time: data.closingTime,
        days_open: data.daysOpen,
        status: 'pendente',
        is_open: false,
        rating: 0,
        review_count: 0
      })
      .select()
      .single();

    if (error) throw error;

    return this.mapCompany(company);
  }

  async update(id: string, data: {
    name?: string;
    description?: string;
    category?: string;
    address?: string;
    city?: string;
    state?: string;
    cep?: string;
    phone?: string;
    email?: string;
    cnpj?: string;
    logo?: File;
    banner?: File;
    deliveryFee?: number;
    deliveryTime?: string;
    minOrder?: number;
    isOpen?: boolean;
    openingTime?: string;
    closingTime?: string;
    daysOpen?: number[];
    weeklyHours?: WeeklyHours;
    logoUrl?: string;
    bannerUrl?: string;
  }): Promise<Company> {
    const updateData: any = {};

    if (data.name !== undefined) updateData.name = data.name;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.category !== undefined) updateData.category = data.category;
    if (data.address !== undefined) updateData.address = data.address;
    if (data.city !== undefined) updateData.city = data.city;
    if (data.state !== undefined) updateData.state = data.state;
    if (data.cep !== undefined) updateData.cep = data.cep;
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.email !== undefined) updateData.email = data.email;
    if (data.cnpj !== undefined) updateData.cnpj = data.cnpj;
    // delivery_fee é controlada pelo admin — nunca atualizar aqui
    if (data.deliveryTime !== undefined) updateData.delivery_time = data.deliveryTime;
    if (data.minOrder !== undefined) updateData.min_order = data.minOrder;
    if (data.isOpen !== undefined) updateData.is_open = data.isOpen;
    if (data.openingTime !== undefined) updateData.opening_time = data.openingTime;
    if (data.closingTime !== undefined) updateData.closing_time = data.closingTime;
    if (data.weeklyHours !== undefined) updateData.weekly_hours = data.weeklyHours;
    if (data.daysOpen !== undefined) updateData.days_open = data.daysOpen;
    if (data.logoUrl !== undefined) updateData.logo_url = data.logoUrl;
    if (data.bannerUrl !== undefined) updateData.banner_url = data.bannerUrl;

    if (data.logo) {
      updateData.logo_url = await imageUploadService.uploadImage(data.logo, 'logos');
    }
    if (data.banner) {
      updateData.banner_url = await imageUploadService.uploadImage(data.banner, 'banners');
    }

    const { data: company, error } = await supabase
      .from('companies')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    return this.mapCompany(company);
  }

  async uploadLogo(id: string, file: File): Promise<string> {
    const url = await imageUploadService.uploadImage(file, 'logos');
    await supabase
      .from('companies')
      .update({ logo_url: url })
      .eq('id', id);
    return url;
  }

  async uploadBanner(id: string, file: File): Promise<string> {
    const url = await imageUploadService.uploadImage(file, 'banners');
    await supabase
      .from('companies')
      .update({ banner_url: url })
      .eq('id', id);
    return url;
  }

  async toggleOpen(id: string): Promise<boolean> {
    // Buscar status atual
    const { data: company, error: fetchError } = await supabase
      .from('companies')
      .select('is_open')
      .eq('id', id)
      .single();

    if (fetchError) throw fetchError;

    const newStatus = !company.is_open;

    const { error } = await supabase
      .from('companies')
      .update({ is_open: newStatus })
      .eq('id', id);

    if (error) throw error;

    return newStatus;
  }

  async updateLocation(id: string, latitude: number, longitude: number): Promise<void> {
    const { error } = await supabase
      .from('companies')
      .update({ latitude, longitude })
      .eq('id', id);

    if (error) throw error;
  }

  async getCategories(): Promise<string[]> {
    const { data, error } = await supabase
      .from('public_companies')
      .select('category')
      .eq('status', 'aprovado');

    if (error) throw error;

    const categories = [...new Set((data || []).map(c => c.category))];
    return categories.sort();
  }

  async getCities(): Promise<string[]> {
    const { data, error } = await supabase
      .from('public_companies')
      .select('city')
      .eq('status', 'aprovado')
      .not('city', 'is', null);

    if (error) throw error;

    const cities = [...new Set((data || []).map(c => c.city).filter(Boolean))];
    return cities.sort();
  }

  // Verificar se a empresa está aberta agora.
  // Delega para a fonte única de verdade (lib/businessHours).
  isCompanyOpen(company: Company): boolean {
    return isCompanyCurrentlyOpen(company);
  }

  private mapCompany(data: any): Company {
    const company: Company = {
      id: data.id,
      ownerId: data.owner_id,
      name: data.name,
      description: data.description,
      category: data.category,
      address: data.address,
      city: data.city,
      state: data.state,
      cep: data.cep,
      phone: data.phone,
      email: data.email,
      cnpj: data.cnpj,
      logoUrl: data.logo_url,
      bannerUrl: data.banner_url,
      rating: Number(data.rating || 0),
      reviewCount: data.review_count || 0,
      isOpen: data.is_open === true,
      accept_orders_outside_hours: data.accept_orders_outside_hours === true,
      deliveryFee: Number(data.delivery_fee || 0),
      minOrder: data.min_order ? Number(data.min_order) : undefined,
      latitude: data.latitude ? Number(data.latitude) : undefined,
      longitude: data.longitude ? Number(data.longitude) : undefined,
      openingTime: data.opening_time,
      closingTime: data.closing_time,
      daysOpen: data.days_open,
      weeklyHours: data.weekly_hours,
      status: data.status,
      createdAt: data.created_at
    };

    // isCurrentlyOpen: calculado pela fonte única de verdade (lib/businessHours),
    // que já considera status aprovado, horário, dias e fuso de Brasília.
    company.isCurrentlyOpen = isCompanyCurrentlyOpen(company);

    return company;
  }
}

export default new CompanyService();
export const companyService = new CompanyService();
export type { Company } from '@/lib/types';
