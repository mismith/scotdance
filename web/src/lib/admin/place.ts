import { httpsCallable } from 'firebase/functions'
import { functions } from '@/firebase'
import { connected } from '@/lib/offline'
import type { VenuePlace } from '@/lib/maps'

// Where a venue typed into Manage › Details (not picked from the search) is:
// the server looks it up (functions/src/place.ts, as it does for the
// assistants' tools and the Add a competition form), so its pin is saved
// with what was typed. Null when there's nothing to find it by, nothing was
// found, or the server can't be asked: the typing saves all the same.

interface Placed {
  pin: Partial<VenuePlace> & { lat: number; lng: number }
}

export async function findPlace(
  competitionId: string,
  typed: { venue?: string | null; address?: string | null; location?: string | null },
  /** Which of them was just typed: an address says where, even at a venue the app knows by name */
  changed: 'venue' | 'address' | 'location',
): Promise<VenuePlace | null> {
  if (!connected.value) return null
  try {
    const call = httpsCallable<object, Placed | null>(functions, 'findPlace', { timeout: 8_000 })
    const pin = (await call({ competitionId, ...typed, changed })).data?.pin
    if (!pin) return null
    // The whole place, as a picked venue saves it: nothing of the last one's stays
    return { lat: pin.lat, lng: pin.lng, country: pin.country ?? null, region: pin.region ?? null, locality: pin.locality ?? null }
  } catch {
    return null
  }
}
