import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Film, Plus, Sparkles, Trash2, TicketPercent, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { SmartImageUpload } from '@/components/images/SmartImageUpload';
import { IMAGE_SPECS, inspectImage, validateVideoFile, type ImageSelection, type ImageSurface } from '@/lib/image-system';
import { uploadManagedImage } from '@/services/managedImageService';

const db = supabase as any;
type Mode = 'story'|'ad'|'product';
type Item = { id:string; company_id:string; media_url?:string; url?:string; media_type?:string; title?:string; caption?:string; expires_at?:string };

type StoryStats = { story_id: string; views: number; viewers: number; likes: number; reactions: number; replies: number };

const surfaceFor = (mode: Mode): ImageSurface => mode === 'story' ? 'story' : mode === 'ad' ? 'promotion' : 'product';

export default function BusinessMediaStudio() {
  const { user } = useAuth();
  const [company, setCompany] = useState<any>(null);
  const [mode, setMode] = useState<Mode>('story');
  const [selections, setSelections] = useState<ImageSelection[]>([]);
  const [active, setActive] = useState(0);
  const [video, setVideo] = useState<File | null>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [productId, setProductId] = useState('');
  const [storyProductId, setStoryProductId] = useState('');
  const [stats, setStats] = useState<StoryStats[]>([]);
  const [caption, setCaption] = useState('');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [records, setRecords] = useState<Item[]>([]);

  const reload = async (companyId: string, selectedMode: Mode) => {
    const table = selectedMode === 'story' ? 'ce_market_stories' : selectedMode === 'ad' ? 'ce_market_ads' : 'ce_product_media';
    const result = await db.from(table).select('*').eq('company_id', companyId).order('created_at', { ascending: false }).limit(30);
    setRecords(result.data || []);
    if (selectedMode === 'story') {
      const engagement = await db.rpc('ce_story_engagement_stats', { p_company_id: companyId });
      setStats(engagement.data || []);
    }
  };

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    void db.from('companies').select('id,name').eq('owner_id', user.id).limit(1).maybeSingle().then(async (result: any) => {
      if (!alive) return;
      setCompany(result.data);
      if (result.data) {
        const list = await db.from('products').select('id,name,medication_class,is_available').eq('company_id', result.data.id).limit(300);
        if (alive) setProducts(list.data || []);
        void reload(result.data.id, 'story');
      }
    });
    return () => { alive = false; };
  }, [user?.id]);
  useEffect(() => { if (company?.id) void reload(company.id, mode); }, [mode, company?.id]);

  const changeMode = (next: Mode) => {
    selections.forEach((selection) => URL.revokeObjectURL(selection.previewUrl));
    setSelections([]); setVideo(null); setActive(0); setMode(next);
  };

  const setActiveSelection = (selection: ImageSelection | null) => {
    setSelections((current) => {
      if (!selection) return current.filter((_, index) => index !== active);
      if (current[active]) return current.map((item, index) => index === active ? selection : item);
      return [...current, selection];
    });
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    try {
      const limit = mode === 'product' ? 5 : 1;
      const additions: ImageSelection[] = [];
      for (const file of Array.from(files)) {
        if (file.type.startsWith('video/')) { await validateVideoFile(file); setVideo(file); continue; }
        additions.push(await inspectImage(file, IMAGE_SPECS[surfaceFor(mode)]));
      }
      setSelections((current) => [...current, ...additions].slice(0, limit - (video ? 1 : 0)));
      if (selections.length + additions.length > limit) toast.info(`Este formato aceita até ${limit} arquivo(s) por publicação.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Arquivo inválido.'); }
  };

  const submit = async () => {
    if (!company || (!selections.length && !video)) return toast.error('Selecione ao menos uma imagem ou vídeo');
    if (mode === 'product' && !productId) return toast.error('Escolha um produto');
    if (mode === 'ad' && !title.trim()) return toast.error('Informe o título do anúncio');
    setSaving(true);
    try {
      for (let index = 0; index < selections.length; index++) {
        const uploaded = await uploadManagedImage(selections[index], surfaceFor(mode), { companyId: company.id, productId: mode === 'product' ? productId : undefined });
        const record = mode === 'story'
          ? { company_id: company.id, media_url: uploaded.publicUrl, media_type: 'image', caption: caption.trim() || null, product_id: storyProductId || null, media_meta: uploaded.metadata }
          : mode === 'ad'
            ? { company_id: company.id, title: title.trim(), subtitle: caption.trim() || null, media_url: uploaded.publicUrl, media_type: 'image', starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 7 * 86400000).toISOString(), media_meta: uploaded.metadata }
            : { company_id: company.id, product_id: productId, url: uploaded.publicUrl, media_type: 'image', sort_order: index, media_meta: uploaded.metadata };
        const inserted = await db.from(mode === 'story' ? 'ce_market_stories' : mode === 'ad' ? 'ce_market_ads' : 'ce_product_media').insert(record);
        if (inserted.error) throw inserted.error;
      }
      if (video) {
        const extension = video.type === 'video/mp4' ? 'mp4' : 'webm';
        const path = `${company.id}/${crypto.randomUUID()}.${extension}`;
        const uploaded = await db.storage.from('ce-market-media').upload(path, video, { upsert: false, contentType: video.type, cacheControl: '31536000' });
        if (uploaded.error) throw uploaded.error;
        const publicUrl = db.storage.from('ce-market-media').getPublicUrl(path).data.publicUrl;
        const record = mode === 'story'
          ? { company_id: company.id, media_url: publicUrl, media_type: 'video', caption: caption.trim() || null, product_id: storyProductId || null }
          : mode === 'ad'
            ? { company_id: company.id, title: title.trim(), subtitle: caption.trim() || null, media_url: publicUrl, media_type: 'video', starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 7 * 86400000).toISOString() }
            : { company_id: company.id, product_id: productId, url: publicUrl, media_type: 'video', sort_order: selections.length };
        const inserted = await db.from(mode === 'story' ? 'ce_market_stories' : mode === 'ad' ? 'ce_market_ads' : 'ce_product_media').insert(record);
        if (inserted.error) throw inserted.error;
      }
      toast.success('Conteúdo publicado');
      selections.forEach((selection) => URL.revokeObjectURL(selection.previewUrl));
      setSelections([]); setVideo(null); setCaption(''); setTitle(''); setStoryProductId(''); setActive(0);
      await reload(company.id, mode);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao publicar'); }
    finally { setSaving(false); }
  };

  const remove = async (id: string) => {
    if (!company || !window.confirm('Remover esta publicação? A URL antiga não será apagada automaticamente.')) return;
    const table = mode === 'story' ? 'ce_market_stories' : mode === 'ad' ? 'ce_market_ads' : 'ce_product_media';
    const result = await db.from(table).delete().eq('id', id).eq('company_id', company.id);
    if (result.error) toast.error(result.error.message); else { toast.success('Publicação removida'); void reload(company.id, mode); }
  };

  return <main className="ce-studio mx-auto max-w-5xl px-4 py-6 pb-28">
    <Link to="/business" className="mb-6 inline-flex items-center gap-2 text-sm text-slate-500"><ArrowLeft size={16}/> Voltar ao painel</Link>
    <Link to="/business/ads" className="mb-6 ml-3 inline-flex items-center rounded-xl bg-orange-500 px-4 py-2 font-semibold text-white">Campanhas pagas · Mercado Pago</Link>
    <div className="ce-studio-hero"><span><Sparkles size={20}/> Cidade Express Studio</span><h1>Conte histórias. Apresente produtos. Destaque sua loja.</h1><p>Cada formato mostra suas dimensões e preserva a imagem inteira por padrão.</p></div>
    <div className="ce-studio-tabs">{([{v:'story',name:'Stories · 24h',icon:Sparkles},{v:'ad',name:'Destaques e anúncios',icon:TicketPercent},{v:'product',name:'Mídia de produtos',icon:Film}] as const).map((tab) => <button key={tab.v} className={mode === tab.v ? 'active' : ''} onClick={() => changeMode(tab.v)}><tab.icon size={18}/>{tab.name}</button>)}</div>
    <div className="grid gap-6 md:grid-cols-2"><section className="ce-studio-panel space-y-4"><h2>Nova publicação</h2>
      {mode === 'story' && <p className="text-sm text-slate-500">O Story expira automaticamente após 24 horas. Use uma imagem vertical própria.</p>}
      {mode === 'ad' && <><p className="text-sm text-slate-500">Destaque orgânico por até sete dias. Campanhas pagas continuam sujeitas a revisão.</p><label>Título do destaque<input maxLength={90} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ex.: Novidades da semana"/></label></>}
      {mode === 'story' && <label>Produto anunciado (opcional)
        <select value={storyProductId} onChange={event => setStoryProductId(event.target.value)}>
          <option value="">Sem produto vinculado</option>
          {products.filter(product => product.is_available && product.medication_class === 'non_medicine').map(product =>
            <option key={product.id} value={product.id}>{product.name}</option>)}
        </select>
      </label>}
      {mode === 'product' && <><p className="text-sm text-slate-500">Até cinco mídias. Cada imagem mantém seu próprio enquadramento.</p><label>Produto<select value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Selecione um produto</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label></>}
      {mode !== 'product' && <label>Legenda (opcional)<textarea value={caption} maxLength={250} onChange={(event) => setCaption(event.target.value)} rows={3}/></label>}
      <SmartImageUpload surface={surfaceFor(mode)} value={selections[active] || null} onChange={setActiveSelection} disabled={saving} />
      {mode === 'product' && <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm"><Plus className="h-4 w-4"/>Adicionar outras imagens<input type="file" className="sr-only" multiple accept="image/jpeg,image/png,image/webp" onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ''; }}/></label>}
      {selections.length > 1 && <div className="flex gap-2 overflow-x-auto">{selections.map((selection, index) => <button type="button" key={selection.previewUrl} onClick={() => setActive(index)} className={`relative h-16 w-20 shrink-0 overflow-hidden rounded-lg border-2 ${index === active ? 'border-primary' : 'border-transparent'}`}><img src={selection.previewUrl} className="h-full w-full object-contain" alt={`Imagem ${index + 1}`}/></button>)}</div>}
      <label className="block rounded-lg border p-3 text-sm">Vídeo opcional (MP4 ou WebM, até 40 MB)<input type="file" className="mt-2 block w-full text-xs" accept="video/mp4,video/webm" onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ''; }}/></label>
      {video && <div className="flex items-center gap-2 rounded-lg bg-muted p-2 text-xs"><Film className="h-4 w-4"/><span className="min-w-0 flex-1 truncate">{video.name}</span><button onClick={() => setVideo(null)}><X className="h-4 w-4"/></button></div>}
      <button className="ce-action-button" onClick={() => void submit()} disabled={saving || !company}>{saving ? 'Otimizando e publicando...' : 'Publicar conteúdo'}</button>
    </section><section className="ce-studio-panel"><h2>Publicações recentes</h2>{records.length === 0 ? <p className="py-4 text-sm text-slate-500">Nenhuma publicação deste tipo.</p> : <div className="max-h-[720px] space-y-3 overflow-y-auto">{records.map((record) => {
      const engagement = mode === 'story' ? stats.find(item => item.story_id === record.id) : null;
      return <article key={record.id} className="flex items-center gap-3 rounded-xl border p-2">{record.media_type === 'video' ? <video className="h-14 w-14 rounded-lg bg-black object-contain" src={record.media_url || record.url}/> : <img loading="lazy" decoding="async" className="h-14 w-14 rounded-lg bg-muted object-contain" src={record.media_url || record.url} alt=""/>}<div className="min-w-0 flex-1"><b className="block truncate text-sm">{record.title || record.caption || 'Mídia da loja'}</b><small className="text-slate-500">{record.expires_at ? `Expira em ${new Date(record.expires_at).toLocaleString('pt-BR')}` : 'Conteúdo publicado'}</small>{engagement && <p className="text-xs text-slate-500">
        {engagement.views} visualizações · {engagement.viewers} pessoas · {engagement.likes} curtidas · {engagement.reactions} reações · {engagement.replies} respostas
      </p>}</div><button onClick={() => void remove(record.id)} aria-label="Excluir" className="p-2 text-red-600"><Trash2 size={17}/></button></article>})}</div>}</section></div>
  </main>;
}
