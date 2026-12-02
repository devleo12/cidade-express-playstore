import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const kinds = {
  percentage: 'Percentual',
  fixed: 'Valor fixo por unidade',
  target_price: 'Preço promocional',
  buy_x_pay_y: 'Leve X, pague Y',
};

type Kind = keyof typeof kinds;
type Campaign = {
  id: string;
  title: string;
  kind: Kind;
  discount_value: number;
  buy_quantity: number;
  pay_quantity: number | null;
  starts_at: string;
  ends_at: string;
  enabled: boolean;
  min_order_value: number;
  max_discount_value: number | null;
  max_uses: number | null;
  uses_per_user: number | null;
  first_order_only: boolean;
  ce_promotion_products: { product_id: string }[];
};

const emptyDraft = {
  id: null as string | null, title: '', kind: 'percentage' as Kind, value: '10',
  buy: '3', pay: '2', start: '', hours: '24', min: '0', cap: '', limit: '',
  perCustomer: '', firstOnly: false, targets: [] as string[],
};

const dateInSaoPaulo = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const optionalNumber = (value: string) => value === '' ? null : Number(value);

export function PromotionPanel({ companyId, products }: {
  companyId: string;
  products: { id: string; name: string; price: number }[];
}) {
  const [rows, setRows] = useState<Campaign[]>([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const query = supabase.from('ce_promotion_campaigns')
      .select('*,ce_promotion_products(product_id)').eq('company_id', companyId)
      .order('created_at', { ascending: false });
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (signal?.aborted) return;
    if (error) {
      toast.error('Não foi possível carregar campanhas');
      return;
    }
    setRows(data ?? []);
  }, [companyId]);

  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);

  function setField<K extends keyof typeof emptyDraft>(name: K, value: (typeof emptyDraft)[K]) {
    setDraft(previous => ({ ...previous, [name]: value }));
  }

  function openDraft(row: Campaign, duplicate: boolean) {
    const expired = Date.parse(row.ends_at) <= Date.now();
    setDraft({
      id: duplicate ? null : row.id,
      title: duplicate ? `Cópia de ${row.title}`.slice(0, 160) : row.title,
      kind: row.kind, value: String(row.discount_value), buy: String(row.buy_quantity),
      pay: String(row.pay_quantity ?? 2),
      start: duplicate || expired ? '' : dateInSaoPaulo.format(new Date(row.starts_at)).replace(' ', 'T'),
      hours: String((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 3600000),
      min: String(row.min_order_value ?? 0), cap: String(row.max_discount_value ?? ''),
      limit: String(row.max_uses ?? ''), perCustomer: String(row.uses_per_user ?? ''),
      firstOnly: Boolean(row.first_order_only), targets: row.ce_promotion_products.map(product => product.product_id),
    });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const startsAt = draft.start ? Date.parse(`${draft.start}:00-03:00`) : Date.now();
    const endsAt = startsAt + Number(draft.hours) * 3600000;
    if (!Number.isFinite(endsAt) || endsAt <= Date.now() || !draft.targets.length) {
      toast.error('Confira a vigência e selecione os produtos participantes');
      return;
    }

    setBusy(true);
    try {
      const { error } = await supabase.rpc('ce_save_promotion_draft', {
        p_company_id: companyId, p_campaign_id: draft.id, p_title: draft.title, p_kind: draft.kind,
        p_discount_value: draft.kind === 'buy_x_pay_y' ? 1 : Number(draft.value),
        p_buy_quantity: Number(draft.buy), p_pay_quantity: Number(draft.pay),
        p_starts_at: new Date(startsAt).toISOString(), p_ends_at: new Date(endsAt).toISOString(),
        p_product_ids: draft.targets, p_min_order_value: Number(draft.min),
        p_max_discount_value: optionalNumber(draft.cap), p_max_uses: optionalNumber(draft.limit),
        p_uses_per_user: optionalNumber(draft.perCustomer), p_first_order_only: draft.firstOnly,
      });
      if (error) {
        toast.error(error.code === '22023' ? 'Confira os dados da campanha' : 'Falha ao salvar rascunho');
        return;
      }
      setDraft(emptyDraft);
      toast.success('Rascunho salvo');
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function scheduleMedia(row: Campaign) {
    const publish = !row.enabled;
    if (publish && !window.confirm('Programar a divulgação desta campanha no banner e nos stories? Confirme que as condições anunciadas já estão disponíveis na sua loja.')) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('ce_schedule_promotion_media', { p_id: row.id, p_publish: publish });
      if (error) {
        toast.error(error.code === '22023' ? 'Confira a vigência e os produtos elegíveis' : 'Falha ao atualizar a divulgação');
        return;
      }
      toast.success(publish ? 'Geração do banner e do story enfileirada' : 'Divulgação pausada');
      await load();
    } finally {
      setBusy(false);
    }
  }

  const targets = products.filter(product => draft.targets.includes(product.id));
  const value = Number(draft.value);
  const group = draft.kind === 'buy_x_pay_y';
  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <h2 className="font-semibold">Promoções</h2>
        <p className="text-sm text-muted-foreground">Programe a divulgação de ofertas que já estão disponíveis na sua loja.</p>
        <form className="space-y-3" onSubmit={save}>
          <fieldset disabled={busy} className="space-y-3">
            <label className="block text-sm">Nome da campanha
              <Input required maxLength={160} value={draft.title} onChange={event => setField('title', event.target.value)} />
            </label>
            <label className="block text-sm">Tipo de desconto
              <select className="block w-full rounded border bg-background p-2" value={draft.kind}
                onChange={event => setField('kind', event.target.value as Kind)}>
                {Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
              </select>
            </label>
            {group ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-sm">Leve<Input required type="number" min="2" value={draft.buy} onChange={event => setField('buy', event.target.value)} /></label>
                <label className="text-sm">Pague<Input required type="number" min="1" max={Number(draft.buy) - 1} value={draft.pay} onChange={event => setField('pay', event.target.value)} /></label>
              </div>
            ) : (
              <label className="block text-sm">{draft.kind === 'percentage' ? 'Desconto (%)' : 'Valor em reais'}
                <Input required type="number" min="0.01" max={draft.kind === 'percentage' ? 100 : 1000000}
                  step="0.01" value={draft.value} onChange={event => setField('value', event.target.value)} />
              </label>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm">Início em horário de Brasília
                <Input type="datetime-local" value={draft.start} onChange={event => setField('start', event.target.value)} />
              </label>
              <label className="text-sm">Duração em horas
                <Input required type="number" min="0.01" max="8760" step="any" value={draft.hours} onChange={event => setField('hours', event.target.value)} />
              </label>
              <label className="text-sm">Pedido mínimo (R$)
                <Input required type="number" min="0" step="0.01" value={draft.min} onChange={event => setField('min', event.target.value)} />
              </label>
              <label className="text-sm">Desconto máximo (R$)
                <Input type="number" min="0.01" step="0.01" value={draft.cap} onChange={event => setField('cap', event.target.value)} />
              </label>
              <label className="text-sm">Limite total de usos
                <Input type="number" min="1" value={draft.limit} onChange={event => setField('limit', event.target.value)} />
              </label>
              <label className="text-sm">Limite por cliente
                <Input type="number" min="1" value={draft.perCustomer} onChange={event => setField('perCustomer', event.target.value)} />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.firstOnly} onChange={event => setField('firstOnly', event.target.checked)} />
              Somente na primeira compra
            </label>
            <div className="max-h-48 overflow-auto rounded border p-2">
              {products.map(product => (
                <label key={product.id} className="flex items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={draft.targets.includes(product.id)}
                    onChange={event => setField('targets', event.target.checked
                      ? [...draft.targets, product.id] : draft.targets.filter(id => id !== product.id))} />
                  {product.name}
                </label>
              ))}
            </div>
            {targets.length > 0 && (
              <section aria-label="Prévia do desconto" className="space-y-1 text-sm">
                <h3 className="font-medium">Prévia sobre o preço base {group ? 'do grupo' : 'por unidade'}</h3>
                {targets.map(product => {
                  const price = Math.round(product.price * 100);
                  const original = group ? price * Number(draft.buy) : price;
                  const raw = {
                    percentage: Math.round(price * value / 100),
                    fixed: Math.round(value * 100),
                    target_price: price - Math.round(value * 100),
                    buy_x_pay_y: price * (Number(draft.buy) - Number(draft.pay)),
                  }[draft.kind];
                  const cap = draft.cap ? Math.round(Number(draft.cap) * 100) : original;
                  const savings = Math.max(0, Math.min(original, cap, raw));
                  return <p key={product.id}>{product.name} · <del>{currency.format(original / 100)}</del> → {currency.format((original - savings) / 100)} · economia de {currency.format(savings / 100)}</p>;
                })}
              </section>
            )}
            <div className="flex gap-2">
              <Button type="submit">{draft.id ? 'Salvar alterações' : 'Salvar rascunho'}</Button>
              {draft.id && <Button type="button" variant="outline" onClick={() => setDraft(emptyDraft)}>Sair da edição</Button>}
            </div>
          </fieldset>
        </form>
        {rows.map(row => (
          <div key={row.id} className="flex flex-wrap items-center gap-2 border-t pt-2 text-sm">
            <span className="mr-auto"><strong>{row.title}</strong> · {Date.parse(row.ends_at) <= Date.now() ? 'Encerrada' : row.enabled ? 'Divulgação habilitada' : 'Rascunho'}</span>
            {!row.enabled && <Button size="sm" variant="outline" disabled={busy} onClick={() => openDraft(row, false)}>Editar</Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => openDraft(row, true)}>Duplicar</Button>
            {Date.parse(row.ends_at) > Date.now() && (
              <Button size="sm" disabled={busy} onClick={() => void scheduleMedia(row)}>
                {row.enabled ? 'Pausar divulgação' : 'Programar divulgação'}
              </Button>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
