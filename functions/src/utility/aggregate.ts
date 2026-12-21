// Generic entity-aggregator factory.
//
// All four first-class entities (judges, pipers, dancers, venues) share the
// same mechanics: a per-comp source record is the truth, a trigger maintains
// a top-level aggregate node + an index for dedupe by name, and a back-pointer
// on the source record points at the aggregate. Differences are captured by
// the config — source path layout, identity key shape, denormed appearance
// fields, optional locality-style recompute.
//
// See docs/adr/0003-first-class-entities.md for the design and
// docs/aggregators.md for the runtime flow.

import { normalizeName } from './normalize';
import type { Split } from './namesakes';

export interface AppearanceCtx {
  competitionId: string
  /** Push key of the per-comp record. null for single-per-comp entities (venues). */
  recordId: string | null
  /** Which of the row's records, when one row holds several (a team's members). */
  subId?: string | null
}

export interface AggregatorConfig<R, A extends Record<string, any>> {
  /** Aggregate RTDB namespace, e.g. 'judges' / 'venues'. */
  namespace: string
  /**
   * Trigger param name for the per-comp record id (e.g. 'staffId', 'dancerId').
   * null for venues, where the trigger fires on the comp meta itself.
   */
  recordIdParam: string | null
  /** Back-pointer field name written onto the source record. */
  backPointerField: string
  /** True when this record contributes to this aggregator. */
  predicate: (record: R | undefined | null) => boolean
  /** Display name for the aggregate's `name` field. Empty string ⇒ skip. */
  nameOf: (record: R) => string
  /**
   * Recompute the display `name` from an appearance (used by the default
   * recompute path). If omitted, the aggregate's existing `name` is preserved.
   * Venues set `recomputeFromAppearances` instead and don't need this.
   */
  nameFromAppearance?: (appearance: A) => string
  /**
   * Index key. Default: normalize(nameOf(record)). Override for composite
   * identity (e.g. venues use `name|locality`).
   */
  identityKey?: (record: R) => string
  /**
   * Same as `identityKey` but reading from an appearance — used by the lazy
   * `_identity` migration for aggregates created before the field existed.
   * If omitted, falls back to normalize over `nameFromAppearance`.
   */
  identityKeyFromAppearance?: (appearance: A) => string
  /** Extra fields written into the aggregate on first creation. */
  seedAggregate?: (record: R) => Record<string, unknown>
  /**
   * Extra fields projected into the slim `/{namespace}:index/{key}` entry.
   * The list view reads `:index` so it can render without pulling each
   * aggregate's full `appearances` map. Defaults to none — index entries
   * always include `id`, `name`, `appearanceCount`.
   */
  slimFields?: (agg: any) => Record<string, unknown>
  /** Per-appearance denorm. */
  toAppearance: (record: R, ctx: AppearanceCtx) => A
  /**
   * Recompute aggregate-level display fields from current appearances.
   * Venues override to pick latest-non-null locality/region/country sorted
   * by date. Default refreshes `name` via `nameFromAppearance`.
   */
  recomputeFromAppearances?: (apps: A[]) => Record<string, unknown>
  /**
   * Iterate the records to consider for backfill of a single competition.
   * Default scans `/competitions:data/{compId}/{sectionName}` — supply
   * `sectionName` instead of overriding `iterate` unless the layout differs.
   */
  iterate?: (
    db: any,
    competitionId: string,
    comp: any,
  ) => Promise<Array<[string | null, R]>>
  /** When `iterate` is not supplied, scan `competitions:data/{compId}/{sectionName}`. */
  sectionName?: string
  /**
   * The records one source row holds, by sub-id: `[[null, row]]` by default.
   * A team's row holds its members (ADR 0012), each its own record with its
   * own back-pointer at `{row}/{subPath}/{subId}`.
   */
  subRecords?: (row: any) => Array<[string | null, R]>
  /** Where a row's sub-records live in it, e.g. 'members'. */
  subPath?: string
  /**
   * Which competitions' records may show: the aggregates are world-readable.
   * Dancers wait for a competition to be published (its entries are private
   * until then: rules on competitions:data, and Manage says so); judges and
   * pipers show once it's listed. (Venues, whose record is the competition,
   * check that in their predicate.) Default: every competition. A change of
   * listing or publishing runs `syncCompetition`.
   */
  shownIn?: (comp: { published?: unknown, listed?: unknown }) => boolean
  /**
   * For names two people may share (ADR 0021): whose an entry is, once a
   * system admin has split its name at `/{namespace}:split/{key}`. Null when
   * nothing tells them apart. Without it, one name is always one aggregate.
   */
  whoseEntry?: (db: any, key: string, split: Split, entry: string) => Promise<string | null>
}

export interface AggregatorHandlers {
  onCreate(snap: any, ctx: any): Promise<void>
  onUpdate(change: any, ctx: any): Promise<void>
  onDelete(snap: any, ctx: any): Promise<void>
  /** Re-link every record of one competition (after it's listed, published or hidden again). */
  syncCompetition(competitionId: string): Promise<{ linked: number, unlinked: number }>
  /** Move a split name's entries to the people its split says, and index them all. */
  applySplit(key: string): Promise<{ moved: number }>
  backfill(): Promise<{
    linked: number
    skipped: number
    pruned: number
    competitions: number
  }>
  backfillBackPointers(opts?: { batchSize?: number }): Promise<{
    written: number
    cleared: number
    alreadySet: number
    unmatched: number
    competitions: number
    batches: number
  }>
}

/** An index entry's aggregate id: legacy entries are a bare string, new ones `{ id }`. */
export function indexedId(entry: unknown): string | null {
  if (typeof entry === 'string') return entry || null;
  const id = (entry as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id ? id : null;
}

function appearanceKey(ctx: AppearanceCtx): string {
  if (ctx.recordId === null) return ctx.competitionId;
  return ctx.subId
    ? `${ctx.competitionId}:${ctx.recordId}:${ctx.subId}`
    : `${ctx.competitionId}:${ctx.recordId}`;
}

/** The other way: where an appearance's record is. */
export function appearanceCtx(key: string): AppearanceCtx {
  const [competitionId, recordId = null, subId = null] = key.split(':');
  return { competitionId, recordId, subId };
}

/**
 * How many competitions the appearances span, which every page shows as
 * "N competitions": a dancer with two entries at one counts it once.
 */
function competitionCount(list: Array<{ competitionId?: unknown }>): number {
  return new Set(list.map((a) => a.competitionId)).size;
}

/** Usable as an index key: not empty, and (venues) neither half of `name|locality` missing. */
export function validKey(key: string): boolean {
  // RTDB refuses paths over 768 bytes, and one such key would fail a whole
  // backfill batch on every run: a name that long is junk, so skip it.
  return !!key && !key.startsWith('|') && !key.endsWith('|') && Buffer.byteLength(key) <= 300;
}

/** How many records the publish sync handles at once. */
const SYNC_CONCURRENCY = 10;

export function createAggregator<R, A extends Record<string, any>>(
  db: any,
  config: AggregatorConfig<R, A>,
): AggregatorHandlers {
  const {
    namespace,
    recordIdParam,
    backPointerField,
    predicate,
    nameOf,
    nameFromAppearance,
    toAppearance,
    seedAggregate,
    recomputeFromAppearances,
    sectionName,
    shownIn,
    subPath,
    whoseEntry,
  } = config;
  const subRecords = config.subRecords ?? ((row: any): Array<[string | null, R]> => [[null, row as R]]);
  const subMap = (row: unknown) => new Map<string | null, R>(row ? subRecords(row) : []);
  const slimFields = config.slimFields ?? (() => ({}));

  const buildIndexEntry = (id: string, agg: any) => ({
    id,
    name: agg.name ?? '',
    appearanceCount: agg.appearanceCount ?? 0,
    ...slimFields(agg),
  });

  const identityKey = config.identityKey ?? ((r: R) => normalizeName(nameOf(r)));
  const identityKeyFromAppearance = config.identityKeyFromAppearance
    ?? ((a: A) => (nameFromAppearance ? normalizeName(nameFromAppearance(a)) : ''));

  const keyOf = (r: R): string => {
    const key = identityKey(r);
    return validKey(key) ? key : '';
  };
  // A record only contributes if it passes the predicate AND has a usable
  // name. Folding the name check in here ensures that clearing a name (e.g.
  // both firstName and lastName set to '') is treated as "no longer matches"
  // and the old appearance gets unlinked.
  const matches = (r: R | null | undefined): r is R => (
    !!r && typeof r === 'object' && predicate(r) && !!nameOf(r) && !!keyOf(r)
  );
  // Only an id-shaped pointer counts: the value becomes a path segment, so an
  // organiser typing "otherId/appearances" into their own record could
  // otherwise reach (and wipe) someone else's profile.
  const pointerOf = (r: unknown): string | null => {
    const v = (r as Record<string, unknown> | null)?.[backPointerField];
    return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
  };
  const sameAppearance = (a: R, b: R, ctx: AppearanceCtx) => (
    JSON.stringify(toAppearance(a, ctx)) === JSON.stringify(toAppearance(b, ctx))
  );

  const iterate = config.iterate
    ?? (async (innerDb: any, competitionId: string) => {
      if (!sectionName) return [];
      const records = (await innerDb
        .child(`competitions:data/${competitionId}/${sectionName}`)
        .get()).val() || {};
      return Object.entries(records) as Array<[string, R]>;
    });

  /** The source row's path (relative to the data namespace). */
  function rowPath({ competitionId, recordId }: AppearanceCtx): string {
    // Venues: the record is the comp meta itself.
    if (recordId === null) return `competitions/${competitionId}`;
    if (!sectionName) {
      throw new Error(`${namespace}: records need a sectionName`);
    }
    return `competitions:data/${competitionId}/${sectionName}/${recordId}`;
  }

  /** The source record's path: its row, or one of the row's sub-records. */
  function recordPath(ctx: AppearanceCtx): string {
    return ctx.subId ? `${rowPath(ctx)}/${subPath}/${ctx.subId}` : rowPath(ctx);
  }

  /** Every record in a competition's rows, with where each one is. */
  function recordsIn(competitionId: string, rows: Array<[string | null, unknown]>) {
    return rows.flatMap(([recordId, row]) => (row ? subRecords(row) : []).map(([subId, record]) => ({
      ctx: { competitionId, recordId, subId } as AppearanceCtx,
      record,
    })));
  }
  const recordsOf = async (competitionId: string, comp: any) => recordsIn(competitionId, await iterate(db, competitionId, comp));

  async function included(competitionId: string): Promise<boolean> {
    if (!shownIn) return true;
    // One read, so a switch that sets both `listed` and `published` is seen whole.
    const comp = (await db.child(`competitions/${competitionId}`).get()).val();
    return !!comp && shownIn(comp);
  }

  const indexRef = (key: string) => db.child(`${namespace}:index/${key}`);

  async function lookup(key: string): Promise<string | null> {
    if (!key) return null;
    return indexedId((await indexRef(key).get()).val());
  }

  // A name two people share (ADR 0021) has a split: the aggregates that go by
  // it and whose each entry is. Admin-only, so an organiser editing an entry
  // can't move it, and nothing here ever joins them up again.
  const splitRef = (key: string) => db.child(`${namespace}:split/${key}`);
  async function splitOf(key: string): Promise<Split | null> {
    return whoseEntry && key ? (await splitRef(key).get()).val() : null;
  }
  /** Whose a split name's entry is as decided so far; the main person's if it isn't. */
  const decided = (split: Split, ctx: AppearanceCtx): string => {
    const id = split.entries?.[appearanceKey(ctx)];
    return id && split.people[id] ? id : split.main;
  };

  /** The aggregate a record belongs to by its name (and split), if there is one. */
  async function holderOf(key: string, ctx: AppearanceCtx): Promise<string | null> {
    const split = await splitOf(key);
    return split ? decided(split, ctx) : lookup(key);
  }

  /** Decide whose a split name's entry is, for good (an admin can move it). */
  async function assign(key: string, split: Split, ctx: AppearanceCtx): Promise<string> {
    const entry = appearanceKey(ctx);
    if (split.people[split.entries?.[entry] ?? '']) return decided(split, ctx);
    const id = await whoseEntry!(db, key, split, entry);
    // Nothing to go on yet: theirs for now, and asked again when it's next synced.
    if (!id) return split.main;
    const { snapshot } = await transact(splitRef(key).child(`entries/${entry}`), (cur: unknown) => cur ?? id);
    return snapshot.val() ?? id;
  }

  // Every write to an aggregate or index entry is a transaction: an aggregate
  // is changed and recounted in one step whatever else links to it at the
  // same moment, and an aggregate never takes over a name another one holds
  // (two writes adding the same new person at once, e.g. an import with
  // someone in two age groups, make one aggregate, not two), nor removes a
  // name it doesn't hold.
  // (A transaction's first try sees null when nothing is cached; answering
  // null to that makes the server send the real value for a second try.)

  /**
   * Run a transaction, trying again when the SDK cancels it because this same
   * process wrote there meanwhile (it rejects with 'set'): e.g. the publish
   * sync linking two entries of one dancer at once.
   */
  async function transact(
    ref: any,
    update: (current: any) => unknown,
  ): Promise<{ committed: boolean, snapshot: any }> {
    for (let attempt = 1; ; attempt += 1) {
      try {
         
        const result = await ref.transaction(update, undefined, false);
        return result;
      } catch (error) {
        if ((error as Error)?.message !== 'set' || attempt >= 5) throw error;
      }
    }
  }

  /** Point `key` at `id` unless another aggregate holds it. Returns the holder. */
  async function claimIndex(key: string, id: string, agg: any): Promise<string> {
    const { committed, snapshot } = await transact(indexRef(key), (cur: unknown) => {
      const holder = indexedId(cur);
      // (`people`: the name was split since this began, and is indexed as that.)
      return holder && (holder !== id || (cur as { people?: unknown }).people) ? undefined : buildIndexEntry(id, agg);
    });
    return committed ? id : (indexedId(snapshot.val()) ?? id);
  }

  /** Remove `key` from the index if `id` holds it. Whether it did. */
  async function releaseIndex(key: string, id: string): Promise<boolean> {
    let held = false;
    await transact(indexRef(key), (cur: unknown) => {
      if (cur === null) return null;
      held = indexedId(cur) === id;
      return held ? null : undefined;
    });
    return held;
  }

  /**
   * A split name's index entry: the main person's, as for any name (so an
   * app that knows nothing of splits still opens someone), and everyone's
   * under `people`.
   */
  function splitEntry(split: Split, entries: Record<string, any>) {
    const people = Object.fromEntries(Object.entries(entries).filter(([id, e]) => e && split.people[id]));
    const top = people[split.main] ?? Object.values(people)[0];
    return top ? { ...top, people } : null;
  }
  async function indexPerson(key: string, split: Split, id: string, agg: any) {
    await transact(indexRef(key), (cur: any) => (
      splitEntry(split, { ...cur?.people, [id]: agg ? buildIndexEntry(id, agg) : null })
    ));
  }

  // When an aggregate empties, its id is kept under its name in
  // /{namespace}:retired (admin-only, like everything not opened up in the
  // rules), so the same person coming back — a competition unpublished and
  // published again, dancers deleted and imported again — gets the same id,
  // and everyone following them still is.
  const retiredRef = (key: string) => db.child(`${namespace}:retired/${key}`);

  /**
   * The aggregate for a record's name, claiming the name for a new one (with
   * the id it had before, if any). The aggregate itself is created by the
   * first link (`seedFor`).
   */
  async function findOrCreateAggregate(record: R, ctx: AppearanceCtx): Promise<string | null> {
    const key = keyOf(record);
    if (!key) return null;
    const split = await splitOf(key);
    if (split) return assign(key, split, ctx);
    const existing = await lookup(key);
    if (existing) return existing;
    const retired = (await retiredRef(key).get()).val();
    const id = typeof retired === 'string' && retired ? retired : db.child(namespace).push().key as string;
    const holder = await claimIndex(key, id, { name: nameOf(record), appearanceCount: 0 });
    if (holder === id && id === retired) await retiredRef(key).remove();
    return holder;
  }

  /** Fields a new aggregate starts with. */
  const seedFor = (record: R) => ({ ...(seedAggregate?.(record) ?? {}), name: nameOf(record) });

  /**
   * Change an aggregate's appearances and recount it, in one transaction (so
   * appearances linked at the same moment are counted, and an aggregate is
   * only deleted while it's really empty), then update its index entry.
   */
  async function changeAggregate(
    entityId: string,
    edit: (apps: Record<string, A>) => void,
    { key = null, seed = {} }: { key?: string | null, seed?: Record<string, unknown> } = {},
  ) {
    let identity: string | null = null;
    const { snapshot } = await transact(db.child(`${namespace}/${entityId}`), (cur: any) => {
      const agg = cur && typeof cur === 'object' ? cur : seed;
      const apps = { ...(agg.appearances || {}) };
      edit(apps);
      const list = Object.values(apps) as A[];
      // `_identity` is stored so we can remove the right /{ns}:index entry
      // when the last appearance unlinks. Aggregates made before it existed
      // derive it from their first appearance.
       
      identity = agg._identity || key || (list.length ? identityKeyFromAppearance(list[0]) : '') || null;
      if (!list.length) return null;
      const refreshed = recomputeFromAppearances
        ? recomputeFromAppearances(list)
        : { name: nameFromAppearance?.(list[0]) || agg.name || '' };
      return {
        ...agg, ...refreshed, appearances: apps, _identity: identity, appearanceCount: competitionCount(list),
      };
    });
    if (!identity) return;
    const agg = snapshot.val();
    const split = await splitOf(identity);
    if (split) await indexPerson(identity, split, entityId, agg);
    else if (agg) await claimIndex(identity, entityId, agg);
    else if (await releaseIndex(identity, entityId)) await retiredRef(identity).set(entityId);
  }

  async function linkAppearance(entityId: string, ctx: AppearanceCtx, record: R) {
    const appearance = toAppearance(record, ctx);
    await changeAggregate(entityId, (apps) => {
       
      apps[appearanceKey(ctx)] = appearance;
    }, { key: keyOf(record), seed: seedFor(record) });
  }

  async function unlinkAppearance(entityId: string, ctx: AppearanceCtx) {
    await changeAggregate(entityId, (apps) => {
       
      delete apps[appearanceKey(ctx)];
    });
  }

  async function setBackPointer(ctx: AppearanceCtx, entityId: string | null) {
    // A transaction, so a record deleted meanwhile (an add that was undone
    // straight away) isn't brought back as an empty shell.
    await transact(db.child(recordPath(ctx)), (cur: any) => {
      if (cur === null) return null;
      if (typeof cur !== 'object' || pointerOf(cur) === entityId) return undefined;
      const next = { ...cur };
      if (entityId) next[backPointerField] = entityId;
      else delete next[backPointerField];
      return next;
    });
  }

  function ctxFor(params: any): AppearanceCtx {
    return {
      competitionId: params.competitionId,
      recordId: recordIdParam ? params[recordIdParam] : null,
    };
  }

  async function maintainOnWrite(record: R | null, prev: R | null, ctx: AppearanceCtx) {
    const pointer = pointerOf(record);
    const prevPointer = pointerOf(prev);
    const isMatch = matches(record);
    const wasMatch = matches(prev);
    const newKey = isMatch ? keyOf(record) : '';
    const oldKey = wasMatch ? keyOf(prev) : '';

    // Nothing the aggregate shows changed (e.g. this write was the back-pointer).
    if (isMatch && wasMatch && newKey === oldKey && pointer && sameAppearance(prev, record, ctx)) {
      if (pointer === prevPointer) return;
      // A new back-pointer: two quick edits can finish out of order and leave
      // a stale one, so check it against the index.
      if (pointer === await holderOf(newKey, ctx)) return;
    }

    // Read again before linking: events can run late and out of order (a
    // team's members each fire one as the server writes their back-pointer),
    // and the record may have been renamed or removed since this one (a
    // dancer taken off a team, an Undo straight after an import). The event
    // for that later write sees it as it is; this one would link what it was.
    let current = record;
    if (isMatch) {
      const now = await recordNow(ctx);
      if (!matches(now) || keyOf(now) !== newKey) return;
      current = now;
    }

    const inc = (isMatch || wasMatch) && await included(ctx.competitionId);
    // Where this record's appearance may be linked now. The back-pointer can
    // be missing (records the backfill linked before back-pointers were
    // written), so the old name's aggregate counts too.
    const linked = new Set([prevPointer, pointer].filter((id): id is string => !!id));
    if (inc && wasMatch && !prevPointer) {
      const id = await holderOf(oldKey, ctx);
      if (id) linked.add(id);
    }
    const target = inc && isMatch ? await findOrCreateAggregate(current as R, ctx) : null;

    for (const id of linked) {

      if (id !== target) await unlinkAppearance(id, ctx);
    }
    if (target) await linkAppearance(target, ctx, current as R);
    if (current && pointerOf(current) !== target) await setBackPointer(ctx, target);
  }

  /** A record as it is now: its row read again, and the record picked from it. */
  async function recordNow(ctx: AppearanceCtx): Promise<R | null> {
    const row = (await db.child(rowPath(ctx)).get()).val();
    return subMap(row).get(ctx.subId ?? null) ?? null;
  }

  /**
   * A row was written: each of its records (one, or a team's members) is
   * maintained on its own. A row that stops being a record itself (a
   * dancer's entry made into a team) loses its own back-pointer.
   */
  async function maintainRow(row: unknown, prev: unknown, ctx: AppearanceCtx) {
    const after = subMap(row);
    const before = subMap(prev);
    for (const subId of new Set([...before.keys(), ...after.keys()])) {
      const record = after.get(subId) ?? null;
      const was = before.get(subId) ?? null;
      // Only the records this write changed: one member's back-pointer
      // leaves the others alone (else a team of 12 re-links 66 times).
      if (row && prev && JSON.stringify(record) === JSON.stringify(was)) continue;
      await maintainOnWrite(record, was, { ...ctx, subId });
    }
    // A row that isn't a record of its own any more (a team) but still points
    // at a profile (linked as a dancer before): unlink it from there too.
    const leftover = row && !after.has(null) ? pointerOf(row) : null;
    if (leftover) {
      await unlinkAppearance(leftover, { ...ctx, subId: null });
      await setBackPointer({ ...ctx, subId: null }, null);
    }
  }

  /** Link (or unlink) one record as it stands, for the publish sync. */
  async function syncRecord(ctx: AppearanceCtx): Promise<'linked' | 'unlinked' | null> {
    // Read again: the list was read before the sync began, and the record may
    // have been renamed or deleted since (its own trigger deals with that).
    // The whole row, since a team member's record takes in its team.
    const row = (await db.child(rowPath(ctx)).get()).val();
    const record = subMap(row).get(ctx.subId ?? null) ?? null;
    if (!record) return null;
    const pointer = pointerOf(record);
    // Checked per record: listing then unlisting quickly runs two syncs at once.
    const target = matches(record) && await included(ctx.competitionId)
      ? await findOrCreateAggregate(record, ctx)
      : null;
    if (pointer && pointer !== target) await unlinkAppearance(pointer, ctx);
    if (target) await linkAppearance(target, ctx, record);
    if (pointer !== target) await setBackPointer(ctx, target);
    if (target) return 'linked';
    return pointer ? 'unlinked' : null;
  }

  /** Multi-path writes, sent in batches. */
  function batchWriter(size: number) {
    let updates: Record<string, unknown> = {};
    let count = 0;
    let batches = 0;
    async function flush() {
      if (!count) return;
      const batch = updates;
      updates = {};
      count = 0;
      await db.update(batch);
      batches += 1;
    }
    return {
      async set(path: string, value: unknown) {
        updates[path] = value;
        count += 1;
        if (count >= size) await flush();
      },
      flush,
      batches: () => batches,
    };
  }

  return {
    async onCreate(snap, ctx) {
      await maintainRow(snap.val(), null, ctxFor(ctx.params));
    },
    async onUpdate(change, ctx) {
      await maintainRow(change.after.val(), change.before.val(), ctxFor(ctx.params));
    },
    async onDelete(snap, ctx) {
      const row = snap.val();
      for (const [subId, record] of row ? subRecords(row) : []) {
        const actx = { ...ctxFor(ctx.params), subId };
        const ids = new Set<string>();
        const pointer = pointerOf(record);
        if (pointer) ids.add(pointer);
        else if (matches(record) && await included(actx.competitionId)) {
          const id = await holderOf(keyOf(record), actx);
          if (id) ids.add(id);
        }

        for (const id of ids) {

          await unlinkAppearance(id, actx);
        }
      }
    },
    // The backfills walk every competition one at a time on purpose: running
    // them in parallel would flood RTDB with writes (and re-fire triggers).
     
    async syncCompetition(competitionId) {
      // A deleted competition's records (if any are left) all unlink.
      const comp = (await db.child(`competitions/${competitionId}`).get()).val();
      const records = await recordsOf(competitionId, comp);
      let linked = 0;
      let unlinked = 0;
      // A few at a time: quick enough for a big competition, gentle on RTDB.
      for (let i = 0; i < records.length; i += SYNC_CONCURRENCY) {
        const done = await Promise.all(records.slice(i, i + SYNC_CONCURRENCY).map(
          ({ ctx }) => syncRecord(ctx),
        ));
        linked += done.filter((d) => d === 'linked').length;
        unlinked += done.filter((d) => d === 'unlinked').length;
      }
      return { linked, unlinked };
    },
    async applySplit(key) {
      const split = await splitOf(key);
      if (!split) return { moved: 0 };
      const ids = Object.keys(split.people);
      const read = async (id: string) => (await db.child(`${namespace}/${id}`).get()).val();
      const moves: Array<{ from: string, ctx: AppearanceCtx }> = [];
      for (const from of ids) {
        for (const entry of Object.keys((await read(from))?.appearances ?? {})) {
          const ctx = appearanceCtx(entry);
          if (decided(split, ctx) !== from) moves.push({ from, ctx });
        }
      }
      for (let i = 0; i < moves.length; i += SYNC_CONCURRENCY) {
        await Promise.all(moves.slice(i, i + SYNC_CONCURRENCY).map(async ({ from, ctx }) => {
          await unlinkAppearance(from, ctx);
          await syncRecord(ctx);
        }));
      }
      for (const id of ids) await indexPerson(key, split, id, await read(id));
      return { moved: moves.length };
    },
    async backfill() {
      // Reads everything once, builds every aggregate in memory, and writes
      // them back in large multi-path batches: a round trip per record runs
      // far past a function's time limit at production size.
      //
      // Idempotent: aggregates keep their ids (from the index, or their own
      // `_identity` if the index entry went missing, or their records'
      // back-pointers if the rule for keys changed), each one's
      // `appearances` is replaced with the current source of truth, and
      // aggregates nothing links to any more are removed. Other fields on an
      // aggregate are left alone.
      //
      // Back-pointer writes are intentionally skipped here — that's
      // `backfillBackPointers`' job. Running them in one pass meant every
      // back-pointer write re-fired the source trigger and re-ran the full
      // recompute. The dedicated pass relies on the back-pointer-only
      // short-circuit in `maintainOnWrite` to keep amplification cheap.
      const competitions = (await db.child('competitions').get()).val() || {};
      const compIds = Object.keys(competitions);
      const existing: Record<string, any> = (await db.child(namespace).get()).val() || {};
      const index: Record<string, unknown> = (await db.child(`${namespace}:index`).get()).val() || {};
      const retired: Record<string, unknown> = (await db.child(`${namespace}:retired`).get()).val() || {};
      const splits: Record<string, Split> = whoseEntry ? (await db.child(`${namespace}:split`).get()).val() || {} : {};

      const idByKey = new Map<string, string>();
      for (const [key, entry] of Object.entries(index)) {
        const id = indexedId(entry);
        if (id && validKey(key) && !splits[key]) idByKey.set(key, id);
      }
      for (const [id, agg] of Object.entries(existing)) {
         
        const key = agg?._identity;
        if (typeof key === 'string' && validKey(key) && !idByKey.has(key) && !splits[key]) idByKey.set(key, id);
      }

      const linking: Array<{ ctx: AppearanceCtx, record: R, key: string, person?: string }> = [];
      let skipped = 0;
      for (const competitionId of compIds) {
        const comp = competitions[competitionId];
        const records = await recordsOf(competitionId, comp);
        const inc = !shownIn || shownIn(comp ?? {});
        for (const { ctx, record } of records) {
          if (!inc || !matches(record)) {
            skipped += 1;
            continue;
          }
          const key = keyOf(record);
          linking.push({ ctx, record, key, person: splits[key] && await assign(key, splits[key], ctx) });
        }
      }
      // Ids some record still reaches by its key. A key nobody had (the rule
      // for keys changed, e.g. venues told apart by a typed town) keeps the
      // id its back-pointer names, if no record reaches that one by its key:
      // so followers and links stay with it.
      const reached = new Set(linking.map(({ key, person }) => person ?? idByKey.get(key)).filter(Boolean));

      const built = new Map<string, { key: string, first: R, apps: Record<string, A> }>();
      for (const { ctx, record, key, person } of linking) {
        let id = person ?? idByKey.get(key);
        // An id the index gave two names (left by an old rename) stays with one.
        if (id && built.has(id) && built.get(id)!.key !== key) id = undefined;
        if (!id) {
          const pointer = pointerOf(record);
          const before = retired[key];
          if (pointer && existing[pointer] && !reached.has(pointer) && !built.has(pointer)) id = pointer;
          else if (typeof before === 'string' && before && !built.has(before) && !existing[before]) id = before;
          else id = db.child(namespace).push().key as string;
          idByKey.set(key, id);
        }
        const entry = built.get(id) ?? { key, first: record, apps: {} };
        entry.apps[appearanceKey(ctx)] = toAppearance(record, ctx);
        built.set(id, entry);
      }
      const linked = linking.length;

      const writer = batchWriter(1000);
      const builtKeys = new Set<string>();
      const splitPeople: Record<string, Record<string, any>> = {};
      for (const [id, { key, first, apps }] of built) {
        const list = Object.values(apps);
        const prior = existing[id];
        const fields: Record<string, unknown> = {
          ...(prior ? {} : seedAggregate?.(first) ?? {}),
          ...(recomputeFromAppearances
            ? recomputeFromAppearances(list)
            : { name: nameFromAppearance?.(list[0]) || prior?.name || nameOf(first) }),
          _identity: key,
          appearanceCount: competitionCount(list),
        };
        await writer.set(`${namespace}/${id}/appearances`, apps);
        for (const [field, value] of Object.entries(fields)) {
          await writer.set(`${namespace}/${id}/${field}`, value ?? null);
        }
        const indexed = buildIndexEntry(id, { ...prior, ...fields });
        if (splits[key]) (splitPeople[key] ??= {})[id] = indexed;
        else await writer.set(`${namespace}:index/${key}`, indexed);
        if (key in retired) await writer.set(`${namespace}:retired/${key}`, null);
        builtKeys.add(key);
      }
      for (const [key, people] of Object.entries(splitPeople)) {
        await writer.set(`${namespace}:index/${key}`, splitEntry(splits[key], people));
      }
      // Names nobody has any more, and aggregates nothing links to.
      for (const key of Object.keys(index)) {
        if (!builtKeys.has(key)) await writer.set(`${namespace}:index/${key}`, null);
      }
      let pruned = 0;
      for (const [id, agg] of Object.entries(existing)) {
        if (built.has(id)) continue;
        await writer.set(`${namespace}/${id}`, null);
        // Keep the id for the name, if nobody else has the name now.
         
        const key = agg?._identity;
        if (typeof key === 'string' && validKey(key) && !builtKeys.has(key) && !splits[key]) {
          await writer.set(`${namespace}:retired/${key}`, id);
        }
        pruned += 1;
      }
      await writer.flush();
      return {
        linked, skipped, pruned, competitions: compIds.length,
      };
    },
    async backfillBackPointers(opts?: { batchSize?: number }) {
      // Writes the back-pointer field (e.g. `judgeId`) onto every source record
      // that matches an existing aggregate but has it missing/stale, and
      // removes it from records that shouldn't link anywhere (a judge who
      // became a sponsor, a dancer in an unpublished competition). Prereq:
      // `backfill()` has run so /{namespace} + /{namespace}:index are populated.
      //
      // Each write fires the source trigger. The short-circuit in
      // `maintainOnWrite` makes those fires cheap (no appearance overwrite,
      // no aggregate recompute, one index read to confirm the new pointer).
      //
      // Writes are batched via multi-path `update()` calls (default 500 paths
      // per batch). Re-runs are cheap: `alreadySet` short-circuits anything
      // that already has the right pointer, so running this is effectively its
      // own preview.
      const batchSize = Math.max(1, Math.floor(Number(opts?.batchSize) || 500));

      // Read-only resolution: aggregate id is found via /{namespace}:index
      // keyed by identityKey(record). No aggregates are created here — if the
      // index has no entry, the record is `unmatched` (a signal the regular
      // backfill needs to run first).
      const rawIndex = ((await db.child(`${namespace}:index`).get()).val() as Record<string, unknown> | null) ?? {};
      const aggIdByKey = new Map<string, string>();
      for (const [key, val] of Object.entries(rawIndex)) {
        const id = indexedId(val);
        if (id) aggIdByKey.set(key, id);
      }
      const splits: Record<string, Split> = whoseEntry ? (await db.child(`${namespace}:split`).get()).val() || {} : {};

      const competitions = (await db.child('competitions').get()).val() || {};
      const compIds = Object.keys(competitions);

      let written = 0;
      let cleared = 0;
      let alreadySet = 0;
      let unmatched = 0;
      const writer = batchWriter(batchSize);

      for (const competitionId of compIds) {
        const comp = competitions[competitionId];
        // A row that isn't a record of its own any more (a team) keeps no
        // back-pointer of its own.
        const rows = await iterate(db, competitionId, comp);
        for (const [recordId, row] of rows) {
          if (row && pointerOf(row) && !subMap(row).has(null)) {
            await writer.set(`${rowPath({ competitionId, recordId })}/${backPointerField}`, null);
            cleared += 1;
          }
        }
        const records = recordsIn(competitionId, rows);
        const inc = !shownIn || shownIn(comp ?? {});
        for (const { ctx, record } of records) {
          const pointer = pointerOf(record);
          const path = `${recordPath(ctx)}/${backPointerField}`;
          if (!inc || !matches(record)) {
            if (pointer) {
              await writer.set(path, null);
              cleared += 1;
            }
            continue;
          }
          const key = keyOf(record);
          const targetId = splits[key] ? decided(splits[key], ctx) : aggIdByKey.get(key);
          if (!targetId) {
            unmatched += 1;
            continue;
          }
          if (pointer === targetId) {
            alreadySet += 1;
            continue;
          }
          await writer.set(path, targetId);
          written += 1;
        }
      }
      await writer.flush();

      return {
        written,
        cleared,
        alreadySet,
        unmatched,
        competitions: compIds.length,
        batches: writer.batches(),
      };
    },
  };
   
}
