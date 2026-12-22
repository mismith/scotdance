<script setup lang="ts">
import { computed, ref } from 'vue'
import { get, serverTimestamp, update } from 'firebase/database'
import Dialog from '@/components/Dialog.vue'
import DateTile from '@/components/DateTile.vue'
import Skeleton from '@/components/Skeleton.vue'
import Button from '@/components/ui/Button.vue'
import Checkbox from '@/components/ui/Checkbox.vue'
import { useDancerProfile } from '@/composables/useDancerProfile'
import { BASIC_LATEST, useDancerRecord } from '@/composables/useDancerRecord'
import { dataRef } from '@/firebase'
import { toast } from '@/lib/admin/feedback'
import { canEdit, friendlyError } from '@/lib/admin/write'
import { useMorph } from '@/lib/morph'
import { useAuthStore } from '@/stores/auth'

// "Not my Lauren": two dancers who share a name share a profile until someone
// says so (ADR 0021). Tick a competition that was the other one and it goes
// to System admin › Shared names; nothing changes until it's sorted out there.
// What was sent stays ticked, to change or take back.

const props = defineProps<{ dancerId: string; name: string }>()

const auth = useAuthStore()
const profile = useDancerProfile()
const record = useDancerRecord()
const sheet = useMorph()

const first = computed(() => props.name.split(' ')[0])
// As many as the profile lists: a hidden one shows only its latest few.
const rows = computed(() => (record.rich.value ? record.bySeason.value.flatMap(([, list]) => list) : record.latest(BASIC_LATEST)))
/** Where they were entered from there: what tells most namesakes apart. */
const from = (competitionId: string) => profile.appearances.value.find((a) => a.raw.competitionId === competitionId && a.raw.location)?.raw.location

const node = () => dataRef(`dancers:mixups/${props.dancerId}/${auth.uid}`)
const sent = ref<Set<string>>(new Set())
const ticked = ref<Set<string>>(new Set())
const loading = ref(false)
const busy = ref(false)
const changed = computed(() => ticked.value.size !== sent.value.size || [...ticked.value].some((id) => !sent.value.has(id)))

async function open(e: Event) {
  if (!auth.isSignedIn) return auth.openLogin()
  void sheet.show(e)
  loading.value = true
  try {
    sent.value = new Set(Object.keys((await get(node())).val() ?? {}))
  } catch {
    // Not known: they can still send one.
    sent.value = new Set()
  }
  ticked.value = new Set(sent.value)
  loading.value = false
}

function toggle(id: string) {
  const next = new Set(ticked.value)
  if (!next.delete(id)) next.add(id)
  ticked.value = next
}

async function send() {
  if (busy.value || !changed.value || !canEdit.value) return
  busy.value = true
  try {
    await update(node(), {
      ...Object.fromEntries([...ticked.value].filter((id) => !sent.value.has(id)).map((id) => [id, serverTimestamp()])),
      ...Object.fromEntries([...sent.value].filter((id) => !ticked.value.has(id)).map((id) => [id, null])),
    })
    void sheet.hide()
    toast(ticked.value.size ? 'Sent. The profile changes once it’s been checked.' : 'Taken back')
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!-- With one competition there's nobody else on it. -->
  <button v-if="profile.totalComps.value > 1" type="button" class="text-primary font-semibold underline-offset-2 hover:underline" @click="open">Not my {{ first }}</button>

  <Dialog :open="sheet.open" :morph="sheet" variant="sheet" size="md" @close="sheet.hide()">
    <template #header>
      <h2 class="text-title">Which weren’t your {{ first }}?</h2>
    </template>
    <form class="space-y-4 px-4 pt-4" @submit.prevent="send">
      <p class="text-muted-foreground text-base">Tick one that was a different {{ name }}. One is enough to tell them apart.</p>
      <div v-if="loading" class="space-y-2" aria-busy="true"><Skeleton v-for="i in 4" :key="i" class="h-16 w-full rounded-xl!" /></div>
      <ul v-else class="rows-engraved -mx-4 [--inset:4.5rem] [--inset-end:1rem]">
        <li v-for="r in rows" :key="r.competitionId">
          <button
            type="button"
            role="checkbox"
            :aria-checked="ticked.has(r.competitionId)"
            class="press-row focus-inset flex min-h-16 w-full items-center gap-3 py-2.5 pr-4 pl-4 text-left"
            @click="toggle(r.competitionId)"
          >
            <DateTile :date="r.competition.date" below="year" />
            <span class="min-w-0 flex-1">
              <span class="line-clamp-2 text-base leading-snug font-semibold">{{ r.competition.name }}</span>
              <!-- A tick on its own could mean "mine". -->
              <span v-if="ticked.has(r.competitionId)" class="text-primary block text-sm font-semibold">Not my {{ first }}</span>
              <span v-else-if="from(r.competitionId)" class="text-muted-foreground block truncate text-sm">From {{ from(r.competitionId) }}</span>
            </span>
            <Checkbox :checked="ticked.has(r.competitionId)" />
          </button>
        </li>
      </ul>
      <div class="frosted-paper sticky bottom-0 -mx-4 flex flex-col-reverse gap-2 border-t px-4 pt-3 pb-[calc(1rem+var(--safe-bottom))] sm:flex-row sm:justify-end">
        <Button size="lg" @click="sheet.hide()">Cancel</Button>
        <Button type="submit" variant="primary" size="lg" :busy="busy" :disabled="loading || !changed || !canEdit">Send</Button>
      </div>
    </form>
  </Dialog>
</template>
