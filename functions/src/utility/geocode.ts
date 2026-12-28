export interface GeocodeHit {
  lat: number;
  lng: number;
  country: string | null;
  region: string | null;
  locality: string | null;
  /** The place as Google writes it, to say back where a pin went */
  formatted: string | null;
}

interface GeocodeResponse {
  status: string;
  results: Array<{
    formatted_address?: string;
    geometry: { location: { lat: number; lng: number } };
    address_components: Array<{ short_name: string; types: string[] }>;
  }>;
}

// `address=…` finds a place from its words; `latlng=…` names the place at a
// map position.
export async function geocode(query: string, apiKey: string, timeoutMs = 10_000): Promise<GeocodeHit | null> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?${query}&key=${apiKey}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    console.error(`HTTP ${res.status} for "${query}"`);
    return null;
  }
  const body = (await res.json()) as GeocodeResponse;
  if (body.status !== 'OK' || body.results.length === 0) {
    console.warn(`no result for "${query}" (status=${body.status})`);
    return null;
  }
  const hit = body.results[0];
  const findComp = (type: string) => hit.address_components.find((c) => c.types.includes(type));
  const countryComp = findComp('country');
  const regionComp = findComp('administrative_area_level_1');
  // UK addresses have a postal town instead (Manage's venue search does the same).
  const localityComp = findComp('locality') ?? findComp('postal_town');
  return {
    lat: hit.geometry.location.lat,
    lng: hit.geometry.location.lng,
    country: countryComp ? countryComp.short_name : null,
    region: regionComp ? regionComp.short_name : null,
    locality: localityComp ? localityComp.short_name : null,
    formatted: hit.formatted_address ?? null,
  };
}

/** Finds a place from its words (venue, address, town), or null when there is none */
export type PlaceFinder = (words: string) => Promise<GeocodeHit | null>;

export const placeFinder = (apiKey: () => string): PlaceFinder => (words) => (
  geocode(`address=${encodeURIComponent(words)}`, apiKey(), 5_000)
);

/**
 * The emulators' stand-in, so tests never call Google: the same words always land on the same made-up spot in
 * Alberta, and words with “nowhere” in them find nothing.
 */
export const emulatorPlaceFinder: PlaceFinder = async (words) => {
  if (/nowhere/i.test(words)) return null;
  let hash = 0;
  for (const ch of words.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) % 1_000_000;
  return {
    lat: 49 + (hash % 1000) / 100,
    lng: -120 + (Math.floor(hash / 1000) % 1000) / 100,
    country: 'CA',
    region: 'AB',
    locality: 'Calgary',
    formatted: words,
  };
};
