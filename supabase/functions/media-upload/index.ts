import { AuthError, requireUser, serviceClient } from '../_shared/auth.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';

type Surface = 'store-logo'|'store-cover'|'product'|'story'|'promotion'|'campaign-thumbnail'|'profile';
const allowed = new Set<Surface>(['store-logo','store-cover','product','story','promotion','campaign-thumbnail','profile']);
const maxPixels = 40_000_000;
const read24 = (b: Uint8Array, offset: number) => b[offset] | (b[offset + 1] << 8) | (b[offset + 2] << 16);
const text = (b: Uint8Array, start: number, length: number) => String.fromCharCode(...b.slice(start, start + length));

function inspect(bytes: Uint8Array) {
  if (bytes[0] === 0x89 && text(bytes, 1, 3) === 'PNG' && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP' && bytes.length >= 30) {
    const chunk = text(bytes, 12, 4);
    if (chunk === 'VP8X') return { type: 'image/webp', width: read24(bytes, 24) + 1, height: read24(bytes, 27) + 1 };
    if (chunk === 'VP8 ' && bytes.length >= 30) return { type: 'image/webp', width: (bytes[26] | bytes[27] << 8) & 0x3fff, height: (bytes[28] | bytes[29] << 8) & 0x3fff };
    if (chunk === 'VP8L' && bytes.length >= 25) return { type: 'image/webp', width: 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]), height: 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6)) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = bytes[offset + 1];
      const length = (bytes[offset + 2] << 8) + bytes[offset + 3];
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        return { type: 'image/jpeg', width: (bytes[offset + 7] << 8) + bytes[offset + 8], height: (bytes[offset + 5] << 8) + bytes[offset + 6] };
      }
      if (length < 2) break;
      offset += length + 2;
    }
  }
  throw new AuthError('Arquivo corrompido ou assinatura de imagem inválida', 415);
}

function safeMetadata(raw: string, inspected: {width:number;height:number;type:string}, surface: Surface) {
  let value: Record<string, unknown> = {};
  try { value = JSON.parse(raw || '{}'); } catch { throw new AuthError('Metadados de imagem inválidos', 400); }
  return { ...value, surface, width: inspected.width, height: inspected.height, format: inspected.type, processedAt: new Date().toISOString(), processor: 'cidade-express-v1' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  try {
    if (req.method !== 'POST') throw new AuthError('Método não permitido', 405);
    const ctx = await requireUser(req);
    const admin = serviceClient();
    const form = await req.formData();
    const surface = String(form.get('surface') || '') as Surface;
    if (!allowed.has(surface)) throw new AuthError('Tipo de imagem inválido', 400);
    const file = form.get('file');
    const thumbnail = form.get('thumbnail');
    if (!(file instanceof File) || !(thumbnail instanceof File)) throw new AuthError('Imagem principal e miniatura são obrigatórias', 400);
    if (file.size > 8 * 1024 * 1024 || thumbnail.size > 2 * 1024 * 1024) throw new AuthError('Imagem acima do limite permitido', 413);

    const [{ data: slot, error: rateLimitError }, mainBytes, thumbBytes] = await Promise.all([
      admin.rpc('ce_claim_media_upload_slot', { p_user_id: ctx.userId }),
      file.arrayBuffer(), thumbnail.arrayBuffer(),
    ]);
    if (rateLimitError) {
      console.error('media-upload: rate limit RPC', rateLimitError);
      throw new AuthError('Configuração de upload incompleta no servidor. Verifique a migração 20261107153122_intelligent_image_system.sql.', 503);
    }
    if (slot !== true) throw new AuthError('Limite temporário de uploads atingido. Aguarde alguns minutos.', 429);
    const main = inspect(new Uint8Array(mainBytes));
    const thumb = inspect(new Uint8Array(thumbBytes));
    // Detect format from validated bytes rather than a possibly inaccurate declared MIME.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(main.type) || !['image/png', 'image/jpeg', 'image/webp'].includes(thumb.type)) throw new AuthError('Formato de imagem não permitido', 415);
    if (!main.width || !main.height || main.width * main.height > maxPixels || !thumb.width || !thumb.height || thumb.width * thumb.height > maxPixels) throw new AuthError('Dimensões de imagem inválidas', 422);

    const companyId = String(form.get('companyId') || '');
    const productId = String(form.get('productId') || '');
    let scopeId = ctx.userId;
    let pathOwner = ctx.userId;
    if (surface !== 'profile') {
      const pendingStoreImage = !companyId && (surface === 'store-logo' || surface === 'store-cover') && ctx.role === 'company';
      if (pendingStoreImage) {
        scopeId = ctx.userId;
      } else {
        if (!/^[0-9a-f-]{36}$/i.test(companyId)) throw new AuthError('Loja inválida', 400);
        const { data: company } = await ctx.supabase.from('companies').select('id').eq('id', companyId).eq('owner_id', ctx.userId).maybeSingle();
        if (!company) throw new AuthError('Você não pode alterar imagens desta loja', 403);
        scopeId = company.id;
        pathOwner = company.id;
        if (productId) {
          const { data: product } = await ctx.supabase.from('products').select('id').eq('id', productId).eq('company_id', company.id).maybeSingle();
          if (!product) throw new AuthError('Produto não pertence à loja', 403);
        }
      }
    }

    const reservedBytes = file.size + thumbnail.size;
    const { data: quota, error: quotaError } = await admin.rpc('ce_reserve_media_quota', { p_scope_id: scopeId, p_bytes: reservedBytes });
    if (quotaError) {
      console.error('media-upload: quota RPC', quotaError);
      throw new AuthError('Configuração de armazenamento incompleta no servidor. Aplique a migração de imagens.', 503);
    }
    if (quota !== true) throw new AuthError('Cota de imagens atingida. Remova mídias antigas ou contate o suporte.', 413);
    const id = crypto.randomUUID();
    const base = surface === 'profile' ? `profiles/${ctx.userId}/${id}` : `companies/${pathOwner}/${surface}/${productId || 'general'}/${id}`;
    const ext = (mime: string) => mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
    const mainPath = `${base}.${ext(main.type)}`;
    const thumbnailPath = `${base}-thumb.${ext(thumb.type)}`;
    try {
      const uploaded = await admin.storage.from('marketplace-images').upload(mainPath, file, { contentType: main.type, cacheControl: '31536000', upsert: false });
      if (uploaded.error) {
        console.error('media-upload: main storage', uploaded.error);
        throw new AuthError('Não foi possível armazenar a imagem. Verifique o bucket marketplace-images e suas permissões no Supabase.', 503);
      }
      const uploadedThumb = await admin.storage.from('marketplace-images').upload(thumbnailPath, thumbnail, { contentType: thumb.type, cacheControl: '31536000', upsert: false });
      if (uploadedThumb.error) {
        console.error('media-upload: thumbnail storage', uploadedThumb.error);
        await admin.storage.from('marketplace-images').remove([mainPath]);
        throw new AuthError('Não foi possível armazenar a miniatura. Verifique o bucket marketplace-images no Supabase.', 503);
      }
      const publicUrl = admin.storage.from('marketplace-images').getPublicUrl(mainPath).data.publicUrl;
      const thumbnailUrl = admin.storage.from('marketplace-images').getPublicUrl(thumbnailPath).data.publicUrl;
      return jsonResponse(req, { publicUrl, thumbnailUrl, path: mainPath, thumbnailPath, metadata: { ...safeMetadata(String(form.get('metadata') || '{}'), main, surface), thumbnailUrl, thumbnailPath } });
    } catch (error) {
      await admin.rpc('ce_release_media_quota', { p_scope_id: scopeId, p_bytes: reservedBytes });
      throw error;
    }
  } catch (error) {
    const status = error instanceof AuthError ? error.status : 500;
    const message = error instanceof Error ? error.message : 'Falha no upload';
    console.error('media-upload', { status, message });
    return jsonResponse(req, { error: message }, status);
  }
});
