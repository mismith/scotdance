import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { saveState } from '@/lib/admin/write'
import { demoOpen } from '@/lib/demo/store'
import { connected } from '@/lib/offline'

export type SaveState = 'offline' | 'stalled' | 'saving' | 'error' | 'saved'
const LABEL: Record<SaveState, string> = { offline: 'Offline', stalled: 'Not saved yet', saving: 'Saving…', error: 'Not saved', saved: 'Saved' }

/**
 * "Are my changes safe?", in words: Saved for a moment after each save
 * (changes save themselves, so seeing it is how you know), Saving… when a
 * save is slow, Not saved yet when it's had no answer for a while, Offline or
 * Not saved when it can't. `shown` is when there's
 * something to say; otherwise it keeps out of the way.
 */
export function useSaveStatus() {
  // A save that's over in a blink doesn't flash Saving… (only one that's slow).
  const slow = ref(false)
  let slowTimer: ReturnType<typeof setTimeout> | undefined
  watch(
    () => saveState.pending > 0,
    (busy) => {
      clearTimeout(slowTimer)
      if (busy) slowTimer = setTimeout(() => (slow.value = true), 400)
      else slow.value = false
    },
    { immediate: true },
  )
  const justSaved = ref(false)
  let savedTimer: ReturnType<typeof setTimeout> | undefined
  watch(
    () => saveState.lastSavedAt,
    (at) => {
      if (!at) return
      justSaved.value = true
      clearTimeout(savedTimer)
      savedTimer = setTimeout(() => (justSaved.value = false), 2400)
    },
  )
  onBeforeUnmount(() => {
    clearTimeout(slowTimer)
    clearTimeout(savedTimer)
  })
  const state = computed<SaveState>(() => {
    if (!connected.value && !demoOpen.value) return 'offline'
    if (saveState.stalled > 0) return 'stalled'
    if (saveState.pending > 0 && slow.value) return 'saving'
    if (saveState.error) return 'error'
    return 'saved'
  })
  return {
    state,
    label: computed(() => LABEL[state.value]),
    /** Something isn't saved: said in red. */
    unsaved: computed(() => state.value === 'offline' || state.value === 'stalled' || state.value === 'error'),
    shown: computed(() => state.value !== 'saved' || justSaved.value),
    error: computed(() => saveState.error),
  }
}
