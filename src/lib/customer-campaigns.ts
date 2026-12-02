import { normalizeBusinessCategory } from '@/lib/types';
import { supabase } from '@/integrations/supabase/client';

export const campaignSlots = {
  home_hero: 'Início · banner principal',
  home_cards: 'Início · cards de campanha',
  search: 'Busca · antes dos resultados',
} as const;

export const campaignFormats = {
  desktop_image: { label: 'Desktop', width: 1600, height: 480 },
  mobile_image: { label: 'Celular', width: 900, height: 540 },
  square_image: { label: 'Card quadrado', width: 800, height: 800 },
} as const;

export type CampaignSlot = keyof typeof campaignSlots;
export type CampaignFormat = keyof typeof campaignFormats;
export type Campaign = Record<CampaignFormat, string | null> & {
  id: string;
  placement: CampaignSlot;
  title: string;
  subtitle: string;
  button_label: string;
  destination: string;
  theme: 'plum' | 'teal' | 'orange';
  artwork_only: boolean;
  priority: number;
  enabled: boolean;
  starts_at: string | null;
  ends_at: string | null;
};

export const campaignCategory = normalizeBusinessCategory;

export function campaignDestination(value: string) {
  try {
    if (!/^\/(?!\/)/.test(value) || /[\\\s]/.test(value)) return null;
    const url = new URL(value, 'https://www.cidadeexpress.com.br');
    if (url.pathname === '/' || url.pathname === '/search') {
      if (url.hash || [...url.searchParams.keys()].some(key => key !== 'category' || url.pathname !== '/')) return null;
      if (url.search) {
        const category = campaignCategory(url.searchParams.get('category'));
        if (!category || url.searchParams.getAll('category').length !== 1) return null;
        return `/?category=${category}`;
      }
      return url.pathname + url.search;
    }
    const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
    if (!new RegExp(`^/store/${uuid}$`, 'i').test(url.pathname)) return null;
    if (url.search && !new RegExp(`^\\?product=${uuid}$`, 'i').test(url.search)) return null;
    if (url.hash && !['#ce-offers', '#ce-products'].includes(url.hash)) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

// The generated Supabase schema types are updated separately from migrations.
export const campaignsTable = () => supabase.from('ce_customer_campaigns' as never) as unknown as ReturnType<typeof supabase.from>;

export async function listCampaigns(slot?: CampaignSlot): Promise<Campaign[]> {
  let request = campaignsTable().select('*').order('priority', { ascending: true }).order('id');
  if (slot) {
    const now = new Date().toISOString();
    request = request.eq('placement', slot).eq('enabled', true)
      .or(`starts_at.is.null,starts_at.lte.${now}`).or(`ends_at.is.null,ends_at.gt.${now}`).limit(12);
  }
  const { data, error } = await request;
  if (error) throw error;
  return (data ?? []) as unknown as Campaign[];
}

export async function uploadCampaignImage(id: string, variant: CampaignFormat, file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error('Envie JPG, PNG ou WebP com até 5 MB.');
  }
  const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(file) : null;
  const objectUrl = bitmap ? null : URL.createObjectURL(file);
  const image = bitmap || await new Promise<HTMLImageElement>((resolve, reject) => {
    const preview = new Image();
    preview.onload = () => resolve(preview);
    preview.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    preview.src = objectUrl!;
  }).finally(() => URL.revokeObjectURL(objectUrl!));
  const { width, height } = campaignFormats[variant];
  const ratio = image.width / image.height;
  const matches = Math.abs(ratio / (width / height) - 1) <= .035;
  bitmap?.close();
  if (!matches) throw new Error(`Use uma imagem proporcional a ${width} × ${height} px neste formato.`);
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
  const path = `${id}/${variant}-${crypto.randomUUID()}.${extension}`;
  const bucket = supabase.storage.from('ce-campaign-media');
  const { error } = await bucket.upload(path, file, { cacheControl: '31536000', contentType: file.type });
  if (error) throw error;
  return { path, url: bucket.getPublicUrl(path).data.publicUrl };
}
