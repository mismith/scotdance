import { defineStore } from 'pinia'
import { computed, ref, watch, type Ref } from 'vue'
import { get, ref as dbRef, set, update } from 'firebase/database'
import { database } from '@/firebase'
import { lookupEntityEntryOrThrow, peopleIn } from '@/lib/entityIndex'
import { onValueSaved } from '@/lib/offline'
import { useAuthStore } from './auth'

const NAMESPACE = import.meta.env.VITE_FIREBASE_DATA_NAMESPACE || 'production'

export type FavoriteValue = string | boolean
export type FavoriteType =
  | 'competitions'
  | 'dancers'
  | 'judges'
  | 'pipers'
  | 'venues'
  | 'organisations'

// Stored at /users:favorites/{uid}/{type}/{id} → value is either `true` or a
// denormed display name (kept so the favourites section on each list page can
// render before the slim index for that entity loads).
//
// What a favourite means (ADR 0008): a dancer, judge, piper, venue or
// organisation is a favourite (the star). A competition can't be one: its
// entry here means its alerts are on (the bell). A favourite dancer gets
// alerts too, unless they're turned off: /users:alertsOff/{uid}/dancers/{id}
// = true, which the alert senders (functions/src/notifications.ts) and the
// in-app banner (useLiveAlerts) skip.
//
// All types now key by AGGREGATE id (one entity = one favourite). The old app
// (v3, still on many phones) keyed dancer favourites by per-competition entry
// and still reads them, so those are never deleted: each one with a name is
// copied once to the person it belongs to (see copyOldDancerFavourites), and
// v4 skips the old keys, including those whose name no longer finds anyone.

type StoredFavorites = Partial<Record<FavoriteType, Record<string, FavoriteValue>>> & {
  /** Old per-competition dancer key → the person it was copied to, or `true` when no one goes by its name now. */
  oldDancers?: Record<string, string | true>
}

export const useFavoritesStore = defineStore('favorites', () => {
  const auth = useAuthStore()

  const competitions = ref<Record<string, FavoriteValue>>({})
  const allDancers = ref<Record<string, FavoriteValue>>({})
  const judges = ref<Record<string, FavoriteValue>>({})
  const pipers = ref<Record<string, FavoriteValue>>({})
  const venues = ref<Record<string, FavoriteValue>>({})
  const organisations = ref<Record<string, FavoriteValue>>({})
  const copiedOld = ref<Record<string, string | true>>({})
  /** Favourite dancers with their alerts turned off. */
  const dancerAlertsOff = ref<Record<string, true>>({})

  // Your favourite dancers. Old per-competition keys are left out: a `true`
  // one has no name to find its person by (v4 never stores `true` for a
  // dancer), and a named one is a favourite under the person's id once
  // copied, or dropped when no one goes by its name now.
  const dancers = computed<Record<string, FavoriteValue>>(() =>
    Object.fromEntries(
      Object.entries(allDancers.value).filter(([id, v]) => typeof v === 'string' && !copiedOld.value[id]),
    ),
  )

  const refs: Record<FavoriteType, Readonly<Ref<Record<string, FavoriteValue>>>> = {
    competitions,
    dancers,
    judges,
    pipers,
    venues,
    organisations,
  }

  let unsubscribe: (() => void) | null = null
  let unsubscribeAlertsOff: (() => void) | null = null

  function byType(type: FavoriteType): Record<string, FavoriteValue> {
    return refs[type].value
  }

  function isFavorite(type: FavoriteType, id: string): boolean {
    return Boolean(refs[type].value[id])
  }

  async function setFavorite(
    type: FavoriteType,
    id: string,
    on: boolean,
    name?: string,
  ): Promise<void> {
    if (!auth.uid) throw new Error('Not signed in')
    const path = `users:favorites/${auth.uid}/${type}/${id}`
    if (type !== 'dancers') return set(dbRef(database, `${NAMESPACE}/${path}`), on ? name || true : null)
    // A dancer's alerts start on, and an unfavourited dancer leaves nothing
    // behind: either way, no "alerts off" is kept for them.
    await update(dbRef(database, NAMESPACE), {
      [path]: on ? name || true : null,
      [`users:alertsOff/${auth.uid}/dancers/${id}`]: null,
    })
  }

  /** Alerts for a favourite dancer, or a competition's (its entry is its alerts). */
  function hasAlerts(type: 'dancers' | 'competitions', id: string): boolean {
    return isFavorite(type, id) && !(type === 'dancers' && dancerAlertsOff.value[id])
  }

  /** Turn a favourite dancer's alerts off (they stay a favourite) or back on. */
  async function setDancerAlerts(id: string, on: boolean): Promise<void> {
    if (!auth.uid) throw new Error('Not signed in')
    await set(dbRef(database, `${NAMESPACE}/users:alertsOff/${auth.uid}/dancers/${id}`), on ? null : true)
  }

  async function toggle(
    type: FavoriteType,
    id: string,
    name?: string,
  ): Promise<void> {
    await setFavorite(type, id, !refs[type].value[id], name)
  }

  function load(val: StoredFavorites) {
    competitions.value = val.competitions ?? {}
    allDancers.value = val.dancers ?? {}
    judges.value = val.judges ?? {}
    pipers.value = val.pipers ?? {}
    venues.value = val.venues ?? {}
    organisations.value = val.organisations ?? {}
    copiedOld.value = val.oldDancers ?? {}
  }

  watch(
    () => auth.uid,
    (uid) => {
      if (unsubscribe) {
        unsubscribe()
        unsubscribe = null
      }
      unsubscribeAlertsOff?.()
      unsubscribeAlertsOff = null
      // Nothing of the last account carries over, even for a moment.
      load({})
      dancerAlertsOff.value = {}
      if (!uid) return
      unsubscribeAlertsOff = onValueSaved(dbRef(database, `${NAMESPACE}/users:alertsOff/${uid}/dancers`), (snap) => {
        dancerAlertsOff.value = (snap.val() as Record<string, true> | null) ?? {}
      })
      const r = dbRef(database, `${NAMESPACE}/users:favorites/${uid}`)
      let copied = false
      unsubscribe = onValueSaved(r, (snap) => {
        const val = (snap.val() as StoredFavorites | null) ?? {}
        load(val)
        if (!copied) {
          copied = true
          void copyOldDancerFavourites(uid, val).catch(() => {})
        }
      })
    },
    { immediate: true },
  )

  return {
    competitions,
    dancers,
    judges,
    pipers,
    venues,
    organisations,
    dancerAlertsOff,
    byType,
    isFavorite,
    setFavorite,
    toggle,
    hasAlerts,
    setDancerAlerts,
  }
})

/**
 * Whose competition entry this is: whoever goes by its name, or if two people
 * do (ADR 0021), the one it's listed on.
 */
async function personOfEntry(entryId: string, name: string): Promise<string | null> {
  const people = peopleIn(await lookupEntityEntryOrThrow('dancers', name))
  if (people.length > 1) {
    for (const { id } of people) {
      const entries = (await get(dbRef(database, `${NAMESPACE}/dancers/${id}/appearances`))).val() ?? {}
      if (Object.keys(entries).some((k) => k.split(':')[1] === entryId)) return id
    }
  }
  return people[0]?.id ?? null
}

/**
 * Favourite the people behind old per-competition dancer favourites. The old
 * app keyed them by the competition entry, with the dancer's name as the
 * value; the name finds the person (/dancers:index). Each is copied once and
 * noted under `oldDancers`, so unfavouriting in v4 sticks, and nothing is
 * deleted: the old app still reads its keys. A key that's already a person
 * matches its own name and is left alone. A name no one goes by now (say a
 * surname typed with the province after it, since corrected) leads nowhere,
 * so it's noted as `true` and v4 drops it rather than listing a dancer it
 * can't open.
 */
export async function copyOldDancerFavourites(uid: string, stored: StoredFavorites): Promise<void> {
  const dancers = stored.dancers ?? {}
  const done = stored.oldDancers ?? {}
  const updates: Record<string, string | true> = {}
  for (const [key, value] of Object.entries(dancers)) {
    if (typeof value !== 'string' || done[key]) continue
    // Already a person (a v4 favourite, even of a profile that shares its name
    // with another): never an old key. Old keys are competition entries.
    // (If that can't be checked right now, leave it for next time.)
    const isPerson = await get(dbRef(database, `${NAMESPACE}/dancers/${key}/name`)).then((snap) => snap.exists(), () => true)
    if (isPerson) continue
    // (If the index can't be read right now, leave it for next time.)
    const personId = await personOfEntry(key, value).catch(() => undefined)
    if (personId === undefined || personId === key) continue
    if (personId && !dancers[personId]) updates[`dancers/${personId}`] = value
    updates[`oldDancers/${key}`] = personId || true
  }
  if (!Object.keys(updates).length) return
  await update(dbRef(database, `${NAMESPACE}/users:favorites/${uid}`), updates)
}
