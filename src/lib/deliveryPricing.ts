export interface Coordinates { latitude: number; longitude: number }

export interface DeliveryQuote {
  fee: number;
  estimatedRouteKm: number | null;
  source: 'base' | 'estimate' | 'routing';
  locationPrecision?: 'gps' | 'building' | 'amenity' | 'street' | 'postcode' | string;
}

export interface KmPricing { pricePerKm: number; minimumFee: number; fallbackKm: number; roundingIncrement: number }

export function quoteByKm(distanceKm: number | null, pricing: KmPricing): number {
  const km = distanceKm != null && Number.isFinite(distanceKm) && distanceKm >= 0
    ? distanceKm : pricing.fallbackKm;
  const raw = Math.max(pricing.minimumFee, km * pricing.pricePerKm);
  return Math.round(Math.ceil(raw / pricing.roundingIncrement) * pricing.roundingIncrement * 100) / 100;
}

const ROAD_DISTANCE_FACTOR = 1.3;

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const latitudeA = radians(a.latitude);
  const latitudeB = radians(b.latitude);
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(latitudeA) * Math.cos(latitudeB) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function quoteDelivery(baseFee: number, extraKmFee: number, includedKm: number,
  from?: Coordinates | null, to?: Coordinates | null, routedKm?: number | null): DeliveryQuote {
  if (!from || !to || !Number.isFinite(from.latitude) || !Number.isFinite(from.longitude)
    || !Number.isFinite(to.latitude) || !Number.isFinite(to.longitude)) {
    return { fee: baseFee, estimatedRouteKm: null, source: 'base' };
  }
  // A interface aceita uma distancia de rota real quando um provedor for configurado.
  const hasRoute = routedKm != null && Number.isFinite(routedKm) && routedKm >= 0;
  const distance = hasRoute ? routedKm : haversineKm(from, to) * ROAD_DISTANCE_FACTOR;
  const fee = Math.round((baseFee + Math.max(0, distance - includedKm) * extraKmFee) * 100) / 100;
  return { fee, estimatedRouteKm: Math.round(distance * 10) / 10, source: hasRoute ? 'routing' : 'estimate' };
}
