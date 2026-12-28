import { HttpsError } from 'firebase-functions/v2/https';
import { venueKey } from './utility/entityConfigs';
import type { PlaceFinder } from './utility/geocode';

/**
 * Where a competition's map pin comes from when its venue was typed and not picked from the app's place search:
 * a venue the app already knows (same name, same town), else the venue, address and town looked up as words. One way
 * for the assistants' tools (mcp/), the Add a competition form (submissions.ts) and Manage › Details (`findPlace`).
 * What was typed is never changed: only the pin and the country, region and town it stands in are given back.
 */

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export interface Pin {
  lat: number;
  lng: number;
  country?: string;
  region?: string;
  locality?: string;
}

export interface Placed {
  pin: Pin;
  /** Where that is, in words, to say back (null for a venue the app knows) */
  where: string | null;
  known: boolean;
}

export interface PlaceAsk {
  venue?: string | null;
  address?: string | null;
  town?: string | null;
  /** When the country is known: a place found in another one is the wrong place */
  country?: { iso: string; name?: string };
  /** The address itself was just typed: it says where, even at a venue the app knows by name */
  byAddress?: boolean;
}

/** What to look a place up by: a venue's name alone is too little, so nothing without an address or a town */
export const placeWords = (venue?: string, address?: string, town?: string, country?: string) => (
  address || town ? [venue, address, town, country].filter(Boolean).join(', ') : ''
);

const pinOf = (v: Rec): Pin => Object.fromEntries(
  Object.entries({ lat: v.lat, lng: v.lng, country: str(v.country), region: str(v.region), locality: str(v.locality) }).filter(([, x]) => x !== '' && x != null),
) as unknown as Pin;

/** A venue the app already knows (same name, same town): its map position, so the competition joins it */
async function knownPin(read: (path: string) => Promise<unknown>, venue: string, town: string, country?: { iso: string }): Promise<Pin | null> {
  const key = venueKey(venue, null, town);
  if (!key) return null;
  const entry = await read(`venues:index/${key}`).catch(() => null);
  const id = typeof entry === 'string' ? entry : str((entry as Rec | null)?.id);
  if (!id) return null;
  const v = (await read(`venues/${id}`).catch(() => null)) as Rec | null;
  if (!v || typeof v.lat !== 'number' || typeof v.lng !== 'number') return null;
  if (country && v.country && v.country !== country.iso) return null;
  return pinOf(v);
}

/** The pin for a venue, address and town as typed, or null when there is nothing to go on or nothing is found */
export async function placeOf(read: (path: string) => Promise<unknown>, find: PlaceFinder | undefined, ask: PlaceAsk): Promise<Placed | null> {
  const [venue, address, town] = [str(ask.venue), str(ask.address), str(ask.town)];
  const known = venue && town && !(ask.byAddress && address) ? await knownPin(read, venue, town, ask.country) : null;
  if (known) return { pin: known, where: null, known: true };
  const words = placeWords(venue, address, town, ask.country?.name);
  const hit = words && find ? await find(words).catch(() => null) : null;
  if (!hit || (ask.country && hit.country && hit.country !== ask.country.iso)) return null;
  return { pin: pinOf(hit as unknown as Rec), where: hit.formatted ?? words, known: false };
}

interface Db {
  child(path: string): { get(): Promise<{ val(): unknown }> };
}

/**
 * `findPlace`: Manage › Details asks where a venue typed (not picked) is, and saves the pin with what was typed. Only
 * for someone who manages the competition, so it is not a place search for anyone who asks.
 */
export function getOnFindPlace(db: Db, find: () => PlaceFinder) {
  const read = async (path: string) => (await db.child(path).get()).val();
  return async (data: Rec | null, ctx: { auth?: { uid?: string } }): Promise<Placed | null> => {
    const uid = ctx.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', '');
    const id = str(data?.competitionId);
    if (!id || /[.#$/[\]]/.test(id)) throw new HttpsError('invalid-argument', 'Which competition?');
    const perms = ((await read(`users:permissions/${uid}`)) ?? {}) as { admin?: boolean; competitions?: Rec };
    if (perms.admin !== true && perms.competitions?.[id] !== true) throw new HttpsError('permission-denied', '');
    const short = (v: unknown) => str(v).slice(0, 200);
    return placeOf(read, find(), { venue: short(data?.venue), address: short(data?.address), town: short(data?.location), byAddress: data?.changed === 'address' });
  };
}
