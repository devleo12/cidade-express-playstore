import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

type Product = { id: string; name: string; category: string | null; image: string | null; images: string[] | null };
type Batch = {
  id: string;
  product_ids: string[];
  status: 'submitting' | 'queued' | 'completed' | 'failed';
  result: { error?: string; saved?: number; skipped?: number; failed?: number };
  created_at: string;
};
type Catalog = { products: Product[]; configured: boolean };

export default function AdminProductImages({ sessionId, onChanged }: { sessionId: string; onChanged: () => void }) {
  return <ProductImages key={sessionId} sessionId={sessionId} onChanged={onChanged} />;
}

function ProductImages({ sessionId, onChanged }: { sessionId: string; onChanged: () => void }) {
  const [items, setItems] = useState<Product[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [configured, setConfigured] = useState(false);
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState('10');
  const [busy, setBusy] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [providerStatus, setProviderStatus] = useState('');

  const call = useCallback(async function <T,>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await supabase.functions.invoke<T>('admin-product-image', {
      body: { ...body, sessionId },
    });
    if (error) {
      const detail = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
      throw new Error(detail?.error || error.message);
    }
    if (!data) throw new Error('Resposta vazia do servidor.');
    return data;
  }, [sessionId]);

  const loadProducts = useCallback(async () => {
    const all: Product[] = [];
    for (let offset = 0; ; offset += 200) {
      const page = await call<Catalog>({ action: 'list', offset });
      setConfigured(page.configured);
      all.push(...page.products);
      if (page.products.length < 200 || offset >= 100000) break;
    }
    setItems(all);
  }, [call]);

  const loadBatches = useCallback(async () => {
    const response = await call<{ batches: Batch[] }>({ action: 'batch_list' });
    setBatches(response.batches);
  }, [call]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      await Promise.all([loadProducts(), loadBatches()]);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  }, [loadProducts, loadBatches]);

  useEffect(() => { void refresh(); }, [refresh]);

  const active = batches.find(batch => batch.status === 'submitting' || batch.status === 'queued');
  const activeId = active?.id;
  const sync = useCallback(async (batchId: string, showError: boolean) => {
    setSyncing(true);
    try {
      const response = await call<{ batch: Batch; providerStatus?: string }>({ action: 'batch_sync', batchId });
      setProviderStatus(response.providerStatus || '');
      setBatches(previous => previous.map(batch => batch.id === batchId ? response.batch : batch));
      if (response.batch.status === 'completed' || response.batch.status === 'failed') {
        await loadProducts();
        if (response.batch.result.saved) onChanged();
      }
    } catch (error) {
      if (showError) toast.error(String(error));
    } finally {
      setSyncing(false);
    }
  }, [call, loadProducts, onChanged]);

  useEffect(() => {
    if (!activeId || !configured || syncing) return;
    const timer = window.setTimeout(() => { void sync(activeId, false); }, 30_000);
    return () => window.clearTimeout(timer);
  }, [activeId, configured, syncing, sync]);

  const missing = items.filter(product => !product.image && !product.images?.length &&
    `${product.name} ${product.category || ''}`.toLowerCase().includes(filter.toLowerCase()));
  const count = Math.min(50, Math.max(1, Math.floor(Number(limit) || 1)));
  const canCreate = configured && !busy && !active;

  const create = async (products: Product[]) => {
    if (!canCreate || !products.length ||
        !window.confirm(`Enviar ${products.length} produto(s) para gerar imagens ilustrativas? A OpenAI cobra pela geração em lote.`)) return;
    setBusy(true);
    setProviderStatus('');
    try {
      const { batch } = await call<{ batch: Batch }>({
        action: 'batch_create', productIds: products.map(product => product.id),
      });
      setBatches(previous => [batch, ...previous].slice(0, 10));
      toast.success('Lote enviado à OpenAI.');
    } catch (error) {
      toast.error(String(error));
      await loadBatches().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border p-4">
      <h2 className="text-lg font-semibold">Gerador de imagens IA</h2>
      <p className="text-sm text-muted-foreground">
        A OpenAI processa o lote em até 24 horas, mesmo com a tela fechada. Volte a esta área para sincronizar as imagens. Fotos existentes são preservadas.
      </p>
      {!configured && !busy && <p className="text-sm text-amber-600">Configure OPENAI_API_KEY no Supabase.</p>}
      <Input aria-label="Filtrar produtos" placeholder="Filtrar nome ou categoria" value={filter} onChange={event => setFilter(event.target.value)} />
      <p>{items.length} produtos · {missing.length} sem imagem no filtro</p>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Quantidade de produtos no lote" className="w-24" type="number" min={1} max={50} value={limit} onChange={event => setLimit(event.target.value)} />
        <Button disabled={!canCreate || !missing.length} onClick={() => void create(missing.slice(0, count))}>Gerar lote</Button>
        <Button variant="outline" disabled={busy || syncing} onClick={() => {
          if (activeId && configured) void sync(activeId, true);
          else void refresh();
        }}>{syncing ? 'Sincronizando…' : 'Atualizar'}</Button>
      </div>
      {batches.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite">
          {batches.map(batch => (
            <li key={batch.id}>
              {new Date(batch.created_at).toLocaleString('pt-BR')} · {batch.product_ids.length} produto(s) · {' '}
              {batch.status === 'submitting' && 'Aguardando confirmação do envio'}
              {batch.status === 'queued' && (providerStatus === 'finalizing' ? 'Finalizando na OpenAI' : 'Em processamento')}
              {batch.status === 'failed' && (batch.result.error || 'Lote encerrado sem imagens')}
              {batch.status === 'completed' && `${batch.result.saved} salvas · ${batch.result.failed} falhas · ${batch.result.skipped} ignoradas`}
            </li>
          ))}
        </ul>
      )}
      <div className="max-h-96 space-y-2 overflow-auto">
        {missing.map(product => (
          <div key={product.id} className="flex items-center justify-between gap-2 border-b py-2">
            <span>{product.name}</span>
            <Button size="sm" variant="outline" disabled={!canCreate} onClick={() => void create([product])}>Gerar</Button>
          </div>
        ))}
      </div>
    </div>
  );
}
