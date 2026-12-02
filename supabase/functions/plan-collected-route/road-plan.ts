export const MAX_STOPS = 12;
const GPS_MAX_AGE_MS = 120_000;
const GPS_MAX_CLOCK_SKEW_MS = 15_000;

function coordinate(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    return NaN;
  }
  return Number(value);
}

export function readCoordinates(latitude: unknown, longitude: unknown) {
  const lat = coordinate(latitude);
  const lon = coordinate(longitude);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
  return { lat, lon };
}

export function hasFreshGps(updatedAt: unknown, now = Date.now()) {
  if (typeof updatedAt !== 'string' || !updatedAt) return false;
  const age = now - Date.parse(updatedAt);
  return age >= -GPS_MAX_CLOCK_SKEW_MS && age <= GPS_MAX_AGE_MS;
}

export function parseOrderIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STOPS) return null;
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return null;
    ids.push(id.toLowerCase());
  }
  return new Set(ids).size === ids.length ? ids : null;
}

type RoadLeg = { time: number; distance: number };
type RoadRoute = { order_id: string; distance_km: number; travel_minutes: number };
type Plan = { ok: true; route: RoadRoute[]; totalSeconds: number } | { ok: false; reason: 'incomplete_matrix' | 'unreachable' };

function readLeg(value: unknown): RoadLeg | null {
  if (!value || typeof value !== 'object') return null;
  const { time, distance } = value as Partial<RoadLeg>;
  if (typeof time !== 'number' || typeof distance !== 'number'
    || !Number.isFinite(time) || !Number.isFinite(distance) || time < 0 || distance < 0) return null;
  return { time, distance };
}

/** Directed open path, beginning at GPS and visiting every stop once. */
export function planRoadRoute(orderIds: readonly string[], upstream: unknown): Plan {
  const stops = orderIds.length;
  const size = stops + 1;
  if (stops < 1 || stops > MAX_STOPS || new Set(orderIds).size !== stops
    || !Array.isArray(upstream) || upstream.length !== size
    || upstream.some(row => !Array.isArray(row) || row.length !== size)) {
    return { ok: false, reason: 'incomplete_matrix' };
  }
  const matrix = upstream.map(row => row.map(readLeg));
  const allVisited = (1 << stops) - 1;
  const costs = new Float64Array((allVisited + 1) * stops).fill(Infinity);
  const parents = new Int8Array(costs.length).fill(-1);
  for (let stop = 0; stop < stops; stop++) {
    const leg = matrix[0][stop + 1];
    if (leg) costs[(1 << stop) * stops + stop] = leg.time;
  }

  for (let visited = 1; visited <= allVisited; visited++) {
    for (let last = 0; last < stops; last++) {
      const cost = costs[visited * stops + last];
      if (!Number.isFinite(cost)) continue;
      for (let next = 0; next < stops; next++) {
        if (visited & (1 << next)) continue;
        const leg = matrix[last + 1][next + 1];
        if (!leg) continue;
        const target = (visited | (1 << next)) * stops + next;
        const total = cost + leg.time;
        if (total < costs[target]) {
          costs[target] = total;
          parents[target] = last;
        }
      }
    }
  }

  let last = -1;
  let totalSeconds = Infinity;
  for (let stop = 0; stop < stops; stop++) {
    const cost = costs[allVisited * stops + stop];
    if (cost < totalSeconds) {
      last = stop;
      totalSeconds = cost;
    }
  }
  if (last < 0) return { ok: false, reason: 'unreachable' };

  const sequence: number[] = [];
  let remaining = allVisited;
  while (last >= 0) {
    sequence.push(last);
    const previous = parents[remaining * stops + last];
    remaining ^= 1 << last;
    last = previous;
  }
  sequence.reverse();
  const route = sequence.map((stop, index) => {
    const from = index === 0 ? 0 : sequence[index - 1] + 1;
    const leg = matrix[from][stop + 1]!;
    return { order_id: orderIds[stop], distance_km: leg.distance, travel_minutes: Math.ceil(leg.time / 60) };
  });
  return { ok: true, route, totalSeconds };
}
