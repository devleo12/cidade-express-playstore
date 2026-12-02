import { supabase } from '@/integrations/supabase/client';

export interface CityScope {
  city?: string | null;
  state?: string | null;
}

export function normalizeCity(value?: string | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function normalizeState(value?: string | null): string {
  return (value || '').trim().toUpperCase();
}

export function isSameCity(a?: CityScope | null, b?: CityScope | null): boolean {
  if (!a?.city || !b?.city) return false;
  const sameCity = normalizeCity(a.city) === normalizeCity(b.city);
  const sameState = !a.state || !b.state || normalizeState(a.state) === normalizeState(b.state);
  return sameCity && sameState;
}

export function cityScopeLabel(scope?: CityScope | null): string {
  if (!scope?.city) return 'cidade nao definida';
  return `${scope.city}${scope.state ? `/${normalizeState(scope.state)}` : ''}`;
}

export function getCompanyScope(company: any): CityScope {
  return {
    city: company?.city || company?.city_name || company?.cities?.name || company?.city?.name,
    state: company?.state || company?.city_state || company?.cities?.state || company?.city?.state,
  };
}

export async function getCurrentUserScope(): Promise<CityScope> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return {};

  const { data: publicUser } = await supabase
    .from('users')
    .select('city, state')
    .eq('id', user.id)
    .maybeSingle();

  if (publicUser?.city) {
    return { city: publicUser.city, state: publicUser.state || null };
  }

  // Perfis antigos gravavam endereço somente em profiles. O metadata é a
  // última proteção para cadastros que ainda aguardavam confirmação de email.
  const { data: profile } = await supabase
    .from('profiles')
    .select('city, state')
    .eq('id', user.id)
    .maybeSingle();

  const fallback: CityScope = {
    city: profile?.city || user.user_metadata?.city || null,
    state: profile?.state || user.user_metadata?.state || null,
  };

  if (fallback.city) {
    // Auto-reparo best-effort: a próxima leitura não dependerá do fallback.
    await supabase.from('users').update({
      city: fallback.city,
      state: fallback.state,
    }).eq('id', user.id);
  }

  return fallback;
}

export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

export function calculateDeliveryFee(
  distanceKm: number,
  baseFee: number = 4.00,
  feePerKm: number = 1.50
): number {
  const total = baseFee + (distanceKm * feePerKm);
  return Math.round(total * 100) / 100;
}

export function isWithinRadius(
  centerLat: number,
  centerLon: number,
  pointLat: number,
  pointLon: number,
  radiusKm: number
): boolean {
  const distance = calculateDistance(centerLat, centerLon, pointLat, pointLon);
  return distance <= radiusKm;
}

export function formatDistance(km: number): string {
  if (km < 1) {
    return `${Math.round(km * 1000)}m`;
  }
  return `${km.toFixed(1)}km`;
}

export function estimateDeliveryTime(distanceKm: number, avgSpeedKmh: number = 20): number {
  const travelTime = (distanceKm / avgSpeedKmh) * 60;
  return Math.round(travelTime + 3);
}
