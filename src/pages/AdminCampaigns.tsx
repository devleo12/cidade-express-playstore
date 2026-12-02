import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Megaphone, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CampaignCard } from '@/components/market/CustomerCampaigns';
import { supabase } from '@/integrations/supabase/client';
import {
  campaignDestination, campaignFormats, campaignSlots, campaignsTable, listCampaigns, uploadCampaignImage,
  type Campaign, type CampaignFormat, type CampaignSlot,
} from '@/lib/customer-campaigns';

const formats = Object.keys(campaignFormats) as CampaignFormat[];
const blank = (): Campaign => ({
  id: crypto.randomUUID(), placement: 'home_hero', title: '', subtitle: '', button_label: '',
  destination: '/search', theme: 'orange', artwork_only: false, priority: 10, enabled: false,
  starts_at: null, ends_at: null, desktop_image: null, mobile_image: null, square_image: null,
});

function datetimeInput(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function AdminCampaigns() {
  const client = useQueryClient();
  const { data: campaigns = [], isLoading, error, refetch } = useQuery({
    queryKey: ['admin-customer-campaigns'],
    queryFn: () => listCampaigns(),
  });
  const [draft, setDraft] = useState(blank);
  const [files, setFiles] = useState<Partial<Record<CampaignFormat, File>>>({});
  const [previewUrls, setPreviewUrls] = useState<Partial<Record<CampaignFormat, string>>>({});
  const [saving, setSaving] = useState(false);
  const [previewFormat, setPreviewFormat] = useState<CampaignFormat>('mobile_image');
  useEffect(() => {
    const entries = formats.flatMap(format => files[format] ? [[format, URL.createObjectURL(files[format])]] : []);
    setPreviewUrls(Object.fromEntries(entries));
    return () => entries.forEach(([, url]) => URL.revokeObjectURL(url));
  }, [files]);

  function update<Key extends keyof Campaign>(key: Key, value: Campaign[Key]) {
    setDraft(current => ({ ...current, [key]: value }));
  }

  function select(campaign: Campaign) {
    setFiles({});
    setDraft(campaign);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const { title, subtitle, button_label } = draft;
    const destination = campaignDestination(draft.destination.trim());
    if (!title.trim() || !button_label.trim() || !destination) {
      toast.error('Preencha título, botão e um destino válido no Cidade Express.');
      return;
    }
    if (draft.starts_at && draft.ends_at && Date.parse(draft.ends_at) <= Date.parse(draft.starts_at)) {
      toast.error('O término precisa ser posterior ao início.');
      return;
    }
    const target = destination.match(/^\/store\/([a-f0-9-]+)(?:\?product=([a-f0-9-]+))?/i);
    const uploaded: string[] = [];
    let committed = false;
    setSaving(true);
    try {
      if (target) {
        const { data, error } = await supabase.from('companies').select('id').eq('id', target[1]).eq('status', 'aprovado').maybeSingle();
        if (error || !data) throw new Error('Selecione uma loja aprovada como destino.');
        if (target[2]) {
          const { data, error } = await supabase.from('products').select('id').eq('id', target[2]).eq('company_id', target[1]).eq('is_available', true).maybeSingle();
          if (error || !data) throw new Error('O produto precisa estar disponível na loja selecionada.');
        }
      }
      const saved = { ...draft, destination, title: title.trim(), subtitle: subtitle.trim(), button_label: button_label.trim() };
      for (const format of formats) {
        const file = files[format];
        if (!file) continue;
        const asset = await uploadCampaignImage(saved.id, format, file);
        uploaded.push(asset.path);
        saved[format] = asset.url;
      }
      if (saved.artwork_only && !formats.some(format => saved[format])) {
        throw new Error('Envie uma imagem ou habilite a camada de texto.');
      }
      const { error } = await campaignsTable().upsert(saved as never, { onConflict: 'id' });
      if (error) throw error;
      committed = true;
      select(saved);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin-customer-campaigns'] }),
        client.invalidateQueries({ queryKey: ['customer-campaigns'] }),
      ]);
      toast.success('Campanha salva.');
    } catch (error) {
      if (!committed && uploaded.length) await supabase.storage.from('ce-campaign-media').remove(uploaded);
      toast.error(error instanceof Error ? error.message : 'Não foi possível salvar a campanha.');
    } finally {
      setSaving(false);
    }
  }

  function campaignStatus(campaign: Campaign) {
    if (!campaign.enabled) return 'Pausada';
    if (campaign.ends_at && Date.parse(campaign.ends_at) <= Date.now()) return 'Encerrada';
    if (campaign.starts_at && Date.parse(campaign.starts_at) > Date.now()) return 'Agendada';
    return 'Publicada';
  }

  const preview = { ...draft, ...previewUrls, title: draft.title || 'Título da campanha', button_label: draft.button_label || 'Ver campanha' };
  const field = 'grid min-w-0 gap-1 text-sm font-medium';
  return <main className="container max-w-6xl space-y-5 py-5 pb-24">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="flex items-center gap-2 text-2xl font-bold"><Megaphone size={23} />Campanhas da vitrine</h1>
      <Button onClick={() => select(blank())} disabled={saving}><Plus className="mr-2 h-4 w-4" />Nova campanha</Button>
    </header>
    {error && <p role="alert" className="rounded-xl border p-3">Falha ao listar campanhas. <button type="button" className="underline" onClick={() => void refetch()}>Tentar novamente</button></p>}
    <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside aria-label="Campanhas cadastradas" className="space-y-2">
        {isLoading && <p role="status">Carregando campanhas…</p>}
        {!isLoading && !error && !campaigns.length && <p className="text-sm text-muted-foreground">Nenhuma campanha cadastrada.</p>}
        {campaigns.map(campaign => <button key={campaign.id} type="button" disabled={saving} onClick={() => select(campaign)}
          aria-pressed={draft.id === campaign.id} className="block w-full rounded-xl border bg-card p-3 text-left aria-pressed:border-primary">
          <strong className="block break-words text-sm">{campaign.title}</strong>
          <span className="text-xs text-muted-foreground">{campaignStatus(campaign)} · {campaignSlots[campaign.placement]}</span>
        </button>)}
      </aside>
      <form onSubmit={save} className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
        <fieldset disabled={saving} className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{campaigns.some(c => c.id === draft.id) ? 'Editar campanha' : 'Nova campanha'}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={field}>Título<Input required maxLength={60} value={draft.title} onChange={e => update('title', e.target.value)} /></label>
            <label className={field}>Texto curto<Input maxLength={110} value={draft.subtitle} onChange={e => update('subtitle', e.target.value)} /></label>
            <label className={field}>Texto do botão<Input required maxLength={26} value={draft.button_label} onChange={e => update('button_label', e.target.value)} /></label>
            <label className={field}>Destino<Input value={draft.destination} required maxLength={180} placeholder="/?category=mercado" onChange={e => update('destination', e.target.value)} /></label>
            <label className={field}>Posição<select className="h-10 rounded-md border bg-background px-3" value={draft.placement}
              onChange={e => update('placement', e.target.value as CampaignSlot)}>
              {Object.entries(campaignSlots).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
            <label className={field}>Ordem de exibição<Input type="number" min="0" max="999" required value={draft.priority}
              onChange={e => update('priority', e.target.valueAsNumber || 0)} /></label>
            <label className={field}>Início <Input type="datetime-local" value={datetimeInput(draft.starts_at)}
              onChange={e => update('starts_at', e.target.value ? new Date(e.target.value).toISOString() : null)} /></label>
            <label className={field}>Término <Input type="datetime-local" value={datetimeInput(draft.ends_at)}
              onChange={e => update('ends_at', e.target.value ? new Date(e.target.value).toISOString() : null)} /></label>
            <label className={field}>Cor de fundo<select className="h-10 rounded-md border bg-background px-3" value={draft.theme}
              onChange={e => update('theme', e.target.value as Campaign['theme'])}>
              <option value="orange">Laranja</option><option value="plum">Vinho</option><option value="teal">Verde-petróleo</option>
            </select></label>
          </div>
          <p className="text-xs text-muted-foreground">Destinos aceitos incluem /search, /?category=mercado e o caminho de uma loja ou produto. As datas usam o fuso deste dispositivo. Deixe em branco para manter a campanha sem data limite.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {formats.map(format => {
              const { label, width, height } = campaignFormats[format];
              return <div key={format} className="min-w-0 rounded-xl border p-3">
                <label className={field} htmlFor={format}><span className="flex gap-1"><ImagePlus size={17} />{label}</span><span className="text-xs text-muted-foreground">{width} × {height} px</span></label>
                <input key={draft.id + format + (files[format]?.name || '')} id={format} type="file" accept="image/jpeg,image/png,image/webp"
                  className="mt-2 block w-full text-xs" onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) setFiles(current => ({ ...current, [format]: file }));
                  }} />
                {files[format] && <p className="mt-1 truncate text-xs">{files[format].name}</p>}
                {(draft[format] || files[format]) && <button type="button" className="mt-2 text-xs underline" onClick={() => {
                  setFiles(current => ({ ...current, [format]: undefined }));
                  update(format, null);
                }}>Remover imagem</button>}
              </div>;
            })}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.artwork_only} onChange={e => update('artwork_only', e.target.checked)} />Minha arte já contém o texto</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={e => update('enabled', e.target.checked)} />Exibir durante o período programado</label>
          <div>
            <label className="mb-3 grid max-w-52 gap-1 text-sm font-medium">Prévia por formato
              <select className="h-10 rounded-md border bg-background px-3" value={previewFormat} onChange={e => setPreviewFormat(e.target.value as CampaignFormat)}>
                {formats.map(format => <option key={format} value={format}>{campaignFormats[format].label}</option>)}
              </select>
            </label>
            <div className={previewFormat === 'desktop_image' ? 'max-w-3xl' : 'max-w-[360px]'}>
              <CampaignCard key={previewFormat} campaign={preview} previewFormat={previewFormat} />
            </div>
          </div>
          <Button type="submit">{saving ? 'Salvando…' : 'Salvar campanha'}</Button>
        </fieldset>
      </form>
    </div>
  </main>;
}
