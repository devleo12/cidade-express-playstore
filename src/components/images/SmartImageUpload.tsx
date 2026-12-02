import { useRef, useState } from 'react';
import { Crop, ImagePlus, RotateCcw, X } from 'lucide-react';
import { IMAGE_SPECS, inspectImage, normalizeMobilePhoto, type ImageSelection, type ImageSurface } from '@/lib/image-system';

interface Props {
  surface: ImageSurface;
  value: ImageSelection | null;
  onChange: (value: ImageSelection | null) => void;
  currentUrl?: string;
  disabled?: boolean;
}

export function SmartImageUpload({ surface, value, onChange, currentUrl, disabled }: Props) {
  const spec = IMAGE_SPECS[surface];
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');

  const choose = async (file?: File) => {
    if (!file) return;
    setError('');
    try {
      const selection = await inspectImage(await normalizeMobilePhoto(file), spec);
      if (value?.previewUrl) URL.revokeObjectURL(value.previewUrl);
      onChange(selection);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Imagem inválida.');
    }
  };

  const patchCrop = (patch: Partial<ImageSelection['crop']>) => {
    if (value) onChange({ ...value, crop: { ...value.crop, ...patch } });
  };

  const preview = value?.previewUrl || currentUrl;
  const size = value ? `${value.width} × ${value.height} px · ${(value.file.size / 1024 / 1024).toFixed(2)} MB` : '';

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold">{spec.label}</p>
        <p className="text-xs text-muted-foreground">Recomendado {spec.width} × {spec.height} px ({spec.ratioLabel}). JPG, PNG ou WebP. Até {Math.round(spec.maxBytes / 1024 / 1024)} MB.</p>
        <p className="text-xs text-muted-foreground">{spec.help} A orientação e os metadados serão corrigidos automaticamente.</p>
      </div>
      <div
        className={`relative overflow-hidden rounded-xl border-2 border-dashed bg-muted/30 transition ${dragging ? 'border-primary bg-primary/5' : 'border-border'}`}
        style={{ aspectRatio: `${spec.width}/${spec.height}`, maxHeight: surface === 'story' ? 420 : 320 }}
        onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); void choose(event.dataTransfer.files?.[0]); }}
      >
        {preview ? <img src={preview} alt={`Prévia de ${spec.label}`} className="h-full w-full" style={{ objectFit: value?.crop.enabled ? 'cover' : spec.fit, objectPosition: `${value?.crop.x ?? 50}% ${value?.crop.y ?? 50}%`, transform: value?.crop.enabled ? `scale(${value.crop.zoom})` : undefined }} /> : <button type="button" disabled={disabled} onClick={() => inputRef.current?.click()} className="flex h-full min-h-40 w-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground"><ImagePlus className="h-8 w-8" /><strong className="text-foreground">Selecionar ou arrastar imagem</strong><span>O redimensionamento externo não é necessário.</span></button>}
        {preview && <div className="absolute inset-x-2 bottom-2 flex justify-end gap-2"><button type="button" disabled={disabled} onClick={() => inputRef.current?.click()} className="rounded-md bg-background/95 px-3 py-2 text-xs font-medium shadow">Substituir</button>{value && <button type="button" aria-label="Remover seleção" onClick={() => onChange(null)} className="rounded-md bg-background/95 p-2 shadow"><X className="h-4 w-4" /></button>}</div>}
      </div>
      <input ref={inputRef} type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" disabled={disabled} onChange={(event) => { void choose(event.target.files?.[0]); event.currentTarget.value = ''; }} />
      {value && <div className="rounded-lg border p-3 text-xs"><p><strong>Arquivo selecionado:</strong> {size}</p>{value.warning && <p className="mt-1 text-amber-700" role="status">{value.warning}</p>}</div>}
      {error && <p className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive" role="alert">{error}</p>}
      {value && spec.allowCrop && <div className="space-y-3 rounded-xl border p-3">
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={value.crop.enabled} onChange={(event) => patchCrop({ enabled: event.target.checked })} /><Crop className="h-4 w-4" /> Recortar para {spec.ratioLabel}</label>
        {value.crop.enabled && <>
          <label className="block text-xs">Zoom ({value.crop.zoom.toFixed(2)}×)<input className="mt-1 w-full" type="range" min="1" max="2" step="0.01" value={value.crop.zoom} onChange={(event) => patchCrop({ zoom: Number(event.target.value) })} /></label>
          <label className="block text-xs">Posição horizontal<input className="mt-1 w-full" type="range" min="0" max="100" value={value.crop.x} onChange={(event) => patchCrop({ x: Number(event.target.value) })} /></label>
          <label className="block text-xs">Posição vertical<input className="mt-1 w-full" type="range" min="0" max="100" value={value.crop.y} onChange={(event) => patchCrop({ y: Number(event.target.value) })} /></label>
          <button type="button" onClick={() => patchCrop({ x: 50, y: 50, zoom: 1 })} className="inline-flex items-center gap-1 text-xs font-medium text-primary"><RotateCcw className="h-3.5 w-3.5" /> Centralizar</button>
        </>}
      </div>}
    </div>
  );
}
