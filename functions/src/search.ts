import { HttpsError } from 'firebase-functions/v2/https';

// What both searches share: v4's (memorySearch.ts) and v3's (dancers.ts, on Typesense).

type EntityType = 'competitions' | 'dancers' | 'judges' | 'pipers' | 'places' | 'organisations';
export const ALL_TYPES: EntityType[] = ['competitions', 'dancers', 'judges', 'pipers', 'places', 'organisations'];

export interface SearchAllParams {
  q?: string;
  perGroup?: number;
  types?: EntityType[];
}

export function emptyOut() {
  return {
    competitions: null,
    dancers: null,
    judges: null,
    pipers: null,
    places: null,
    organisations: null,
  };
}

/**
 * A Typesense filter value list. Each id is quoted, so ids with commas or
 * other filter syntax in them stay one value (RTDB keys allow most of it).
 */
export function filterList(ids: string[]): string {
  return `[${ids.filter((id) => !id.includes('`')).map((id) => `\`${id}\``).join(',')}]`;
}

/**
 * The caller's q, or '' when it has no word to find. Typesense (v3's search)
 * drops punctuation and reads `-word` as "not word", and a q with no word left
 * searches everything, as `*` does, so one word must start with a letter or
 * digit.
 */
export function searchTerm(q: unknown): string {
  const text = (typeof q === 'string' ? q : '').trim().slice(0, 200);
  return text.split(' ').some((word) => /^[\p{L}\p{N}]/u.test(word)) ? text : '';
}

/** What a caller hears when search fails. The error itself holds the request, so it stays here. */
export function searchFailed(error: any) {
  console.error('search failed', error?.httpStatus ?? error?.code, error?.message);
  return new HttpsError('unavailable', 'Search isn’t answering. Try again in a minute.');
}

/**
 * A people search's hits as the apps read them: the index's `name` and
 * `competitionId` as `$name` and `$competitionId`. Newer Typesense reads a
 * leading `$` in a filter, group_by or include_fields as a join, so the
 * index can't have them itself.
 */
export function withAppKeys(result: any) {
  if (!result) return result;
  const rename = (hit: any) => {
    const { name, competitionId, ...rest } = hit?.document || {};
    return { ...hit, document: { ...rest, $name: name, $competitionId: competitionId } };
  };
  return {
    ...result,
    ...(result.hits && { hits: result.hits.map(rename) }),
    ...(result.grouped_hits && {
      grouped_hits: result.grouped_hits.map((g: any) => ({ ...g, hits: g.hits?.map(rename) })),
    }),
  };
}
