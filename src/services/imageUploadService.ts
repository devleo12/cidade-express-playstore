import { supabase } from '@/integrations/supabase/client';

class ImageUploadService {
  /**
   * Faz upload de uma imagem para o bucket do Supabase
   */
  async uploadImage(file: File, folder: string = 'images'): Promise<string> {
    try {
      const companyMedia = folder === 'logos' || folder === 'banners';
      const bucket = companyMedia ? 'company-images' : 'images';
      const { data: auth } = companyMedia ? await supabase.auth.getUser() : { data: { user: null } };
      if (companyMedia && !auth.user) throw new Error('Usuário não autenticado');
      // Gerar nome único para o arquivo
      const fileExt = file.name.split('.').pop();
      const prefix = companyMedia ? `${auth.user!.id}/${folder}` : folder;
      const fileName = `${prefix}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
      
      // Fazer upload
      const { data, error } = await supabase.storage
        .from(bucket)
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false
        });
      
      if (error) {
        console.error('Erro no upload:', error);
        if (companyMedia) throw error;
        // Se o bucket não existir, retornar URL base64 temporária
        return this.fileToBase64(file);
      }
      
      // Obter URL pública
      const { data: urlData } = supabase.storage
        .from(bucket)
        .getPublicUrl(data.path);
      
      return urlData.publicUrl;
    } catch (error) {
      console.error('Erro ao fazer upload:', error);
      // Fallback para base64
      return this.fileToBase64(file);
    }
  }

  /**
   * Converte arquivo para base64 (fallback)
   */
  private fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (error) => reject(error);
    });
  }

  /**
   * Deleta uma imagem do bucket
   */
  async deleteImage(url: string): Promise<boolean> {
    try {
      // Extrair path da URL
      const urlObj = new URL(url);
      const pathMatch = urlObj.pathname.match(/\/storage\/v1\/object\/public\/images\/(.+)/);
      
      if (!pathMatch) return false;
      
      const path = pathMatch[1];
      
      const { error } = await supabase.storage
        .from('images')
        .remove([path]);
      
      return !error;
    } catch (error) {
      console.error('Erro ao deletar imagem:', error);
      return false;
    }
  }

  /**
   * Valida se o arquivo é uma imagem válida
   */
  validateImage(file: File): { valid: boolean; error?: string } {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    const maxSize = 5 * 1024 * 1024; // 5MB
    
    if (!validTypes.includes(file.type)) {
      return { valid: false, error: 'Formato de imagem inválido. Use JPG, PNG ou WebP.' };
    }
    
    if (file.size > maxSize) {
      return { valid: false, error: 'A imagem deve ter no máximo 5MB.' };
    }
    
    return { valid: true };
  }
}

export const imageUploadService = new ImageUploadService();
