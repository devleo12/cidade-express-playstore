import type { Company } from './types';

export type LocationAnchor = {
  address?: string | null;
  addressNumber?: string | null;
  neighborhood?: string | null;
  postalCode?: string | null;
  city?: string | null;
  state?: string | null;
};

export type NearbyStore = {
  company: Company;
  distanceKm: number | null;
  proximity: 'coordinates' | 'same_address' | 'same_postal_code';
};

const normalize = (value: unknown) => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR')
  .replace(/\b(rua|avenida|av|travessa|rodovia|estrada|alameda)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

export function validCoordinates(latitude: unknown, longitude: unknown) {
  const lat = Number(latitude); const lng = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    && !(lat === 0 && lng === 0);
}

export function distanceKm(origin: {latitude:number;longitude:number}, company: Company) {
  const latitude = Number(company.latitude); const longitude = Number(company.longitude);
  const radians = Math.PI / 180;
  const deltaLatitude = (latitude - origin.latitude) * radians;
  const deltaLongitude = (longitude - origin.longitude) * radians;
  const value = Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(origin.latitude * radians) * Math.cos(latitude * radians) * Math.sin(deltaLongitude / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(value)));
}

function sameCity(anchor: LocationAnchor, company: Company) {
  const city = normalize(anchor.city); const state = normalize(anchor.state);
  return Boolean(city && normalize(company.city) === city && (!state || normalize(company.state) === state));
}

function addressMatch(anchor: LocationAnchor, company: Company) {
  if (!sameCity(anchor, company)) return false;
  const companyAddress = normalize(company.address);
  const userAddress = normalize(`${anchor.address ?? ''} ${anchor.addressNumber ?? ''}`);
  if (companyAddress.length < 6 || userAddress.length < 6) return false;
  return companyAddress === userAddress || companyAddress.includes(userAddress) || userAddress.includes(companyAddress);
}

export function findNearbyStores(
  companies: Company[],
  coordinates: {latitude:number;longitude:number} | null | undefined,
  anchor: LocationAnchor | null | undefined,
  radiusKm = 5,
): NearbyStore[] {
  return companies.flatMap((company): NearbyStore[] => {
    if (coordinates && validCoordinates(company.latitude, company.longitude)) {
      const distance = distanceKm(coordinates, company);
      return distance <= radiusKm ? [{ company, distanceKm: distance, proximity: 'coordinates' }] : [];
    }
    if (!anchor) return [];
    if (addressMatch(anchor, company)) {
      return [{ company, distanceKm: null, proximity: 'same_address' }];
    }
    const userPostalCode = digits(anchor.postalCode); const companyPostalCode = digits(company.cep);
    if (sameCity(anchor, company) && userPostalCode.length === 8 && userPostalCode === companyPostalCode) {
      return [{ company, distanceKm: null, proximity: 'same_postal_code' }];
    }
    return [];
  }).sort((left, right) => {
    if (left.proximity === 'same_address' && right.proximity !== 'same_address') return -1;
    if (right.proximity === 'same_address' && left.proximity !== 'same_address') return 1;
    if (left.distanceKm == null) return right.distanceKm == null ? 0 : -1;
    if (right.distanceKm == null) return 1;
    return left.distanceKm - right.distanceKm;
  });
}
