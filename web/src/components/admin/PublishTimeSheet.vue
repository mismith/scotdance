<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Check } from '@lucide/vue'
import DemoOnly from '@/components/admin/DemoOnly.vue'
import Dialog from '@/components/Dialog.vue'
import Button from '@/components/ui/Button.vue'
import type { useMorph } from '@/lib/morph'
import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import { toast } from '@/lib/admin/feedback'
import { canEdit, friendlyError } from '@/lib/admin/write'
import { DEMO_ID } from '@/lib/demo/store'
import { nowMs } from '@/lib/now'
import { deviceClock, heldOn, publishTimeOf, publishTimeText } from '@/lib/publishTime'
import { PUBLISH_PRESETS, clockText, isPreset, publishClock, type PublishPreset } from '@shared/publishTime'

// When a competition publishes itself (ADR 0024): only at a time picked here,
// and by default never. Tapping one is the whole job, unless it's another
// time, which is typed.

const props = defineProps<{ morph: ReturnType<typeof useMorph> }>()
const m = useManagedCompetition()
const c = computed(() => m.competition.value)

type Choice = PublishPreset | 'never' | 'time'
/** What's saved; `never` once its time is gone. */
const saved = computed<Choice>(() => {
  if (!publishTimeOf(c.value)) return 'never'
  return isPreset(c.value?.publishTime) ? c.value.publishTime : 'time'
})
const choice = ref<Choice>('never')
const draft = ref('')
const problem = ref<string | null>(null)
const saving = ref(false)

const HOUR = 60 * 60 * 1000
const NAMES = { night: 'The night before', morning: 'That morning' } as const
const timeOf = (clock: string) => clockText(clock).replace(/^.* at /, '')
const dayOf = (clock: string) => clockText(clock).replace(/ at .*$/, '')

const now = ref(nowMs())
/** The night before and that morning, while they're still to come. */
const presets = computed(() =>
  (Object.keys(PUBLISH_PRESETS) as PublishPreset[]).flatMap((id) => {
    const clock = publishClock(id, heldOn(c.value?.date))
    return clock && clock > deviceClock(now.value) ? [{ id, clock, label: `${NAMES[id]}, at ${timeOf(clock)}`, hint: dayOf(clock) }] : []
  }),
)
const options = computed<Array<{ id: Choice; label: string; hint: string }>>(() => [
  { id: 'never', label: 'Only when you turn it on', hint: 'It stays unpublished until then' },
  ...presets.value,
  { id: 'time', label: 'At another time', hint: 'Pick the day and time' },
])

// As it's saved, each time it opens.
watch(
  () => props.morph.open,
  (open) => {
    if (!open) return
    now.value = nowMs()
    choice.value = saved.value
    problem.value = null
    // The next whole hour, when there's nothing to start from.
    draft.value = publishTimeOf(c.value) ?? presets.value[0]?.clock ?? deviceClock(Math.ceil((now.value + 1) / HOUR) * HOUR)
  },
)

async function save(publishTime: string | null) {
  saving.value = true
  const zone = publishTime && !mapped.value ? Intl.DateTimeFormat().resolvedOptions().timeZone : null
  try {
    // Not in Undo: putting back a time that's just gone by would publish it there and then.
    await m.writeInfo({ publishTime, publishZone: zone }, null)
    return true
  } catch (e) {
    choice.value = saved.value
    toast(friendlyError(e), { tone: 'error' })
    return false
  } finally {
    saving.value = false
  }
}

async function pick(id: Choice) {
  if (saving.value || !canEdit.value) return
  choice.value = id
  problem.value = null
  if (id === 'time') return
  // Long enough to see it ticked.
  const seen = new Promise((resolve) => setTimeout(resolve, 220))
  if (id === saved.value || (await save(id === 'never' ? null : id))) {
    await seen
    void props.morph.hide()
  }
}

async function done() {
  if (publishClock(draft.value, null) === null) problem.value = 'Pick a day and a time.'
  else if (draft.value <= deviceClock(nowMs())) problem.value = 'That’s already gone by. Pick a time still to come.'
  else if (await save(draft.value)) void props.morph.hide()
}

const inputId = useId()
const demo = computed(() => m.competitionId.value === DEMO_ID)
/** On the map, so its time zone is known; otherwise it's this device's. */
const mapped = computed(() => typeof c.value?.lat === 'number')
const noDancers = computed(() => m.loaded.value && !m.dancers.value.length)
const picked = computed(() => (choice.value === 'time' ? publishClock(draft.value, null) : null))
</script>

<template>
  <Dialog :open="morph.open" :morph="morph" variant="sheet" size="sm" @close="morph.hide()">
    <template #header><h2 class="text-title">When to publish</h2></template>
    <div class="space-y-4 p-4 pt-1 pb-[calc(1.5rem+var(--safe-bottom))]">
      <div role="radiogroup" aria-label="When to publish" class="rows-engraved -mx-4 [--inset:3.25rem] [--inset-end:1rem]">
        <div v-for="o in options" :key="o.id">
          <button
            type="button"
            role="radio"
            :aria-checked="choice === o.id"
            :disabled="!canEdit"
            class="press-row focus-inset flex min-h-16 w-full items-center gap-3.5 px-4 py-2.5 text-left disabled:opacity-(--disabled-opacity)"
            @click="pick(o.id)"
          >
            <span
              :class="[
                'flex size-[1.375rem] shrink-0 items-center justify-center rounded-full transition-[background-color,box-shadow] duration-(--dur-quick)',
                choice === o.id ? 'bg-primary-fill text-primary-foreground' : 'shadow-[inset_0_0_0_1.5px_var(--input)]',
              ]"
              aria-hidden="true"
            >
              <Check v-if="choice === o.id" class="size-3.5" stroke-width="3" />
            </span>
            <span class="min-w-0 flex-1">
              <span :class="['block text-base', choice === o.id ? 'font-semibold' : 'font-medium']">{{ o.label }}</span>
              <span class="text-muted-foreground block text-sm">{{ o.hint }}</span>
            </span>
          </button>
          <div v-if="o.id === 'time' && choice === 'time'" class="space-y-1.5 pr-4 pb-4 pl-[3.25rem]">
            <label :for="inputId" class="sr-only">Day and time</label>
            <input
              :id="inputId"
              v-model="draft"
              type="datetime-local"
              :min="deviceClock(now)"
              :aria-invalid="!!problem || undefined"
              :aria-describedby="`${inputId}-note`"
              class="field h-12 w-full min-w-0 rounded-xl px-3 text-base"
              @input="problem = null"
              @keydown.enter.prevent="done"
            />
            <p v-if="problem" :id="`${inputId}-note`" class="text-destructive text-sm font-medium" role="alert">{{ problem }}</p>
            <p v-else-if="picked" :id="`${inputId}-note`" class="text-muted-foreground text-sm">{{ publishTimeText(picked) }}</p>
          </div>
        </div>
      </div>
      <p v-if="demo" class="text-muted-foreground text-sm">
        <DemoOnly>On a real competition, it’s published by itself at the time you pick, everyone sees that time on its page, and admins get an email.</DemoOnly>
      </p>
      <p v-else class="text-muted-foreground text-sm">
        If you pick a time, everyone sees it on the competition’s page. {{ mapped ? 'It’s local time where it’s held.' : 'It’s in your local time.' }} Admins get an email once it’s published.
      </p>
      <p v-if="noDancers" class="text-muted-foreground text-sm">
        There are no dancers yet. If there still aren’t any by then, it won’t be published. Admins get a reminder the day before.
      </p>
      <Button v-if="choice === 'time'" variant="primary" size="lg" block :busy="saving" :disabled="!canEdit" @click="done">Done</Button>
    </div>
  </Dialog>
</template>
