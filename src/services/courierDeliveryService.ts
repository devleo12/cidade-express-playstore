import { supabase } from '@/integrations/supabase/client';

export async function collectCourierOrder(orderId: string, code: string, method: 'manual' | 'qr' | 'barcode' = 'manual') {
  const { data, error } = await supabase.rpc('ce_collect_delivery', { p_order_id: orderId, p_code: code, p_method: method });
  if (error) throw new Error(error.message);
  return data as { success: boolean; status: string; message: string; collected_at?: string };
}


export interface CourierDelivery {
  id: string;
  status: string;
  customer_code_is_birth_date?: boolean;
  delivery_address: string | null;
  delivery_city: string | null;
  delivery_state: string | null;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
  delivery_fee: number;
  total_price: number;
  delivery_due_at: string | null;
  notes: string | null;
  created_at: string;
  company: {
    name: string;
    address: string | null;
    city: string | null;
    state: string | null;
    cep: string | null;
    phone: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  client: { name: string; phone: string | null } | null;
  items: Array<{ quantity: number; notes: string | null; product: { name: string } | null }>;
}

const DELIVERY_COLUMNS = `
  id, status, customer_code_is_birth_date, delivery_address, delivery_city, delivery_state,
  delivery_fee, total_price, delivery_due_at, notes, created_at,
  delivery_latitude, delivery_longitude,
  company:order_companies(name, address, city, state, cep, phone, latitude, longitude),
  client:users!orders_client_id_fkey(name, phone),
  items:order_items(quantity, notes, product:products(name))
`;

export async function getCourierDeliveries(
  courierId: string,
  statuses: string[] = ['on_delivery', 'picked_up'],
): Promise<CourierDelivery[]> {
  const { data, error } = await supabase.from('orders')
    .select(DELIVERY_COLUMNS)
    .eq('courier_id', courierId)
    .in('status', statuses)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as CourierDelivery[];
}

export function fullDeliveryAddress(address?: string | null, city?: string | null, state?: string | null, cep?: string | null): string {
  const street = (address || '').trim();
  if (!street) return '';
  const normalized = street.toLocaleLowerCase('pt-BR');
  const suffixParts = [city, state].filter(Boolean).join('/');
  const postal = cep?.trim() ? `CEP ${cep.trim()}` : '';
  const suffix = [suffixParts, postal].filter(Boolean).join(' · ');
  if (!suffix || (city && normalized.includes(city.toLocaleLowerCase('pt-BR')) && (!cep || normalized.includes(cep)))) {
    return street;
  }
  return `${street}, ${suffix}`;
}

export function routeLinks(destination: string, coordinates?: { latitude: number | null; longitude: number | null } | null) {
  const validCoords = coordinates?.latitude != null && coordinates?.longitude != null &&
    Number.isFinite(coordinates.latitude) && Number.isFinite(coordinates.longitude) &&
    Math.abs(coordinates.latitude) <= 90 && Math.abs(coordinates.longitude) <= 180 &&
    !(coordinates.latitude === 0 && coordinates.longitude === 0);
  // Textual address retains street number; coordinates are a fallback only.
  const exactDestination = destination.trim() || (validCoords ? `${coordinates!.latitude},${coordinates!.longitude}` : '');
  const google = new URL('https://www.google.com/maps/dir/');
  google.searchParams.set('api', '1');
  google.searchParams.set('destination', exactDestination);
  google.searchParams.set('travelmode', 'driving');
  google.searchParams.set('dir_action', 'navigate');

  const waze = new URL('https://waze.com/ul');
  waze.searchParams.set('q', exactDestination);
  waze.searchParams.set('navigate', 'yes');

  const apple = new URL('https://maps.apple.com/');
  apple.searchParams.set('daddr', exactDestination);

  return {
    google: google.toString(),
    waze: waze.toString(),
    apple: apple.toString(),
    system: `geo:0,0?q=${encodeURIComponent(exactDestination)}`,
  };
}
