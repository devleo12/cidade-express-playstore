import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { MapPin, Navigation, RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';

const DeliveryMap = lazy(() => import('@/components/DeliveryMap'));
type Point = { lat: number; lng: number };
type CourierLocationRow = {
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_updated_at: string | null;
  last_location_update: string | null;
};

interface Props {
  courierId: string;
  status: string;
  shop?: Point | null;
  destination?: Point | null;
  destinationAddress?: string | null;
}

const MAX_AGE_MS = 2 * 60 * 1000;

export function CourierRouteTracking({ courierId, status, shop, destination, destinationAddress }: Props) {
  const [point, setPoint] = useState<Point | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');

  const applyRow = useCallback((data: CourierLocationRow) => {
    setError('');
    setPoint(data.latitude != null && data.longitude != null
      ? { lat: Number(data.latitude), lng: Number(data.longitude) } : null);
    setAccuracy(data.location_accuracy_m == null ? null : Number(data.location_accuracy_m));
    setUpdatedAt(data.location_updated_at || data.last_location_update || null);
    setNow(Date.now());
  }, []);

  const load = useCallback(async () => {
    const { data, error: readError } = await supabase.from('order_couriers')
      .select('latitude, longitude, location_accuracy_m, location_updated_at, last_location_update')
      .eq('id', courierId).maybeSingle();
    if (readError) { setPoint(null); setUpdatedAt(null); setError('Não foi possível consultar a posição do entregador.'); return; }
    if (!data) { setPoint(null); setUpdatedAt(null); setError('Posição do entregador indisponível.'); return; }
    applyRow(data as CourierLocationRow);
  }, [courierId, applyRow]);

  useEffect(() => {
    void load();
    const channel = supabase.channel(`courier-route-${courierId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'couriers', filter: `id=eq.${courierId}` },
        () => { void load(); })
      .subscribe();
    const clockTimer = window.setInterval(() => setNow(Date.now()), 10000);
    const fallbackTimer = window.setInterval(() => { if (!document.hidden) void load(); }, 15000);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(clockTimer);
      window.clearInterval(fallbackTimer);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [courierId, load, applyRow]);

  const age = updatedAt ? now - new Date(updatedAt).getTime() : Number.POSITIVE_INFINITY;
  const fresh = point && age >= 0 && age <= MAX_AGE_MS && (accuracy == null || accuracy <= 150);
  const collecting = status === 'on_delivery';
  const target = collecting ? shop : destination;
  const targetLabel = collecting ? 'loja' : 'endereço de entrega';
  const mapsUrl = fresh && target
    ? `https://www.google.com/maps/dir/?api=1&origin=${point.lat}%2C${point.lng}&destination=${target.lat}%2C${target.lng}&travelmode=driving`
    : null;

  return <section className="space-y-2 rounded-xl border bg-card p-3" aria-label="Acompanhar entregador">
    <div className="flex items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold">Acompanhar entregador</h3>
        <p className="text-xs text-muted-foreground">{collecting ? 'A caminho da loja para coletar' : 'A caminho do cliente'}</p>
      </div>
      <Button variant="ghost" size="icon" onClick={() => load()} aria-label="Atualizar posição">
        <RefreshCw className="h-4 w-4" />
      </Button>
    </div>
    {error && <p role="status" className="text-xs text-amber-700">{error}</p>}
    {!error && !fresh && <p role="status" className="text-xs text-amber-700">
      {point ? 'A última posição está desatualizada ou imprecisa. Aguardando novo sinal GPS.' : 'Aguardando sinal GPS do entregador.'}
    </p>}
    {fresh && <>
      <p className="flex items-center gap-1 text-xs text-emerald-700"><MapPin className="h-3.5 w-3.5" />
        Posição recebida há {Math.max(0, Math.floor(age / 1000))} s{accuracy != null ? ` · precisão aproximada ${Math.round(accuracy)} m` : ''}
      </p>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-muted" />}>
        <DeliveryMap
          courierLocation={point}
          companyLocation={collecting ? shop : null}
          clientLocation={collecting ? null : destination}
          approximateDestination={target}
          height="260px"
        />
      </Suspense>
      <p className="text-xs text-muted-foreground">
        {target ? `Linha pontilhada: direção aproximada até ${targetLabel}, não o trajeto pelas ruas.`
          : `Destino sem coordenada confirmada; mostramos somente a posição do entregador. ${destinationAddress || ''}`}
      </p>
      {mapsUrl && <a className="inline-flex items-center gap-1 text-xs font-medium text-primary underline" href={mapsUrl} target="_blank" rel="noopener noreferrer">
        <Navigation className="h-3.5 w-3.5" /> Ver trajeto no mapa
      </a>}
    </>}
  </section>;
}
