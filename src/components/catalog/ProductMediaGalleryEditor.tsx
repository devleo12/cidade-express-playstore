import { useState } from 'react';
import { ImagePlus, Link2, ArrowLeft, ArrowRight, Trash2, Loader2, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { IMAGE_SPECS, normalizeMobilePhoto, inspectImage, processImage } from '@/lib/image-system';

export type CatalogMedia = { url: string; type: 'image'|'video' };
export const CATALOG_MEDIA_LIMIT = 10;
export const CATALOG_CATEGORIES = ['Moda feminina','Moda masculina','Moda infantil','Calçados','Bolsas e acessórios','Beleza e cuidados','Eletrônicos','Informática','Casa e decoração','Papelaria','Mercado e mercearia','Hortifruti','Bebidas','Lanches','Marmitas','Doces e sobremesas','Pet shop','Saúde e bem-estar','Serviços','Outros'];
export const SIZE_PRESETS = {
  roupas: ['PP','P','M','G','GG','XG'],
  calcas: ['34','36','38','40','42','44','46','48','50','52','54'],
  calcados: ['33','34','35','36','37','38','39','40','41','42','43','44','45'],
  infantil: ['2','4','6','8','10','12','14','16'],
} as const;

export const prioritizeCover=(items:CatalogMedia[]):CatalogMedia[]=>{const first=items.findIndex(m=>m.type==='image');return first>0?[items[first],...items.filter((_,i)=>i!==first)]:items;};

async function optimizeGalleryPhoto(file: File): Promise<File> {
  let source=await normalizeMobilePhoto(file);
  if(source.size>8*1024*1024){
    const bitmap=await createImageBitmap(source);
    try{
      if(bitmap.width*bitmap.height>40_000_000) throw new Error('Foto muito grande (máximo 40 megapixels).');
      const factor=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*factor));canvas.height=Math.max(1,Math.round(bitmap.height*factor));
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Não foi possível redimensionar a foto.');
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(v=>v?resolve(v):reject(new Error('Não foi possível comprimir a foto.')),'image/jpeg',0.82));
      source=new File([blob],file.name.replace(/\.[^.]+$/,'.jpg'),{type:'image/jpeg'});
    }finally{bitmap.close();}
  }
  const inspected=await inspectImage(source,IMAGE_SPECS.product);
  try{return (await processImage(inspected,IMAGE_SPECS.product)).file;}
  finally{URL.revokeObjectURL(inspected.previewUrl);}
}

export function ProductMediaGalleryEditor({ companyId, sessionId, value, onChange, disabled=false }:{companyId:string;sessionId?:string|null;value:CatalogMedia[];onChange:(items:CatalogMedia[])=>void;disabled?:boolean}) {
  const [uploading,setUploading]=useState(false),[remote,setRemote]=useState('');
  const remaining=Math.max(0,CATALOG_MEDIA_LIMIT-value.length);
  const upload=async(files:FileList|null)=>{
    if(!files?.length || disabled || !companyId)return;
    if(files.length>remaining)return toast.error(`Limite de ${CATALOG_MEDIA_LIMIT} mídias por produto.`);
    setUploading(true);
    try {
      const next=[...value];
      for(const file of Array.from(files)){
        const video=file.type.startsWith('video/')||(!file.type&&/\.(mp4|webm|mov)$/i.test(file.name));
        const supported=['image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/webm','video/quicktime'].includes(file.type)||(!file.type&&/\.(jpg|jpeg|png|webp|heic|heif|mp4|webm|mov)$/i.test(file.name));
        if(!supported)throw new Error('Envie fotos JPG/PNG/WebP/HEIC ou vídeos MP4/WebM/MOV.');
        if(video&&file.size>24*1024*1024)throw new Error('O vídeo deve ter até 24 MB.');
        const prepared=video?file:await optimizeGalleryPhoto(file);
        const form=new FormData();form.append('companyId',companyId);if(sessionId)form.append('sessionId',sessionId);form.append('file',prepared);
        const {data,error}=await supabase.functions.invoke('ce-product-media-upload',{body:form});
        if(error||!data?.url)throw new Error(data?.error||error?.message||'Falha ao enviar mídia');
        next.push({url:data.url,type:data.type==='video'?'video':'image'});
        onChange(prioritizeCover([...next]));
      }
      toast.success('Mídia adicionada à galeria. Salve o produto para confirmar.');
    }catch(e){toast.error(e instanceof Error?e.message:'Falha no upload');}finally{setUploading(false);}
  };
  const addUrl=()=>{
    try {const url=new URL(remote.trim());if(url.protocol!=='https:'||url.username||url.password)throw Error();if(!remaining)return toast.error('Galeria cheia.');
      const kind=/\.(mp4|webm|mov)(?:\?|$)/i.test(url.pathname+url.search)?'video':'image';
      onChange(prioritizeCover([...value,{url:url.toString(),type:kind}]));setRemote('');}
    catch{toast.error('Use uma URL HTTPS pública e válida.');}
  };
  const move=(i:number,change:number)=>{const j=i+change;if(j<0||j>=value.length)return;const next=[...value];[next[i],next[j]]=[next[j],next[i]];onChange(prioritizeCover(next));};
  return <div className="space-y-4 rounded-2xl border bg-muted/20 p-3 sm:p-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-base font-semibold">Fotos e vídeos do produto</h3><p className="text-xs text-muted-foreground">Até 10 arquivos · arraste na ordem usando as setas · a primeira foto é a capa.</p></div><span className="rounded-full bg-background px-3 py-1 text-xs font-semibold">{value.length}/{CATALOG_MEDIA_LIMIT}</span></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {value.map((m,i)=><div key={m.url+'-'+i} className="relative overflow-hidden rounded-xl border bg-background">
        <div className="aspect-square overflow-hidden bg-muted">{m.type==='video'?<video src={m.url} controls preload="metadata" className="h-full w-full object-contain"/>:<img src={m.url} loading="lazy" alt={`Mídia ${i+1}`} className="block h-full w-full object-cover"/>}</div>
        <div className="flex items-center justify-between gap-1 p-1"><span className="truncate text-[10px] text-muted-foreground">{i===0&&m.type==='image'?'CAPA':m.type==='video'?'VÍDEO':`FOTO ${i+1}`}</span><div className="flex"><button type="button" aria-label="Mover para esquerda" className="rounded p-1 hover:bg-muted" disabled={disabled||i===0} onClick={()=>move(i,-1)}><ArrowLeft size={14}/></button><button type="button" aria-label="Mover para direita" className="rounded p-1 hover:bg-muted" disabled={disabled||i===value.length-1} onClick={()=>move(i,1)}><ArrowRight size={14}/></button><button type="button" aria-label="Remover mídia" className="rounded p-1 text-destructive hover:bg-muted" disabled={disabled} onClick={()=>onChange(prioritizeCover(value.filter((_,j)=>j!==i)))}><Trash2 size={14}/></button></div></div>
      </div>)}
      {remaining>0&&<label className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/30 bg-background p-3 text-center text-sm hover:border-primary/60">
        {uploading?<Loader2 className="animate-spin"/>:<ImagePlus size={25} className="text-primary"/>}
        <span className="text-xs font-medium">{uploading?'Enviando...':'Adicionar fotos ou vídeo'}</span>
        <span className="text-[10px] text-muted-foreground">JPG, PNG, WebP, HEIC, MP4 ou MOV</span>
        <input className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,video/mp4,video/webm,video/quicktime,.mov" disabled={disabled||uploading} onChange={e=>{void upload(e.target.files);e.target.value='';}}/>
      </label>}
    </div>
    <div className="flex gap-2"><div className="relative min-w-0 flex-1"><Link2 size={15} className="absolute left-3 top-3 text-muted-foreground"/><Input className="pl-9" placeholder="Ou cole uma URL HTTPS de imagem/vídeo" value={remote} onChange={e=>setRemote(e.target.value)} disabled={disabled||uploading||!remaining}/></div><Button type="button" variant="outline" onClick={addUrl} disabled={disabled||!remaining||!remote.trim()}>Adicionar link</Button></div>
    <p className="flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 size={14}/> Vídeos podem ser reproduzidos na galeria. A IA usa a primeira foto, não o vídeo.</p>
  </div>;
}

export function CatalogSizePresets({ onAdd }:{onAdd:(values:string[])=>void}){
 return <div className="flex flex-wrap items-center gap-2"><span className="w-full text-xs font-medium text-muted-foreground">Adicionar tamanhos rapidamente</span><Button type="button" size="sm" variant="outline" onClick={()=>onAdd([...SIZE_PRESETS.roupas])}>Roupas · PP–XG</Button><Button type="button" size="sm" variant="outline" onClick={()=>onAdd([...SIZE_PRESETS.calcados])}>Calçados · 33–45</Button><Button type="button" size="sm" variant="outline" onClick={()=>onAdd([...SIZE_PRESETS.calcas])}>Calças · 34–54</Button><Button type="button" size="sm" variant="outline" onClick={()=>onAdd([...SIZE_PRESETS.infantil])}>Infantil · 2–16</Button><Button type="button" size="sm" variant="outline" onClick={()=>onAdd(['Preto','Branco','Azul','Vermelho'])}>Somente cores</Button><Button type="button" size="sm" variant="outline" onClick={()=>onAdd(['P','M','G','GG'].flatMap(size=>['Preto','Branco','Azul'].map(color=>size+' · '+color)))}>Tamanho + cor</Button></div>;
}
