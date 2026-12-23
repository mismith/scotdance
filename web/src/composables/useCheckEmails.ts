import { computed, ref, watch } from 'vue'
import { onValue, ref as dbRef, update } from 'firebase/database'
import { database, NAMESPACE } from '@/firebase'
import { toast } from '@/lib/admin/feedback'
import { friendlyError } from '@/lib/admin/write'
import { useAuthStore } from '@/stores/auth'

/**
 * Whether this account gets the competition check emails
 * (functions/src/healthChecks.ts, ADR 0023): on unless switched off, for
 * every competition they run. Saved at /users/{uid}/emails/checks.
 */
export function useCheckEmails() {
  const auth = useAuthStore()
  const saved = ref<boolean | null>(null)
  watch(
    () => auth.uid,
    (uid, _, onCleanup) => {
      saved.value = null
      if (uid) onCleanup(onValue(dbRef(database, `${NAMESPACE}/users/${uid}/emails/checks`), (snap) => (saved.value = snap.val() !== false)))
    },
    { immediate: true },
  )
  async function set(on: boolean) {
    if (!auth.uid) return
    try {
      await update(dbRef(database, `${NAMESPACE}/users/${auth.uid}/emails`), { checks: on })
    } catch (e) {
      toast(friendlyError(e), { tone: 'error' })
    }
  }
  return { on: computed(() => saved.value ?? auth.isSignedIn), set }
}
