import { competitionDoc, dayOf } from './competitions';
import { searchDocs } from './dancers';
import { ALL_TYPES, emptyOut, searchFailed, searchTerm, type SearchAllParams } from './search';
import { liveData } from './utility/live';
import { personName } from './utility/entityConfigs';
import { normalizeName } from './utility/normalize';
import { searchable, searchWords, type Searchable } from './utility/wordSearch';

// searchAll without a search server: the names, venues, and towns are in the
// database already, in the indexes the profiles keep, and are few enough
// (about 9,000) for each instance to hold and search in memory. Answers in
// the shape Typesense gave, which the apps in the stores read.

interface Person {
  name: string;
  location?: string;
  image?: string;
  /** Only from a competition that isn't public: a profile holds the rest. */
  competitionId?: string;
  count: number;
}

type Competition = ReturnType<typeof competitionDoc>;
type StaffType = 'judges' | 'pipers';

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const values = (v: any): any[] => Object.values(v || {}).filter(Boolean);
const byName = (a: Person, b: Person) => b.count - a.count || a.name.localeCompare(b.name);

const people = (index: any) => values(index).filter((e) => text(e.name)).map((e) => searchable<Person>({
  name: e.name,
  location: text(e.location),
  image: text(e.image),
  count: Number(e.appearanceCount) || 0,
}, [e.name]));

const PLACES = { venues: 'venue', localities: 'locality', regions: 'region' } as const;
const STAFF: Record<StaffType, string> = { judges: 'Judge', pipers: 'Piper' };
const PRIVATE_TTL_MS = 60 * 1000;

export function getOnMemorySearch(db: any) {
  const data = liveData(db);
  const ids = (value: any) => Object.keys(value || {});
  const publishedIds = data.at('competitions:published', ids);
  const listedIds = data.at('competitions:listed', ids);
  const competitions = data.at('competitions', (value) => Object.entries(value || {}).map(([competitionId, comp]) => {
    const doc = competitionDoc(comp, { competitionId });
    return {
      doc,
      all: searchable(doc, [doc.name, doc.venue, doc.location, doc.locality, doc.region, doc.country]),
    };
  }));
  const index = {
    dancers: data.at('dancers:index', people),
    judges: data.at('judges:index', people),
    pipers: data.at('pipers:index', people),
  };

  // The people in a competition that isn't public yet, for those who manage it.
  const kept = new Map<string, { at: number, rows: Promise<any> }>();
  function privateRows(competitionId: string, section: 'dancers' | 'staff') {
    const key = `${competitionId}/${section}`;
    const had = kept.get(key);
    if (had && Date.now() - had.at < PRIVATE_TTL_MS) return had.rows;
    for (const [k, { at }] of kept) if (Date.now() - at >= PRIVATE_TTL_MS) kept.delete(k);
    const rows = db.child(`competitions:data/${key}`).get().then((snap: any) => snap.val() || {});
    kept.set(key, { at: Date.now(), rows });
    // A failed read isn't kept: the next search tries again.
    rows.catch(() => kept.delete(key));
    return rows;
  }

  async function privatePeople(type: 'dancers' | StaffType, competitionIds: string[], known: Searchable<Person>[]) {
    if (!competitionIds.length) return [];
    const names = new Set(known.map((p) => normalizeName(p.item.name)));
    const found: Searchable<Person>[] = [];
    await Promise.all(competitionIds.map(async (competitionId) => {
      const rows = await privateRows(competitionId, type === 'dancers' ? 'dancers' : 'staff');
      const docs = type === 'dancers'
        ? Object.entries(rows).flatMap(([dancerId, row]) => searchDocs(row, { dancerId, competitionId }))
        : values(rows).filter((m) => m.type === STAFF[type]).map((m) => ({ ...m, name: personName(m) }));
      docs.forEach((d: any) => {
        const key = normalizeName(d.name);
        // Someone with a profile is found by it.
        if (!key || names.has(key)) return;
        names.add(key);
        found.push(searchable({
          name: d.name, location: text(d.location), image: type === 'dancers' ? undefined : text(d.image), competitionId, count: 0,
        }, [d.name]));
      });
    }));
    return found;
  }

  async function searchPeople(type: 'dancers' | StaffType, q: string, perGroup: number, hidden: string[], partial: boolean) {
    const known = await index[type]();
    const matches = searchWords([...known, ...await privatePeople(type, hidden, known)], q, byName, partial);
    return {
      found: matches.length,
      grouped_hits: matches.slice(0, perGroup).map(({ item }) => ({
        group_key: [item.name],
        hits: [{
          document: {
            $name: item.name, $competitionId: item.competitionId, location: item.location, ...(type !== 'dancers' && { image: item.image }),
          },
        }],
      })),
    };
  }

  function searchCompetitions(shown: Array<{ all: Searchable<Competition> }>, q: string, perGroup: number, partial: boolean) {
    // A name matches every year of a competition equally well, so those coming
    // up come first (soonest first), then past ones (latest first). From
    // yesterday, in UTC: one on today anywhere, or on its second day, is still
    // coming up.
    const since = dayOf(Date.now() - 24 * 60 * 60 * 1000);
    const matches = searchWords(shown.map((c) => c.all), q, (a, b) => (
      Number(b.day >= since) - Number(a.day >= since) || (a.day >= since ? a.day - b.day : b.day - a.day)
    ), partial);
    return {
      found: matches.length,
      // Only the fields the app reads (web/src/lib/searchAll.ts).
      hits: matches.slice(0, perGroup).map(({
        item: {
          id, name, venue, location, locality, region, country, date, image, organisations,
        },
      }) => ({
        document: {
          id, name, venue, location, locality, region, country, date, image, organisations,
        },
      })),
    };
  }

  function searchPlaces(shown: Array<{ doc: Competition }>, q: string, perGroup: number, field: 'venue' | 'locality' | 'region', partial: boolean) {
    const groups = new Map<string, Competition[]>();
    shown.forEach(({ doc }) => {
      const name = text(doc[field]);
      if (name) groups.set(name, [...(groups.get(name) || []), doc]);
    });
    const matches = searchWords(
      [...groups].map(([name, docs]) => searchable({ name, docs }, [name])),
      q,
      (a, b) => b.docs.length - a.docs.length,
      partial,
    );
    return {
      found: matches.length,
      grouped_hits: matches.slice(0, perGroup).map(({ item }) => ({
        group_key: [item.name],
        hits: item.docs.slice(0, 50).map(({
          id, venue, locality, location, region, country,
        }) => ({
          document: {
            id, venue, locality, location, region, country,
          },
        })),
      })),
    };
  }

  return async function onSearchAll(params: SearchAllParams, ctx: any) {
    // Anyone can call this, so take nothing on trust.
    const q = searchTerm(params?.q);
    const out: any = emptyOut();
    if (!q) return out;

    const requested = Math.floor(Number(params?.perGroup ?? 5));
    const perGroup = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 50) : 5;
    const wanted = Array.isArray(params?.types) && params.types.length ? params.types : ALL_TYPES;
    const types = ALL_TYPES.filter((t) => wanted.includes(t));
    const uid = ctx?.auth?.uid as string | undefined;

    try {
      const [permissions] = await Promise.all([
        uid ? db.child(`users:permissions/${uid}`).get().then((snap: any) => snap.val()) : null,
        data.upToDate(),
      ]);
      // Only an instance's first search waits for these, so it asks for them all at once.
      const [published, listed, all] = await Promise.all([
        publishedIds(), listedIds(), competitions(), ...Object.values(index).map((read) => read()),
      ] as const) as [string[], string[], Awaited<ReturnType<typeof competitions>>];

      // What each person may find, as the rules read it: admins everything;
      // everyone else the competitions that are listed or published (with
      // their judges and pipers), dancers only once published, and whatever
      // they manage. As the rules read it, only `true` grants a competition.
      const isPublished = new Set<string>(published);
      const isShown = new Set<string>([...published, ...listed]);
      const isAdmin = permissions?.admin === true;
      const own = new Set<string>(isAdmin
        ? all.map(({ doc }) => doc.id)
        : Object.entries(permissions?.competitions || {}).filter(([, granted]) => granted === true).map(([id]) => id));
      const shown = all.filter(({ doc }) => isShown.has(doc.id) || own.has(doc.id));

      const lookFor = async (partial: boolean) => {
        let found = 0;
        await Promise.all(types.map(async (type) => {
          if (type === 'competitions') {
            out.competitions = searchCompetitions(shown, q, perGroup, partial);
            found += out.competitions.found;
          } else if (type === 'places') {
            out.places = Object.fromEntries(Object.entries(PLACES).map(([bucket, field]) => {
              const places = searchPlaces(shown, q, perGroup, field, partial);
              found += places.found;
              return [bucket, places];
            }));
          } else if (type !== 'organisations') {
            const hidden = [...own].filter((id) => !(type === 'dancers' ? isPublished : isShown).has(id));
            out[type] = await searchPeople(type, q, perGroup, hidden, partial);
            found += out[type].found;
          }
        }));
        return found;
      };
      // Words are left off only when nothing of any kind matches them all: a
      // dancer called Victoria Ross isn't looking for venues in Victoria.
      if (!await lookFor(false)) await lookFor(true);

      if (types.includes('organisations')) {
        // Organisations are matched on the device (there are tens): this
        // counts each one's listed competitions, which anyone may see.
        const counts = new Map<string, number>();
        all.forEach(({ doc }) => doc.listed && doc.organisations.forEach((id) => counts.set(id, (counts.get(id) || 0) + 1)));
        out.organisations = { facet_counts: [{ field_name: 'organisations', counts: [...counts].map(([value, count]) => ({ value, count })) }] };
      }
      return out;
    } catch (error: any) {
      throw searchFailed(error);
    }
  };
}
