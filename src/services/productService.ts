import { supabase } from '@/integrations/supabase/client';
import { imageUploadService } from './imageUploadService';

export interface CreateProductRequest {
  companyId: string;
  name: string;
  description?: string;
  price: number;
  image?: File;
  category?: string;
  stock?: number;
  isAvailable?: boolean;
  variations?: { name: string; priceAdjustment: number }[];
  addons?: { name: string; price: number }[];
}

export interface ProductFilters {
  category?: string;
  isAvailable?: boolean;
}

export interface Product {
  id: string;
  companyId: string;
  name: string;
  description?: string;
  price: number;
  image?: string;
  images?: string[];
  category?: string;
  stock: number;
  isAvailable: boolean;
  variations?: ProductVariation[];
  addons?: ProductAddon[];
  createdAt?: string;
}

export interface ProductVariation {
  id: string;
  productId: string;
  name: string;
  priceAdjustment: number;
  stock?: number | null;
  isAvailable: boolean;
  position: number;
}

export interface ProductAddon {
  id: string;
  productId: string;
  name: string;
  price: number;
  isAvailable: boolean;
  position: number;
}

class ProductService {
  async getByCompany(companyId: string): Promise<Product[]> {
    const { data, error } = await supabase
      .from('products')
      .select(`
        *,
        variations:product_variations(*),
        addons:product_addons(*)
      `)
      .eq('company_id', companyId)
      .order('name', { ascending: true });

    if (error) throw error;

    return (data || []).map((product) => this.mapProduct(product));
  }

  async getById(id: string): Promise<Product | null> {
    // Validar ID antes de fazer a requisição
    if (!id || id === ':id' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      console.error('ID inválido:', id);
      return null;
    }

    const { data, error } = await supabase
      .from('products')
      .select(`
        *,
        variations:product_variations(*),
        addons:product_addons(*)
      `)
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw error;
    }

    return this.mapProduct(data);
  }

  async create(data: {
    companyId: string;
    name: string;
    description?: string;
    price: number;
    image?: File;
    category?: string;
    stock?: number;
    isAvailable?: boolean;
    variations?: { name: string; priceAdjustment: number }[];
    addons?: { name: string; price: number }[];
  }): Promise<Product> {
    let imageUrl: string | undefined;

    if (data.image) {
      imageUrl = await imageUploadService.uploadImage(data.image, 'products');
    }

    const { data: product, error } = await supabase
      .from('products')
      .insert({
        company_id: data.companyId,
        name: data.name,
        description: data.description,
        price: data.price,
        image: imageUrl,
        category: data.category,
        stock: data.stock ?? 0,
        is_available: data.isAvailable ?? true
      })
      .select()
      .single();

    if (error) throw error;

    // Criar variações
    if (data.variations && data.variations.length > 0) {
      const variationsData = data.variations.map((v, index) => ({
        product_id: product.id,
        name: v.name,
        price_adjustment: v.priceAdjustment,
        position: index
      }));

      await supabase.from('product_variations').insert(variationsData);
    }

    // Criar adicionais
    if (data.addons && data.addons.length > 0) {
      const addonsData = data.addons.map((a, index) => ({
        product_id: product.id,
        name: a.name,
        price: a.price,
        position: index
      }));

      await supabase.from('product_addons').insert(addonsData);
    }

    return this.getById(product.id) as Promise<Product>;
  }

  async update(id: string, data: {
    name?: string;
    description?: string;
    price?: number;
    image?: File;
    category?: string;
    stock?: number;
    isAvailable?: boolean;
  }): Promise<Product> {
    const updateData: any = {};

    if (data.name !== undefined) updateData.name = data.name;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.price !== undefined) updateData.price = data.price;
    if (data.category !== undefined) updateData.category = data.category;
    if (data.stock !== undefined) updateData.stock = data.stock;
    if (data.isAvailable !== undefined) updateData.is_available = data.isAvailable;

    if (data.image) {
      updateData.image = await imageUploadService.uploadImage(data.image, 'products');
    }

    const { error } = await supabase
      .from('products')
      .update(updateData)
      .eq('id', id);

    if (error) throw error;

    return this.getById(id) as Promise<Product>;
  }

  async toggleAvailability(id: string, isAvailable: boolean): Promise<Product> {
    const { error } = await supabase
      .from('products')
      .update({ is_available: isAvailable })
      .eq('id', id);

    if (error) throw error;

    return this.getById(id) as Promise<Product>;
  }

  async delete(id: string): Promise<void> {
    // Deletar variações e adicionais primeiro
    await supabase.from('product_variations').delete().eq('product_id', id);
    await supabase.from('product_addons').delete().eq('product_id', id);

    const { error } = await supabase
      .from('products')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  async updateAvailability(id: string, isAvailable: boolean): Promise<void> {
    const { error } = await supabase
      .from('products')
      .update({ is_available: isAvailable })
      .eq('id', id);

    if (error) throw error;
  }

  // Variações
  async addVariation(productId: string, data: { name: string; priceAdjustment: number }): Promise<ProductVariation> {
    const { data: variation, error } = await supabase
      .from('product_variations')
      .insert({
        product_id: productId,
        name: data.name,
        price_adjustment: data.priceAdjustment
      })
      .select()
      .single();

    if (error) throw error;

    return {
      id: variation.id,
      productId: variation.product_id,
      name: variation.name,
      priceAdjustment: Number(variation.price_adjustment),
      isAvailable: variation.is_available,
      position: variation.position
    };
  }

  async deleteVariation(variationId: string): Promise<void> {
    const { error } = await supabase
      .from('product_variations')
      .delete()
      .eq('id', variationId);

    if (error) throw error;
  }

  // Adicionais
  async addAddon(productId: string, data: { name: string; price: number }): Promise<ProductAddon> {
    const { data: addon, error } = await supabase
      .from('product_addons')
      .insert({
        product_id: productId,
        name: data.name,
        price: data.price
      })
      .select()
      .single();

    if (error) throw error;

    return {
      id: addon.id,
      productId: addon.product_id,
      name: addon.name,
      price: Number(addon.price),
      isAvailable: addon.is_available,
      position: addon.position
    };
  }

  async deleteAddon(addonId: string): Promise<void> {
    const { error } = await supabase
      .from('product_addons')
      .delete()
      .eq('id', addonId);

    if (error) throw error;
  }

  private mapProduct(data: any): Product {
    return {
      id: data.id,
      companyId: data.company_id,
      name: data.name,
      description: data.description,
      price: Number(data.price),
      image: data.image,
      images: data.images,
      category: data.category,
      stock: data.stock,
      isAvailable: data.is_available,
      createdAt: data.created_at,
      variations: (data.variations || []).map((v: any) => ({
        id: v.id,
        productId: v.product_id,
        name: v.name,
        priceAdjustment: Number(v.price_adjustment),
        stock: v.stock == null ? null : Number(v.stock),
        isAvailable: v.is_available,
        position: v.position
      })),
      addons: (data.addons || []).map((a: any) => ({
        id: a.id,
        productId: a.product_id,
        name: a.name,
        price: Number(a.price),
        isAvailable: a.is_available,
        position: a.position
      }))
    };
  }
}

export default new ProductService();
export const productService = new ProductService();
