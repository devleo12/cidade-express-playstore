import { supabase } from '@/integrations/supabase/client';
import { edgeFunctionErrorMessage } from '@/lib/edge-function-error';
import { IMAGE_SPECS, processImage, type ImageSelection, type ImageSurface } from '@/lib/image-system';

export interface ManagedImageResult {
  publicUrl: string;
  thumbnailUrl: string;
  path: string;
  thumbnailPath: string;
  metadata: Record<string, unknown>;
}

export async function uploadManagedImage(selection: ImageSelection, surface: ImageSurface, context: { companyId?: string; productId?: string } = {}) {
  const processed = await processImage(selection, IMAGE_SPECS[surface]);
  const body = new FormData();
  body.append('surface', surface);
  if (context.companyId) body.append('companyId', context.companyId);
  if (context.productId) body.append('productId', context.productId);
  body.append('metadata', JSON.stringify(processed.metadata));
  body.append('file', processed.file);
  body.append('thumbnail', processed.thumbnail);
  const { data, error } = await supabase.functions.invoke('media-upload', { body });
  if (error) {
    const message = await edgeFunctionErrorMessage(error, 'Falha no envio da imagem. Verifique se a função media-upload e a migração de imagens estão publicadas no Supabase.');
    throw new Error(message);
  }
  if (!data?.publicUrl || !data?.path) throw new Error(data?.error || 'O servidor não confirmou o upload da imagem.');
  return data as ManagedImageResult;
}
