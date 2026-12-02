import { readCatalogPages } from '@/lib/catalog-search';
import { PUBLIC_COMPANY_COLUMNS } from '@/lib/public-company';
import { supabase } from '@/integrations/supabase/client';
import { isCompanyCurrentlyOpen } from '@/lib/businessHours';

// Helper para simular delay em desenvolvimento
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const normalizeCompany = (company: any) => ({
  ...company,
  ownerId: company.owner_id,
  logoUrl: company.logo_url,
  bannerUrl: company.banner_url,
  reviewCount: company.review_count,
  isOpen: company.is_open,
  accept_orders_outside_hours: company.accept_orders_outside_hours === true,
  deliveryTime: company.delivery_time,
  deliveryFee: Number(company.delivery_fee ?? 0),
  minOrder: Number(company.min_order ?? 0),
  openingTime: company.opening_time,
  weeklyHours: company.weekly_hours,
  closingTime: company.closing_time,
  daysOpen: company.days_open,
  rating: Number(company.rating ?? 0),
});

// Auth API
export const authApi = {
  login: async (email: string, password: string, captchaToken: string) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
        options: { captchaToken },
      });

      if (error) throw error;

      // Buscar dados do usuário
      const { data: userData } = await supabase
        .from('users')
          .select('*, variations:product_variations(*), addons:product_addons(*)')
        .eq('id', data.user.id)
        .maybeSingle();

      return {
        data: {
          user: userData ? {
            id: userData.id,
            name: userData.name,
            email: userData.email,
            phone: userData.phone,
            role: userData.user_type,
          } : { id: data.user.id, email: data.user.email, role: 'client' },
          token: data.session.access_token
        } 
      };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao fazer login');
    }
  },
  
  register: async (data: { name: string; email: string; password: string; captchaToken: string; phone?: string; userType: string }) => {
    try {
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: {
          captchaToken: data.captchaToken,
          data: {
            name: data.name,
            phone: data.phone,
          }
        }
      });

      if (authError) throw authError;
      if (!authData.user) throw new Error('Erro ao criar usuário');

      // Criar registro na tabela users
      const { data: userData, error: userError } = await supabase
        .from('users')
        .insert({
          id: authData.user.id,
          name: data.name,
          email: data.email,
          phone: data.phone || null,
          password: data.password, // Em produção, usar hash
          user_type: data.userType,
        })
        .select()
        .single();

      if (userError) throw userError;

      return { 
        data: { 
          user: {
            id: userData.id,
            name: userData.name,
            email: userData.email,
            phone: userData.phone,
            role: userData.user_type,
          },
          token: authData.session?.access_token || ''
        } 
      };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao fazer cadastro');
    }
  },
  
  getProfile: async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data, error } = await supabase
        .from('users')
          .select('*, variations:product_variations(*), addons:product_addons(*)')
        .eq('id', user.id)
        .maybeSingle();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao buscar perfil');
    }
  },
};

// Companies API
export const companiesApi = {
  getAll: async (params?: { category?: string; isOpen?: boolean }) => {
    try {
      let query = supabase
        .from('public_companies')
        .select(PUBLIC_COMPANY_COLUMNS)
        .order('rating', { ascending: false }).order('id', { ascending: true });

      if (params?.category) {
        query = query.eq('category', params.category);
      }
      if (params?.isOpen !== undefined) {
        query = query.eq('is_open', params.isOpen);
      }

      const data = await readCatalogPages((from, to) => query.range(from, to));
      const companies = (data || []).map((c: any) => {
        const normalized = normalizeCompany(c);
        return { ...normalized, isCurrentlyOpen: isCompanyCurrentlyOpen(c) };
      });
      return { data: companies };
    } catch (error: any) {
      console.error('Erro ao buscar empresas:', error);
      return { data: [] };
    }
  },
  
  getById: async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('public_companies')
        .select(PUBLIC_COMPANY_COLUMNS)
        .eq('id', id)
        .single();

      if (error) throw error;
      const company = data ? { ...normalizeCompany(data), isCurrentlyOpen: isCompanyCurrentlyOpen(data) } : data;
      return { data: company };
    } catch (error: any) {
      console.error('Erro ao buscar empresa:', error);
      return { data: null };
    }
  },
  
  getMyCompany: async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data, error } = await supabase
        .from('companies')
        .select('*')
        .eq('owner_id', user.id);

      if (error) throw error;
      const companies = (data || []).map((c: any) => {
        const normalized = normalizeCompany(c);
        return { ...normalized, isCurrentlyOpen: isCompanyCurrentlyOpen(c) };
      });
      return { data: companies };
    } catch (error: any) {
      console.error('Erro ao buscar empresa:', error);
      return { data: [] };
    }
  },
  
  create: async (data: any) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: company, error } = await supabase
        .from('companies')
        .insert({
          ...data,
          owner_id: user.id,
        })
        .select()
        .single();

      if (error) throw error;
      return { data: company };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao criar empresa');
    }
  },
  
  update: async (id: string, data: any) => {
    try {
      const { data: company, error } = await supabase
        .from('companies')
        .update(data)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return { data: company };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao atualizar empresa');
    }
  },
};

// Products API
export const productsApi = {
  getSearchCatalog: async () => {
    const data = await readCatalogPages((from, to) => supabase.from('products')
      .select('id,company_id,name,description,category,price,image,is_available')
      .eq('is_available', true).order('id', { ascending: true }).range(from, to));
    return { data };
  },
  getAll: async (params?: { companyId?: string; category?: string; isAvailable?: boolean }) => {
    try {
      let query = supabase
        .from('products')
        .select(`
          *,
          variations:product_variations(id, product_id, name, price_adjustment, stock, is_available, position),
          addons:product_addons(id, product_id, name, price, is_available, position)
        `)
        .order('created_at', { ascending: false });

      if (params?.companyId) {
        query = query.eq('company_id', params.companyId);
      }
      if (params?.category) {
        query = query.eq('category', params.category);
      }
      if (params?.isAvailable !== undefined) {
        query = query.eq('is_available', params.isAvailable);
      }

      const { data, error } = await query;
      if (error) throw error;
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar produtos:', error);
      return { data: [] };
    }
  },

  getByCompany: async (companyId: string) => {
    try {
      const query = supabase
        .from('products')
        .select(`
          *,
          variations:product_variations(id, product_id, name, price_adjustment, stock, is_available, position),
          addons:product_addons(id, product_id, name, price, is_available, position)
        `)
        .eq('company_id', companyId)
        .order('created_at', { ascending: false }).order('id', { ascending: true });

      const data = await readCatalogPages((from, to) => query.range(from, to));
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar produtos:', error);
      return { data: [] };
    }
  },

  getById: async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('products')
        .select(`
          *,
          variations:product_variations(id, product_id, name, price_adjustment, stock, is_available, position),
          addons:product_addons(id, product_id, name, price, is_available, position)
        `)
        .eq('id', id)
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      console.error('Erro ao buscar produto:', error);
      return { data: null };
    }
  },
  
  create: async (data: any) => {
    try {
      const { data: product, error } = await supabase
        .from('products')
        .insert(data)
        .select()
        .single();

      if (error) throw error;
      return { data: product };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao criar produto');
    }
  },
  
  update: async (id: string, data: any) => {
    try {
      const { data: product, error } = await supabase
        .from('products')
        .update(data)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return { data: product };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao atualizar produto');
    }
  },
  
  delete: async (id: string) => {
    try {
      const { error } = await supabase
        .from('products')
        .delete()
        .eq('id', id);

      if (error) throw error;
      return { data: { success: true } };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao excluir produto');
    }
  },
};

// Orders API
export const ordersApi = {
  getAll: async (params?: { status?: string }) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      
      let query = supabase
        .from('orders')
        .select(`
          *,
          company:order_companies(name),
          client:users!orders_client_id_fkey(name),
          items:order_items(*, product:products(name))
        `)
        .order('created_at', { ascending: false });

      if (params?.status) {
        query = query.eq('status', params.status);
      }

      const { data, error } = await query;
      if (error) throw error;
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar pedidos:', error);
      return { data: [] };
    }
  },
  
  getById: async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('orders')
        .select(`
          *,
          company:order_companies(name, address, latitude, longitude),
          client:users!orders_client_id_fkey(name, address, latitude, longitude),
          courier:order_couriers(id, user_id, name, phone),
          items:order_items(*, product:products(name, price))
        `)
        .eq('id', id)
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      console.error('Erro ao buscar pedido:', error);
      return { data: null };
    }
  },
  
  create: async (data: { companyId: string; items: Array<{ productId: string; quantity: number; price: number }>; deliveryAddress: string; deliveryFee: number }) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      // Validate UUID format for companyId
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(data.companyId)) {
        throw new Error(`ID da empresa inválido: ${data.companyId}. Certifique-se de que não está usando dados de teste (mock).`);
      }

      const subtotal = data.items.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);
      const totalPrice = subtotal + Number(data.deliveryFee);

      // Criar pedido com seleção explícita para evitar select=*
      const { data: order, error: orderError } = await supabase
        .from('orders')
        .insert({
          client_id: user.id,
          company_id: data.companyId,
          status: 'pending',
          total_price: totalPrice,
          delivery_fee: Number(data.deliveryFee),
          delivery_address: data.deliveryAddress,
        })
        .select('id, status')
        .single();

      if (orderError) throw orderError;

      // Criar itens do pedido
      const orderItems = data.items.map(item => ({
        order_id: order.id,
        product_id: item.productId,
        quantity: Number(item.quantity),
        price: Number(item.price),
      }));

      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(orderItems);

      if (itemsError) throw itemsError;

      return { data: order };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao criar pedido');
    }
  },
  
  updateStatus: async (id: string, status: string) => {
    try {
      const { data, error } = await supabase
        .from('orders')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('id, status')
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao atualizar status');
    }
  },
};

// Couriers API
export const couriersApi = {
  register: async (data: { vehicleType: string; document?: string }) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: courier, error } = await supabase
        .from('couriers')
        .insert({
          user_id: user.id,
          vehicle_type: data.vehicleType,
          document: data.document,
          availability_status: 'offline',
          is_online: false,
        })
        .select()
        .single();

      if (error) throw error;
      return { data: courier };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao registrar entregador');
    }
  },
  
  getAvailable: async () => {
    const { data, error } = await supabase.from('courier_order_offers').select('*').order('created_at', { ascending: true }).limit(100);
    if (error) throw error;
    return { data: data || [] };
  },

  getProfile: async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;

      const { data, error } = await supabase
        .from('couriers')
        .select(`
          *,
          user:users(name, phone)
        `)
        .eq('user_id', user.id)
        .single();

      if (error) {
        console.error('Erro ao buscar perfil do entregador:', error);
        return null;
      }
      return { data };
    } catch (error: any) {
      console.error('Erro ao buscar perfil do entregador:', error);
      return { data: null };
    }
  },
  
  getAll: async () => {
    try {
      const { data, error } = await supabase
        .from('couriers')
        .select(`
          *,
          user:users(name, email, phone)
        `)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar entregadores:', error);
      return { data: [] };
    }
  },
  
  updateOnlineStatus: async (isOnline: boolean) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: courier } = await supabase
        .from('couriers')
        .select('id')
        .eq('user_id', user.id)
        .single();

      if (!courier) throw new Error('Perfil de entregador não encontrado');

      const { data, error } = await supabase
        .from('couriers')
        .update({ 
          is_online: isOnline,
          availability_status: isOnline ? 'online' : 'offline',
        })
        .eq('id', courier.id)
        .select()
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao atualizar status');
    }
  },
  
  setStatus: async (status: 'offline' | 'online' | 'busy') => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: courier } = await supabase
        .from('couriers')
        .select('id')
        .eq('user_id', user.id)
        .single();

      if (!courier) throw new Error('Perfil de entregador não encontrado');

      const { data, error } = await supabase
        .from('couriers')
        .update({ 
          status,
          is_online: status === 'online' || status === 'busy',
        })
        .eq('id', courier.id)
        .select()
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao atualizar status');
    }
  },
  
  acceptDelivery: async (orderId: string) => {
    const { data, error } = await supabase.rpc('claim_delivery', { p_order_id: orderId });
    if (error) throw error;
    return { data };
  },

  completeDelivery: async (orderId: string, deliveryCode?: string) => {
    if (!/^(?:[0-9]{4}|[0-9]{6})$/.test(deliveryCode?.trim() || '')) throw new Error('Informe o código de recebimento do cliente.');
    const { data, error } = await supabase.rpc('confirm_delivery', { p_order_id: orderId, p_code: deliveryCode!.trim() });
    if (error) throw error;
    if (data !== true) throw new Error('Código inválido ou limite de tentativas atingido.');
    return { data };
  },

  updateLocation: async (latitude: number, longitude: number) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { data: null };

      const { data: courier } = await supabase
        .from('couriers')
        .select('id')
        .eq('user_id', user.id)
        .single();

      if (!courier) return { data: null };

      const { data, error } = await supabase
        .from('couriers')
        .update({ 
          latitude, 
          longitude,
          last_location_update: new Date().toISOString(),
        })
        .eq('id', courier.id)
        .select()
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      console.error('Erro ao atualizar localização:', error);
      return { data: null };
    }
  },
  
  getNearby: async (latitude: number, longitude: number, radius: number = 5) => {
    try {
      const { data, error } = await supabase
        .from('couriers')
        .select(`
          *,
          user:users(name, phone)
        `)
        .eq('status', 'online')
        .eq('is_online', true);

      if (error) throw error;
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar entregadores próximos:', error);
      return { data: [] };
    }
  },
};

// Reviews API
export const reviewsApi = {
  create: async (data: { orderId: string; companyId?: string; courierId?: string; companyRating?: number; courierRating?: number; comment?: string }) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: existingReview, error: existingError } = await supabase
        .from('reviews')
        .select('*')
        .eq('order_id', data.orderId)
        .maybeSingle();

      if (existingError) throw existingError;
      if (existingReview) {
        throw new Error('Pedido ja avaliado');
      }

      const { data: review, error } = await supabase
        .from('reviews')
        .insert({
          order_id: data.orderId,
          client_id: user.id,
          company_id: data.companyId,
          courier_id: data.courierId,
          company_rating: data.companyRating,
          courier_rating: data.courierRating,
          comment: data.comment,
        })
        .select()
        .single();

      if (error) {
        if (error.code === '23505') throw new Error('Pedido ja avaliado');
        throw error;
      }
      
            // Atualizar média da empresa
            const companyId = data.companyId;
            const courierId = data.courierId;
            if (companyId && data.companyRating) {
              await reviewsApi.updateCompanyRating(companyId);
            }
      
            // Atualizar média do entregador
            if (courierId && data.courierRating) {
              await reviewsApi.updateCourierRating(courierId);
            }
      
            return { data: review };
          } catch (error: any) {
      throw new Error(error.message || 'Erro ao criar avaliação');
    }
  },

  updateCompanyRating: async (companyId: string) => {
      try {
        const { data: reviews } = await supabase
          .from('reviews')
          .select('company_rating')
          .eq('company_id', companyId)
          .not('company_rating', 'is', null);
  
        const reviewList = reviews ?? [];
        if (reviewList.length > 0) {
          const avgRating = reviewList.reduce((sum, r) => sum + (r.company_rating ?? 0), 0) / reviewList.length;
  
          await supabase
            .from('companies')
            .update({ rating: avgRating, review_count: reviewList.length })
            .eq('id', companyId);
        }
      } catch (error) {
        console.error('Erro ao atualizar rating da empresa:', error);
      }
    },
  
    updateCourierRating: async (courierId: string) => {
      try {
        const { data: reviews } = await supabase
          .from('reviews')
          .select('courier_rating')
          .eq('courier_id', courierId)
          .not('courier_rating', 'is', null);
  
        const reviewList = reviews ?? [];
        if (reviewList.length > 0) {
          const avgRating = reviewList.reduce((sum, r) => sum + (r.courier_rating ?? 0), 0) / reviewList.length;
  
          await supabase
            .from('couriers')
            .update({ rating: avgRating })
            .eq('id', courierId);
        }
      } catch (error) {
        console.error('Erro ao atualizar rating do entregador:', error);
      }
    },
  
  getByCompany: async (companyId: string) => {
    try {
      const { data, error } = await supabase
        .from('public_reviews')
        .select('id,company_id,company_rating,comment,created_at')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar avaliações:', error);
      return { data: [] };
    }
  },
};

// Users API (for admin)
export const usersApi = {
  getAll: async () => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: data || [] };
    } catch (error: any) {
      console.error('Erro ao buscar usuários:', error);
      return { data: [] };
    }
  },
  
  getById: async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      return { data };
    } catch (error: any) {
      console.error('Erro ao buscar usuário:', error);
      return { data: null };
    }
  },
  
  updateStatus: async (id: string, status: string) => {
    try {
      // Em produção, você pode adicionar um campo status aos usuários
      return { data: { id, status } };
    } catch (error: any) {
      throw new Error(error.message || 'Erro ao atualizar status');
    }
  },
};
