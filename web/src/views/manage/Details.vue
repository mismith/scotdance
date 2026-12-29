<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { get } from 'firebase/database'
import { dataRef } from '@/firebase'
import { DEMO_ID } from '@/lib/demo/store'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ChevronRight, ExternalLink, FileUp, Landmark, Lock, Plus, Trash2 } from '@lucide/vue'
import AdminMark from '@/components/AdminMark.vue'
import Button from '@/components/ui/Button.vue'
import Checkbox from '@/components/ui/Checkbox.vue'
import DemoOnly from '@/components/admin/DemoOnly.vue'
import MovingList from '@/components/admin/MovingList.vue'
import SectionHeader from '@/components/admin/SectionHeader.vue'
import TextField from '@/components/admin/TextField.vue'
import ImageField from '@/components/admin/ImageField.vue'
import SwitchField from '@/components/admin/SwitchField.vue'
import VenueField from '@/components/admin/VenueField.vue'
import DetailsPreview from '@/components/admin/DetailsPreview.vue'
import LinkedCompetitions from '@/components/admin/LinkedCompetitions.vue'
import SharedSheet from '@/components/admin/SharedSheet.vue'
import SharedValue from '@/components/admin/SharedValue.vue'
import { usePublishCheck } from '@/composables/admin/usePublishCheck'
import { provideSharedSheet } from '@/composables/admin/useSharedParts'
import { changeLink, previewLink } from '@/lib/admin/links'
import { replacesSentence } from '@/lib/admin/linkWords'
import MapPreview from '@/components/MapPreview.vue'
import OrganisationMark from '@/components/OrganisationMark.vue'
import OrganisationPicker from '@/components/OrganisationPicker.vue'
import OrganisationSuggestions from '@/components/OrganisationSuggestions.vue'
import { organisationSuggestions, type OrganisationDraft } from '@/lib/organisationSuggestions'
import { useOrganisations } from '@/composables/useOrganisations'
import { createOrganisation } from '@/lib/admin/organisations'
import { useMorph } from '@/lib/morph'
import { useMeStore } from '@/stores/me'
import type { OrganisationListItem } from '@/types/organisation'
import { useManagedCompetition } from '@/composables/admin/useManagedCompetition'
import { compareKeys, forgetCompetition } from '@/lib/competitionData'
import { forgetCompetitionMeta } from '@/lib/competitionMeta'
import { forgetCompetitionsList } from '@/composables/useCompetitions'
import { confirm, toast } from '@/lib/admin/feedback'
import { canEdit, friendlyError, write } from '@/lib/admin/write'
import { LINK_PROBLEM, looksLikeLink } from '@/lib/admin/collection'
import { htmlToText } from '@/lib/admin/richText'
import { uploadLinkFile } from '@/lib/admin/upload'
import { grow, shrink } from '@/lib/admin/motion'
import { formatDateTime, formatExternalURL, formatHumanURL, parseDate } from '@/lib/format'
import { registrationNote, registrationToSave } from '@/lib/registration'
import { planAddLink, planAddOrganisation, planRemoveLink, planRemoveOrganisation, planSetDetail, planListed, planPublished, planSetLinkName, planSetLinkUrl, planSetPlaceDetail, planSetVenue } from '@shared/plans/details'
import { placesAvailable, type VenueFields } from '@/lib/maps'
import { findPlace } from '@/lib/admin/place'

const m = useManagedCompetition()
const okToPublish = usePublishCheck()
const router = useRouter()
const route = useRoute()
const c = computed(() => m.competition.value ?? {})

const pad = (n: number) => String(n).padStart(2, '0')
function dateInput(value: unknown) {
  if (value == null || value === '') return ''
  const d = parseDate(value as string)
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function dateTimeInput(value: unknown) {
  if (value == null || value === '') return ''
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value
  const d = parseDate(value as string)
  return Number.isNaN(d.getTime()) ? '' : `${dateInput(value)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const FIELD_NAMES: Record<string, string> = {
  name: 'Name',
  date: 'Date',
  sobhd: 'Registration number',
  description: 'Description',
  image: 'Image',
  venue: 'Venue',
  space: 'Space',
  address: 'Address',
  location: 'Town or city',
  registrationURL: 'Registration link',
  registrationStart: 'Registration opens',
  registrationEnd: 'Registration closes',
}
// The demo is only in this browser: no venue search (Google charges for it),
// and nothing that needs the server.
const demo = computed(() => m.competitionId.value === DEMO_ID)
const save = (key: string) => (v: string | null) => m.writePlan(planSetDetail(key, v, FIELD_NAMES[key] ?? key))

// The venue, address, or town typed over: the map pin follows, looked up from
// the three together and saved with what was typed. When it can't be found
// the pin stays where it was, and they're told. The look-up takes a moment:
// a venue picked meanwhile wins, and of two boxes typed in a row the later
// one places the pin, from both.
type PlaceKey = 'venue' | 'address' | 'location'
const typing: Partial<Record<PlaceKey, string | null>> = {}
let placeTurn = 0
let pickedTurn = 0
const savePlace = (key: PlaceKey) => async (v: string | null) => {
  const mine = ++placeTurn
  typing[key] = v
  const { venue, address, location, lat, lng } = c.value
  const place = demo.value ? null : await findPlace(m.competitionId.value, { venue, address, location, ...typing }, key)
  if (typing[key] === v) delete typing[key]
  if (pickedTurn > mine) return
  const latest = mine === placeTurn
  await m.writePlan(planSetPlaceDetail(key, v, FIELD_NAMES[key] ?? key, latest ? place : null))
  if (latest && !place && !demo.value && Number.isFinite(lat) && Number.isFinite(lng)) {
    toast('Couldn’t find that on the map, so the pin hasn’t moved.', { tone: 'error' })
  }
}

// The registration number is saved as shown under it while it's typed: in its
// association's format, or as typed when it isn't one ScotDance.app knows.
const year = () => (c.value.date ? parseDate(c.value.date).getFullYear() || null : null)
const noteRegistration = (draft: string) => registrationNote(draft, year())
const saveRegistration = (v: string) => save('sobhd')(registrationToSave(v, year()))

// --- Linked competitions (ADR 0007): what this one shares from the main one
// is changed there, so here it keeps its place, locked; tapping says why.
const { mainId, mainRecord, mainName, shared, anyShared, mainTo } = provideSharedSheet(m.competitionId)
const when = (v?: string | number | null) => (v ? formatDateTime(v) : null)

// Keeping its own venue: offer the main one's, when it's somewhere else.
const offerVenue = computed(() => {
  const p = mainRecord.value
  if (!p?.venue?.trim() || mainId.value === m.competitionId.value || shared('venue')) return null
  return p.venue.trim().toLowerCase() === (c.value.venue ?? '').trim().toLowerCase() ? null : p
})
const takingVenue = ref(false)
async function useItsVenue() {
  if (takingVenue.value) return
  takingVenue.value = true
  try {
    const id = m.competitionId.value
    const preview = await previewLink({ action: 'sync', competitionId: id, part: 'venue', on: true })
    const plan = preview.targets[0]?.parts[0]
    if (plan?.replaces) {
      const ok = await confirm({
        title: `Use ${mainName.value}’s venue?`,
        message: `${replacesSentence(c.value.name?.trim() || 'This one', plan, mainName.value)} It changes with it from then on.`,
        confirmLabel: 'Use its venue',
      })
      if (!ok) return
    }
    await changeLink({ action: 'sync', competitionId: id, part: 'venue', on: true })
    toast(`Shares its venue from ${mainName.value}`)
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  } finally {
    takingVenue.value = false
  }
}

async function pickVenue(fields: VenueFields) {
  pickedTurn = ++placeTurn
  const venue = planSetVenue({ ...fields })
  const message = venue.summary
  try {
    const change = await m.writePlan(venue)
    toast(message, { action: { label: 'Undo', run: () => m.undoChange(change) } })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}

// --- Registration, and links and files: one "Add" button each until used,
// so a new competition's page isn't a wall of empty fields.
const showRegistration = ref(false)
const registrationShown = computed(
  () => showRegistration.value || !!(c.value.registrationURL || c.value.registrationStart || c.value.registrationEnd),
)
const registrationEl = ref<HTMLElement | null>(null)
async function openRegistration() {
  showRegistration.value = true
  await nextTick()
  registrationEl.value?.querySelector('input')?.focus()
}

// --- Links and files
interface LinkRow {
  id: string
  name?: string
  url?: string
  _order?: number
}
const links = computed<LinkRow[]>(() => {
  const raw = (c.value as { links?: Record<string, Omit<LinkRow, 'id'>> }).links
  if (!raw || typeof raw !== 'object') return []
  return Object.entries(raw)
    .filter(([, v]) => v && typeof v === 'object')
    .map(([id, v]) => ({ ...v, id }))
    .sort((a, b) => (a._order ?? Infinity) - (b._order ?? Infinity) || compareKeys(a.id, b.id))
})
const newName = ref('')
const newUrl = ref('')
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const addingLink = ref(false)
const linkFormEl = ref<HTMLFormElement | null>(null)
async function openLinkForm() {
  addingLink.value = true
  await nextTick()
  linkFormEl.value?.querySelector('input')?.focus()
}

async function addLink(url?: string, name?: string) {
  const u = (url ?? newUrl.value).trim()
  if (!u) return
  const id = m.newKey()
  try {
    await m.writePlan(planAddLink(m.state.value, id, name ?? newName.value, u))
    newName.value = ''
    newUrl.value = ''
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}
// The add form: one link per tap, and only something that looks like a link.
const linkError = ref<string | null>(null)
const submittingLink = ref(false)
async function submitLink() {
  const u = newUrl.value.trim()
  if (!u || submittingLink.value) return
  linkError.value = looksLikeLink(u) ? null : LINK_PROBLEM
  if (linkError.value) return
  submittingLink.value = true
  try {
    await addLink()
  } finally {
    submittingLink.value = false
  }
}
async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file) return
  uploading.value = true
  try {
    const url = await uploadLinkFile(file, m.competitionId.value)
    await addLink(url, newName.value.trim() || file.name.replace(/\.[^.]+$/, ''))
  } catch (err) {
    toast(err instanceof Error && !/permission/i.test(err.message) ? err.message : friendlyError(err), { tone: 'error' })
  } finally {
    uploading.value = false
  }
}
async function removeLink(link: LinkRow) {
  const removal = planRemoveLink(link.id, link.name)
  const message = removal.summary
  try {
    const change = await m.writePlan(removal)
    toast(message, { action: { label: 'Undo', run: () => m.undoChange(change) } })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}

// --- Organisations it's run by or part of. Its admins add their own (or
// start one); a system admin can add any. Anyone here can take one off.
const me = useMeStore()
const orgs = useOrganisations()
const linked = computed(() =>
  Object.entries(c.value.organisations ?? {})
    .filter(([, on]) => on === true)
    .map(([id]) => orgs.byId.value.get(id) ?? { id, name: 'An organisation' }),
)
const pickingOrg = useMorph()
const orgPrefill = ref<OrganisationDraft | null>(null)
const orgSearch = computed(() => organisationSuggestions(c.value.name ?? '', orgs.organisations.value, linked.value.map((org) => org.id)).term)
const grantSubmitter = ref(false)
const submitter = ref<{ name: string } | null>(null)
watch(() => m.competitionId.value, () => {
  void pickingOrg.hide()
  orgPrefill.value = null
  grantSubmitter.value = false
})
watch([() => c.value.submissionId, () => me.isAdmin], async ([sid, isAdmin], _, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  submitter.value = null
  grantSubmitter.value = false
  if (!isAdmin || !sid) return
  try {
    const sub = (await get(dataRef(`competitions:submissions/${sid}`))).val()
    if (!stale && sub?.submittedBy && sub.submittedBy !== 'admin') {
      submitter.value = { name: sub.contact?.name || sub.contact?.email || 'the submitter' }
    }
  } catch { /* Creation still works when the original submission is unavailable. */ }
}, { immediate: true })
function suggestNewOrg(draft: OrganisationDraft, event: MouseEvent) {
  orgPrefill.value = draft
  grantSubmitter.value = false
  void pickingOrg.show(event)
}
async function addOrganisation(org: OrganisationListItem) {
  const addition = planAddOrganisation(org.id, org.name)
  const message = addition.summary
  try {
    const change = await m.writePlan(addition)
    toast(message, { action: { label: 'Undo', run: () => m.undoChange(change) } })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}
// Errors show in the picker, which stays open until this is done.
async function startOrganisation(draft: OrganisationDraft) {
  await createOrganisation({ ...draft, competitionId: m.competitionId.value, ...(me.isAdmin ? { join: false, grantSubmitter: grantSubmitter.value } : {}) })
  toast(`Started ${draft.name}${grantSubmitter.value ? ' and gave the submitter admin access' : ''}.`)
}
async function removeOrganisation(org: { id: string; name?: string }) {
  const removal = planRemoveOrganisation(org.id, org.name)
  const message = removal.summary
  try {
    const change = await m.writePlan(removal)
    toast(message, { action: { label: 'Undo', run: () => m.undoChange(change) } })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}

// --- Delete the competition
// The check emails link straight to it (#delete), for one that's off.
const deleteEl = ref<HTMLElement | null>(null)
watch(
  [deleteEl, () => route.hash],
  ([el, hash]) => {
    if (el && hash === '#delete') requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  },
  { flush: 'post' },
)
async function deleteCompetition() {
  const name = c.value.name || 'this competition'
  const ok = await confirm({
    title: `Delete ${name}?`,
    message: 'Its dancers, schedule, and results are deleted too, for everyone. This can’t be undone.',
    confirmLabel: 'Delete competition',
    destructive: true,
  })
  if (!ok) return
  const id = m.competitionId.value
  try {
    await write({ [`competitions/${id}`]: null, [`competitions:data/${id}`]: null })
    // Lists read earlier in this visit mustn't keep showing it.
    forgetCompetition(id)
    forgetCompetitionMeta(id)
    forgetCompetitionsList()
    toast(`Deleted ${name}`)
    await router.replace({ name: 'manage.competitions' })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}

</script>

<template>
  <!-- Top left like the other Manage tabs; wide screens show the preview beside it. -->
  <div class="xl:grid xl:h-full xl:grid-cols-[minmax(0,42rem)_minmax(0,1fr)]">
    <div class="max-w-2xl min-w-0 space-y-10 p-4 pb-[calc(3rem+var(--safe-bottom))] xl:max-w-none xl:overflow-y-auto">
      <SectionHeader title="Details" />

      <RouterLink
        v-if="anyShared && mainTo()"
        :to="mainTo()!"
        class="press bg-blue-paper text-primary text-callout flex min-h-12 items-center gap-2.5 rounded-2xl px-4 font-semibold"
      >
        <Lock class="size-5 shrink-0" aria-hidden="true" />
        <span class="min-w-0 flex-1">Shared from {{ mainName }}</span>
        <ChevronRight class="size-5 shrink-0" aria-hidden="true" />
      </RouterLink>

      <section class="space-y-4">
        <h2 class="text-heading">Basics</h2>
        <TextField :model-value="c.name" label="Name" required placeholder="e.g. Canadian Championship 2026" :save="save('name')" />
        <div class="grid gap-4 *:min-w-0 sm:grid-cols-2">
          <TextField :model-value="dateInput(c.date)" label="Date" type="date" required hint="The first day, if it runs over several." :save="save('date')" />
          <TextField
            :model-value="c.sobhd"
            label="Registration number"
            placeholder="e.g. C-AB-CO-26-1234"
            hint="If it’s registered with an association, like the RSOBHD. For several, separate them with commas."
            :note="noteRegistration"
            :save="saveRegistration"
          />
        </div>
        <template v-if="!shared('about')">
          <!-- Edited as plain text, even when the old app stored HTML. -->
          <TextField
            :model-value="htmlToText(c.description)"
            label="Description"
            multiline
            hint="Anything else people should know. Shown on the competition page."
            :save="save('description')"
          />
          <ImageField
            :model-value="c.image"
            label="Logo or photo"
            folder="info"
            :competition-id="m.competitionId.value"
            :save="save('image')"
          />
        </template>
        <template v-else>
          <SharedValue label="Description" part="about" :value="htmlToText(c.description)" multiline />
          <SharedValue label="Logo or photo" part="about">
            <img v-if="c.image" :src="c.image" alt="" class="size-16 rounded-xl object-cover" />
            <span v-else class="text-muted-foreground">Nothing yet</span>
          </SharedValue>
        </template>
      </section>

      <section class="space-y-4">
        <h2 class="text-heading">Where</h2>
        <template v-if="shared('venue')">
          <SharedValue label="Venue name" part="venue" :value="c.venue" />
          <SharedValue v-if="c.space" label="Space" part="venue" :value="c.space" />
          <SharedValue label="Address" part="venue" :value="c.address" />
          <SharedValue label="Town or city" part="venue" :value="c.location" />
          <MapPreview v-if="Number.isFinite(c.lat) && Number.isFinite(c.lng)" :lat="c.lat!" :lng="c.lng!" class="h-40 rounded-xl" />
        </template>
        <template v-else>
          <VenueField v-if="placesAvailable && !demo" :model-value="c.venue" :save="savePlace('venue')" @pick="pickVenue" />
          <TextField v-else :model-value="c.venue" label="Venue name" placeholder="e.g. Telus Convention Centre" :save="savePlace('venue')" />
          <TextField
            :model-value="c.space"
            label="Space"
            placeholder="e.g. Main Hall"
            hint="The hall, theatre, gym, or stage it’s in, if the venue has more than one. The venue name stays the building’s."
            :save="save('space')"
          />
          <TextField :model-value="c.address" label="Address" placeholder="e.g. 120 9th Ave SE" :save="savePlace('address')" />
          <TextField
            :model-value="c.location"
            label="Town or city"
            placeholder="e.g. Calgary, AB"
            hint="Used for “near you” and the map. Include the province or state."
            :save="savePlace('location')"
          />
          <MapPreview
            v-if="Number.isFinite(c.lat) && Number.isFinite(c.lng)"
            :lat="c.lat!"
            :lng="c.lng!"
            class="h-40 rounded-xl"
          />
          <p v-else-if="placesAvailable && !demo" class="text-muted-foreground text-sm">Choose the venue from the suggestions to put it on the map.</p>
          <Button v-if="offerVenue" variant="plain" class="-ml-4" :disabled="!canEdit" :busy="takingVenue" @click="useItsVenue">
            Use {{ mainName }}’s venue
          </Button>
        </template>
      </section>

      <section v-if="c.entriesRegistration" class="space-y-4">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-heading">Registration</h2>
          <a
            :href="`https://entries.scotdance.app/organise?organisation=${encodeURIComponent(c.entriesRegistration.organisationId)}&competition=${encodeURIComponent(c.entriesRegistration.competitionId)}`"
            target="_blank" rel="noopener" class="text-primary press inline-flex min-h-11 items-center gap-2 text-sm font-semibold">
            Managed in Entries <ExternalLink class="size-4" />
          </a>
        </div>
        <p class="text-callout break-all">{{ c.registrationURL ? formatHumanURL(c.registrationURL) : 'No registration link' }}</p>
        <dl class="grid gap-3 sm:grid-cols-2">
          <div><dt class="text-muted-foreground text-sm">Opens</dt><dd>{{ when(c.registrationStart) || 'Not set' }}</dd></div>
          <div><dt class="text-muted-foreground text-sm">Closes</dt><dd>{{ when(c.registrationEnd) || 'Not set' }}</dd></div>
        </dl>
      </section>
      <section v-else-if="shared('registration')" class="space-y-4">
        <h2 class="text-heading">Registration</h2>
        <SharedValue label="Registration link" part="registration" :value="c.registrationURL ? formatHumanURL(c.registrationURL) : null" />
        <div class="grid gap-4 sm:grid-cols-2">
          <SharedValue label="Opens" part="registration" :value="when(c.registrationStart)" />
          <SharedValue label="Closes" part="registration" :value="when(c.registrationEnd)" />
        </div>
      </section>
      <Transition v-else :css="false" @enter="grow" @leave="shrink">
        <section v-if="registrationShown" ref="registrationEl" class="space-y-4">
          <h2 class="text-heading">Registration</h2>
          <TextField
            :model-value="c.registrationURL"
            label="Registration link"
            type="url"
            placeholder="e.g. example.com/register"
            hint="Where dancers sign up. Shown as a button on the competition page."
            :save="save('registrationURL')"
          />
          <div class="grid gap-4 sm:grid-cols-2">
            <TextField :model-value="dateTimeInput(c.registrationStart)" label="Opens" type="datetime-local" :save="save('registrationStart')" />
            <TextField :model-value="dateTimeInput(c.registrationEnd)" label="Closes" type="datetime-local" :save="save('registrationEnd')" />
          </div>
        </section>
      </Transition>

      <section v-if="shared('links')" class="space-y-4">
        <h2 class="text-heading">Links and files</h2>
        <SharedValue label="Links and files" part="links" hide-label>
          <span v-if="links.length" class="-my-1.5 block divide-y">
            <span v-for="link in links" :key="link.id" class="block py-1.5">
              <span class="block truncate font-semibold">{{ link.name || formatHumanURL(link.url ?? '') }}</span>
              <span v-if="link.name && link.url" class="text-muted-foreground block truncate text-sm">{{ formatHumanURL(link.url) }}</span>
            </span>
          </span>
          <span v-else class="text-muted-foreground">Nothing yet</span>
        </SharedValue>
      </section>
      <Transition v-else :css="false" @enter="grow" @leave="shrink">
        <section v-if="links.length || addingLink" class="space-y-4">
          <div>
            <h2 class="text-heading">Links and files</h2>
            <p class="text-muted-foreground text-sm">Programs, entry forms, maps. Each shows as a button on the competition page.</p>
          </div>
          <div class="rows-engraved">
            <MovingList v-if="links.length" class="rows-engraved">
              <li v-for="link in links" :key="link.id" class="space-y-3 py-4 first:pt-0 last:pb-0">
                <div class="grid gap-3 sm:grid-cols-2">
                  <TextField :model-value="link.name" label="Label" placeholder="e.g. Program" :save="(v) => m.writePlan(planSetLinkName(link.id, v))" />
                  <TextField :model-value="link.url" label="Link" type="url" required :save="(v) => m.writePlan(planSetLinkUrl(link.id, v))" />
                </div>
                <div class="flex items-center justify-between gap-2">
                  <Button v-if="link.url" variant="plain" class="-ml-4" :href="formatExternalURL(link.url)" target="_blank" rel="noopener">
                    Open <ExternalLink />
                  </Button>
                  <Button variant="plain" class="text-destructive! -mr-4 ml-auto" :disabled="!canEdit" @click="removeLink(link)">
                    <Trash2 /> Remove
                  </Button>
                </div>
              </li>
            </MovingList>
            <Transition :css="false" @enter="grow" @leave="shrink">
              <form v-if="addingLink" ref="linkFormEl" class="mt-4 space-y-3 pt-4 first:mt-0 first:pt-0" novalidate @submit.prevent="submitLink">
                <div class="grid gap-3 sm:grid-cols-2">
                  <label class="space-y-1.5">
                    <span class="text-callout block font-medium">Label</span>
                    <input v-model="newName" :disabled="!canEdit" type="text" placeholder="e.g. Program" class="field h-12 w-full rounded-xl px-3 text-base" />
                  </label>
                  <label class="space-y-1.5">
                    <span class="text-callout block font-medium">Link</span>
                    <input
                      v-model="newUrl"
                      :disabled="!canEdit"
                      type="url"
                      placeholder="https://"
                      :aria-invalid="!!linkError || undefined"
                      class="field h-12 w-full rounded-xl px-3 text-base"
                      @input="linkError = null"
                    />
                    <span v-if="linkError" class="text-destructive block text-sm font-medium" role="alert">{{ linkError }}</span>
                  </label>
                </div>
                <div class="flex flex-wrap gap-2">
                  <Button type="submit" variant="tonal" :disabled="!canEdit || !newUrl.trim()" :busy="submittingLink">
                    <Plus /> Add link
                  </Button>
                  <Button :disabled="!canEdit" :busy="uploading" @click="fileInput?.click()">
                    <FileUp v-if="!uploading" />
                    {{ uploading ? 'Uploading…' : 'Upload a PDF or image' }}
                  </Button>
                  <input ref="fileInput" type="file" accept="application/pdf,image/*" class="sr-only" tabindex="-1" @change="onFile" />
                </div>
              </form>
            </Transition>
          </div>
        </section>
      </Transition>

      <Transition :css="false" @enter="grow" @leave="shrink">
        <div v-if="(!registrationShown && !shared('registration')) || (!addingLink && !shared('links'))" class="flex flex-wrap gap-2">
          <Button v-if="!registrationShown && !shared('registration') && !c.entriesRegistration" :disabled="!canEdit" @click="openRegistration">
            <Plus /> Add registration details
          </Button>
          <Button v-if="!addingLink && !shared('links')" :disabled="!canEdit" @click="openLinkForm">
            <Plus /> Add a link or file
          </Button>
        </div>
      </Transition>

      <section class="space-y-3">
        <h2 class="text-heading">Who can see it</h2>
        <div class="rows-engraved [&>*]:py-1.5">
          <SwitchField
            :model-value="!!c.listed"
            label="Listed"
            description="Shows in the competitions list with its date, venue, and judges."
            :shared="shared('visibility') ? 'visibility' : undefined"
            :save="(on) => m.writePlan(planListed(on))"
          />
          <SwitchField
            :model-value="!!c.published"
            label="Published"
            description="Also shows dancers, the schedule, and results."
            :shared="shared('visibility') ? 'visibility' : undefined"
            :save="async (on) => (await okToPublish(on)) && m.writePlan(planPublished(on))"
          />
        </div>
      </section>

      <p v-if="demo" class="text-muted-foreground text-sm">
        <DemoOnly>On a real competition, this page also finds your venue on the map, links competitions held together, and lists its organisations.</DemoOnly>
      </p>
      <LinkedCompetitions v-if="!demo" />

      <!-- Organisations go last, above only Delete. -->
      <section v-if="shared('organisations')" class="space-y-3">
        <h2 class="text-heading">Organisations</h2>
        <SharedValue label="Organisations" part="organisations" hide-label>
          <span v-if="linked.length" class="-my-1 block space-y-2">
            <span v-for="org in linked" :key="org.id" class="flex items-center gap-3">
              <OrganisationMark :organisation="org" />
              <span class="min-w-0 flex-1 truncate font-semibold">{{ org.name }}</span>
            </span>
          </span>
          <span v-else class="text-muted-foreground">Nothing yet</span>
        </SharedValue>
      </section>
      <section v-else-if="!demo" class="space-y-3">
        <div>
          <h2 class="text-heading">Organisations</h2>
          <p class="text-muted-foreground text-sm">The association, games society, or series it’s run by or part of. Each has a page listing its competitions.</p>
        </div>
        <MovingList v-if="linked.length" class="rows-engraved -mx-4 [--inset:4.25rem] [--inset-end:1rem]">
          <li v-for="org in linked" :key="org.id" class="flex min-h-15 items-center gap-3 py-2 pr-2 pl-4">
            <OrganisationMark :organisation="org" />
            <RouterLink :to="{ name: 'organisation.info', params: { organisationId: org.id } }" class="min-w-0 flex-1">
              <span class="block truncate text-base font-semibold">{{ org.name }}</span>
              <span v-if="'shortName' in org && org.shortName" class="text-muted-foreground block truncate text-sm">{{ org.shortName }}</span>
            </RouterLink>
            <Button variant="plain" class="text-destructive!" :disabled="!canEdit" @click="removeOrganisation(org)">Take off</Button>
          </li>
        </MovingList>
        <p v-else class="text-muted-foreground">Nothing yet</p>
        <OrganisationSuggestions
          :name="c.name ?? ''" :location="c.location" :chosen="linked.map((org) => org.id)"
          :allowed="me.isAdmin ? undefined : me.managedOrganisationIds" :disabled="!canEdit"
          @pick="addOrganisation" @create="suggestNewOrg"
        />
        <Button :disabled="!canEdit" @click="orgPrefill = null; grantSubmitter = false; pickingOrg.show($event)">
          <component :is="linked.length ? Plus : Landmark" /> Add an organisation
        </Button>
        <OrganisationPicker
          :morph="pickingOrg"
          :prefill="orgPrefill"
          :search="orgSearch"
          :create-hint="me.isAdmin ? 'Creates the organisation and adds this competition to it.' : 'You’ll be its admin, and can add its logo and details.'"
          :mine="me.managedOrganisationIds"
          :chosen="linked.map((org) => org.id)"
          :any="me.isAdmin"
          @pick="addOrganisation"
          @create="startOrganisation"
        >
          <template v-if="me.isAdmin && submitter" #create-options>
            <label class="flex min-h-12 cursor-pointer items-center gap-3 text-base">
              <input v-model="grantSubmitter" type="checkbox" class="peer sr-only" />
              <Checkbox :checked="grantSubmitter" class="peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2" />
              <span>Give {{ submitter.name }} admin access to this organisation</span>
              <AdminMark inline system />
            </label>
          </template>
        </OrganisationPicker>
      </section>

      <section v-if="!demo" ref="deleteEl" class="engraved-line space-y-3 pt-8">
        <h2 class="text-heading">Delete this competition</h2>
        <p class="text-muted-foreground text-sm">Removes it and everything in it for everyone. There’s no undo.</p>
        <Button class="text-destructive!" :disabled="!canEdit" @click="deleteCompetition">
          <Trash2 /> Delete competition
        </Button>
      </section>
    </div>

    <aside class="hidden min-w-0 border-l xl:block xl:overflow-y-auto" aria-label="How it looks">
      <div class="space-y-4 p-8">
        <h2 class="text-heading">How it looks</h2>
        <DetailsPreview :competition="c" :competition-id="m.competitionId.value" />
      </div>
    </aside>
    <SharedSheet />
  </div>
</template>
