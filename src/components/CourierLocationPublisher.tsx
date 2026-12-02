import { useEffect, useRef, useState } from 'react';
import { MapPinOff } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';

/** Mantém a posição do entregador atualizada em qualquer tela do portal. */
export function CourierLocationPublisher() {
  const { user, role } = useAuth();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const lastSaved = useRef(0);
  const lastPoint = useRef<{ lat: number; lon: number } | null>(null);
  const saveInFlight = useRef(false);
  const refreshInFlight = useRef(false);

  useEffect(() => {
    if (role !== 'courier' || !user?.id) return;
    let alive = true;
    const refresh = async () => {
      if (refreshInFlight.current) return;
      refreshInFlight.current = true;
      try {
        const { data } = await supabase.from('couriers')
          .select('id, availability_status').eq('user_id', user.id).maybeSingle();
        if (!alive || !data) return;
        const { data: activeOrders } = await supabase.from('orders').select('id')
          .eq('courier_id', data.id).in('status', ['on_delivery', 'picked_up']).limit(1);
        if (alive) setWorking(['online', 'busy'].includes(data.availability_status) || Boolean(activeOrders?.length));
      } finally {
        refreshInFlight.current = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
    window.addEventListener('cidade-express:courier-availability', refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('cidade-express:courier-availability', refresh);
    };
  }, [role, user?.id]);

  useEffect(() => {
    if (!working || !user?.id) { setError(''); return; }
    if (!navigator.geolocation) { setError('Este dispositivo não oferece localização.'); return; }
    let alive = true;
    const onPosition = async (position: GeolocationPosition) => {
      if (!alive || document.visibilityState !== 'visible' || saveInFlight.current) return;
      const { latitude, longitude, accuracy } = position.coords;
      if (accuracy > 120) { setError('Sinal GPS impreciso. Vá para uma área aberta.'); return; }
      const now = Date.now();
      const old = lastPoint.current;
      const moved = !old || Math.abs(old.lat - latitude) > 0.00007 || Math.abs(old.lon - longitude) > 0.00007;
      // Mesmo em movimento, no maximo um write a cada 30 s. O timestamp e
      // reservado antes do await para impedir callbacks do watchPosition de
      // enfileirarem PATCHes enquanto o banco esta lento.
      if (now - lastSaved.current < 30000 || (!moved && now - lastSaved.current < 120000)) return;
      saveInFlight.current = true;
      lastSaved.current = now;
      try {
        const { error: saveError } = await supabase.from('couriers').update({
          latitude, longitude, location_accuracy_m: accuracy, location_updated_at: new Date(position.timestamp).toISOString(),
        }).eq('user_id', user.id);
        if (!alive) return;
        if (saveError) { setError('Não foi possível enviar sua localização. Verifique a conexão.'); return; }
        lastPoint.current = { lat: latitude, lon: longitude };
        setError('');
      } finally {
        saveInFlight.current = false;
      }
    };
    const onError = (geoError: GeolocationPositionError) => {
      if (!alive) return;
      setError(geoError.code === 1
        ? 'Ative a permissão de localização para receber e acompanhar entregas.'
        : 'Localização indisponível. Confira o GPS e a conexão.');
    };
    const options: PositionOptions = { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 };
    const watchId = navigator.geolocation.watchPosition(onPosition, onError, options);
    const onVisible = () => {
      if (document.visibilityState === 'visible') navigator.geolocation.getCurrentPosition(onPosition, onError, options);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [working, user?.id]);

  if (!working || !error) return null;
  return <div role="alert" className="flex items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">
    <MapPinOff className="h-4 w-4 shrink-0" />{error} Sem uma posição recente, cliente e loja verão o rastreamento como indisponível.
  </div>;
}
