export type ImageSurface =
  | 'store-logo'
  | 'store-cover'
  | 'product'
  | 'story'
  | 'promotion'
  | 'campaign-thumbnail'
  | 'profile';

export type ImageFit = 'contain' | 'cover';

export interface ImageSpec {
  surface: ImageSurface;
  label: string;
  width: number;
  height: number;
  ratioLabel: string;
  maxBytes: number;
  fit: ImageFit;
  allowCrop: boolean;
  help: string;
}

export interface ImageCrop {
  enabled: boolean;
  x: number;
  y: number;
  zoom: number;
}

export interface ImageSelection {
  file: File;
  previewUrl: string;
  width: number;
  height: number;
  detectedType: 'image/jpeg' | 'image/png' | 'image/webp';
  crop: ImageCrop;
  warning?: string;
}

export interface ProcessedImage {
  file: File;
  thumbnail: File;
  metadata: {
    sourceWidth: number;
    sourceHeight: number;
    width: number;
    height: number;
    format: 'image/jpeg' | 'image/png' | 'image/webp';
    bytes: number;
    fit: ImageFit;
    crop: ImageCrop;
  };
}

const mb = (value: number) => value * 1024 * 1024;

export const IMAGE_SPECS: Record<ImageSurface, ImageSpec> = {
  'store-logo': { surface: 'store-logo', label: 'Logo da loja', width: 512, height: 512, ratioLabel: '1:1', maxBytes: mb(5), fit: 'contain', allowCrop: false, help: 'Marcas, textos e QR Codes são preservados integralmente.' },
  'store-cover': { surface: 'store-cover', label: 'Capa da loja', width: 1600, height: 900, ratioLabel: '16:9', maxBytes: mb(8), fit: 'contain', allowCrop: true, help: 'Use o recorte somente depois de conferir o enquadramento.' },
  product: { surface: 'product', label: 'Imagem do produto', width: 1200, height: 675, ratioLabel: '16:9', maxBytes: mb(8), fit: 'contain', allowCrop: true, help: 'O produto inteiro é preservado por padrão; o recorte é opcional.' },
  story: { surface: 'story', label: 'Story', width: 1080, height: 1920, ratioLabel: '9:16', maxBytes: mb(8), fit: 'contain', allowCrop: true, help: 'Não transforme automaticamente um banner horizontal em Story.' },
  promotion: { surface: 'promotion', label: 'Imagem de promoção ou destaque', width: 1200, height: 675, ratioLabel: '16:9', maxBytes: mb(8), fit: 'contain', allowCrop: true, help: 'Textos e elementos importantes devem ficar dentro da área visível.' },
  'campaign-thumbnail': { surface: 'campaign-thumbnail', label: 'Miniatura da campanha', width: 600, height: 600, ratioLabel: '1:1', maxBytes: mb(5), fit: 'contain', allowCrop: true, help: 'A miniatura não substitui o criativo de outros formatos.' },
  profile: { surface: 'profile', label: 'Foto de perfil', width: 512, height: 512, ratioLabel: '1:1', maxBytes: mb(5), fit: 'contain', allowCrop: true, help: 'Mantenha o rosto centralizado e visível.' },
};

export const detectImageSignature = (bytes: Uint8Array): ImageSelection['detectedType'] | null => {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
};

const decode = async (file: Blob): Promise<ImageBitmap> => {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('O arquivo está corrompido ou não é uma imagem compatível.'));
        element.src = url;
      });
      return await createImageBitmap(image);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
};

// Fotos HEIC/HEIF do iPhone: converter no próprio dispositivo, quando o
// navegador oferece decodificação. Não enviar um HEIC renomeado como JPEG.
export async function normalizeMobilePhoto(file: File): Promise<File> {
  const mime = (file.type || '').toLowerCase();
  const extension = file.name.toLowerCase();
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const brand = String.fromCharCode(...header.slice(8, 12)).toLowerCase();
  const heifBrand = String.fromCharCode(...header.slice(4, 8)) === 'ftyp' && ['heic','heix','hevc','hevx','mif1','msf1'].includes(brand);
  const mightBeHeif = /image\/(?:heic|heif)/.test(mime) || /\.(?:heic|heif)$/.test(extension) || heifBrand;
  if (!mightBeHeif) return file;
  if (!heifBrand) throw new Error('O arquivo HEIC/HEIF não possui uma assinatura válida. Exporte a foto em JPG.');
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve,reject)=>{
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Este navegador não consegue converter HEIC. No iPhone, compartilhe a foto como JPEG ou PNG.'));
      img.src = url;
    });
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height || width*height > 40_000_000) throw new Error('Imagem HEIC acima do limite de 40 megapixels.');
    const scale = Math.min(1, 2600/Math.max(width,height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width*scale); canvas.height = Math.round(height*scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Não foi possível preparar a imagem HEIC.');
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Falha ao converter HEIC para JPG.')),'image/jpeg',0.86));
    if (blob.type !== 'image/jpeg') throw new Error('O navegador não conseguiu produzir uma imagem JPEG.');
    return new File([blob],file.name.replace(/\.(?:heic|heif)$/i,'.jpg'),{type:'image/jpeg',lastModified:Date.now()});
  } finally { URL.revokeObjectURL(url); }
}

export async function inspectImage(file: File, spec: ImageSpec): Promise<ImageSelection> {
  if (!file.size || file.size > spec.maxBytes) throw new Error(`A imagem deve ter no máximo ${Math.round(spec.maxBytes / 1024 / 1024)} MB.`);
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detectedType = detectImageSignature(header);
  if (!detectedType) throw new Error('Arquivo inválido. Envie uma imagem JPG, PNG ou WebP real; SVG e arquivos renomeados não são aceitos.');
  if (file.type && file.type !== detectedType && !(file.type === 'image/jpg' && detectedType === 'image/jpeg')) throw new Error('O conteúdo do arquivo não corresponde ao formato informado.');
  const bitmap = await decode(file);
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close();
  if (!width || !height || width * height > 40_000_000) throw new Error('A imagem excede o limite seguro de 40 megapixels.');
  const warning = width < spec.width || height < spec.height
    ? `Resolução abaixo do recomendado (${spec.width} × ${spec.height} px). A imagem não será ampliada artificialmente.`
    : undefined;
  return {
    file, previewUrl: URL.createObjectURL(file), width, height, detectedType,
    crop: { enabled: false, x: 50, y: 50, zoom: 1 }, warning,
  };
}

const canvasBlob = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob((blob) => {
    if (!blob) return reject(new Error('Não foi possível otimizar a imagem.'));
    if (!['image/webp', 'image/png', 'image/jpeg'].includes(blob.type)) {
      return reject(new Error('O navegador retornou um formato de imagem incompatível.'));
    }
    resolve(blob);
  }, 'image/webp', quality);
});

async function render(selection: ImageSelection, spec: ImageSpec, maxWidth: number, maxHeight: number, quality: number) {
  const bitmap = await decode(selection.file);
  try {
    let sx = 0, sy = 0, sourceWidth = bitmap.width, sourceHeight = bitmap.height;
    if (selection.crop.enabled && spec.allowCrop) {
      const ratio = spec.width / spec.height;
      if (sourceWidth / sourceHeight > ratio) sourceWidth = sourceHeight * ratio;
      else sourceHeight = sourceWidth / ratio;
      sourceWidth /= selection.crop.zoom;
      sourceHeight /= selection.crop.zoom;
      sx = (bitmap.width - sourceWidth) * selection.crop.x / 100;
      sy = (bitmap.height - sourceHeight) * selection.crop.y / 100;
    }
    const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight);
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) throw new Error('O navegador não conseguiu preparar a imagem.');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, sx, sy, sourceWidth, sourceHeight, 0, 0, width, height);
    return { blob: await canvasBlob(canvas, quality), width, height };
  } finally { bitmap.close(); }
}

export async function processImage(selection: ImageSelection, spec: ImageSpec): Promise<ProcessedImage> {
  const main = await render(selection, spec, spec.width, spec.height, 0.86);
  const thumbnail = await render(selection, spec, Math.min(600, spec.width), Math.min(600, spec.height), 0.78);
  const stem = selection.file.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'imagem';
  // canvas.toBlob may fall back to PNG on browsers without WebP encoding.
  const ext = (mime: string) => mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
  const file = new File([main.blob], `${stem}.${ext(main.blob.type)}`, { type: main.blob.type, lastModified: Date.now() });
  const thumbFile = new File([thumbnail.blob], `${stem}-thumb.${ext(thumbnail.blob.type)}`, { type: thumbnail.blob.type, lastModified: Date.now() });
  return {
    file, thumbnail: thumbFile,
    metadata: {
      sourceWidth: selection.width, sourceHeight: selection.height,
      width: main.width, height: main.height, format: main.blob.type as ProcessedImage['metadata']['format'], bytes: file.size,
      fit: selection.crop.enabled ? 'cover' : spec.fit, crop: selection.crop,
    },
  };
}

export function imageFileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Prévia inválida.'));
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.readAsDataURL(file);
  });
}

export async function validateVideoFile(file: File) {
  if (!file.size || file.size > 40 * 1024 * 1024) throw new Error('O vídeo deve ter no máximo 40 MB.');
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const mp4 = String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
  const webm = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (!mp4 && !webm) throw new Error('Vídeo inválido. Envie um arquivo MP4 ou WebM real.');
  if (mp4 && file.type && file.type !== 'video/mp4') throw new Error('O conteúdo do vídeo não corresponde ao formato informado.');
  if (webm && file.type && file.type !== 'video/webm') throw new Error('O conteúdo do vídeo não corresponde ao formato informado.');
}
