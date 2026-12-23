<script setup lang="ts">
import Avatar from '@/components/Avatar.vue'
import { computed, onScopeDispose, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { get, onValue } from 'firebase/database'
import { ChevronDown, ChevronRight, FlaskConical, Plus, UserCog } from '@lucide/vue'
import AdminMark from '@/components/AdminMark.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/Dialog.vue'
import EmptyState from '@/components/EmptyState.vue'
import Skeleton from '@/components/Skeleton.vue'
import MasterDetail from '@/components/admin/MasterDetail.vue'
import MovingList from '@/components/admin/MovingList.vue'
import SearchField from '@/components/admin/SearchField.vue'
import SectionHeader from '@/components/admin/SectionHeader.vue'
import TextField from '@/components/admin/TextField.vue'
import SwitchField from '@/components/admin/SwitchField.vue'
import VisibilityChip from '@/components/VisibilityChip.vue'
import { useSplit } from '@/composables/admin/useWide'
import { useCompetitions } from '@/composables/useCompetitions'
import { useHiddenAs } from '@/composables/useHiddenAs'
import { dataRef } from '@/firebase'
import { confirm, toast } from '@/lib/admin/feedback'
import { friendlyError, write } from '@/lib/admin/write'
import { formatLongDate } from '@/lib/format'
import { useMorph } from '@/lib/morph'
import { useAuthStore } from '@/stores/auth'
import { TOOLS, linkedTools, toolDate, unlinkTool, type Audience } from '@/lib/tools'

// Accounts, and who can manage what. Granting access here writes the same
// two records an accepted invite does.

interface UserRecord {
  id: string
  email?: string
  displayName?: string
  photoURL?: string
  demoAt?: number
}
interface Perms {
  admin?: boolean
  competitions?: Record<string, boolean>
}

const route = useRoute()
const split = useSplit()
const auth = useAuthStore()

const users = ref<UserRecord[]>([])
const loaded = ref(false)
const loadError = ref(false)
get(dataRef('users'))
  .then((snap) => {
    const val = (snap.val() ?? {}) as Record<string, Omit<UserRecord, 'id'>>
    users.value = Object.entries(val)
      .map(([id, u]) => ({ ...u, id }))
      .sort((a, b) => (a.email ?? '~').localeCompare(b.email ?? '~'))
  })
  .catch(() => (loadError.value = true))
  .finally(() => (loaded.value = true))

// The ScotDance tools each signs in to with their account (ADR 0017)
const toolLinks = ref<Record<string, unknown>>({})
get(dataRef('users:tools'))
  .then((snap) => (toolLinks.value = (snap.val() ?? {}) as Record<string, unknown>))
  .catch(() => {})
const toolsOf = (id: string) => linkedTools(toolLinks.value[id])
const toolFilter = ref<'all' | 'demo' | Audience>('all')
const toolOptions = [
  { value: 'all' as const, label: 'Everyone' },
  ...(Object.keys(TOOLS) as Audience[]).map((value) => ({ value, label: `Uses ${TOOLS[value].name}` })),
  // Who's opened the demo competition (ADR 0022), latest first
  { value: 'demo' as const, label: 'Opened the demo' },
]

const perms = ref<Record<string, Perms>>({})
const off = onValue(dataRef('users:permissions'), (snap) => (perms.value = (snap.val() ?? {}) as Record<string, Perms>))
onScopeDispose(off)

const { competitions } = useCompetitions(ref(true))
const competitionName = (id: string) => competitions.value.find((c) => c.id === id)?.name ?? 'A deleted competition'
const hiddenAs = useHiddenAs()

const query = ref('')
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const tool = toolFilter.value
  const list = users.value.filter(
    (u) =>
      (tool === 'all' || (tool === 'demo' && !!u.demoAt) || toolsOf(u.id).some((t) => t.tool === tool)) &&
      (!q || `${u.email ?? ''} ${u.displayName ?? ''}`.toLowerCase().includes(q)),
  )
  return tool === 'demo' ? list.sort((a, b) => b.demoAt! - a.demoAt!) : list
})
const shown = computed(() => filtered.value.slice(0, 200))

const uid = computed(() => (route.params.userId ? String(route.params.userId) : null))
const current = computed(() => users.value.find((u) => u.id === uid.value) ?? null)
const currentPerms = computed<Perms>(() => (uid.value ? (perms.value[uid.value] ?? {}) : {}))
const managed = computed(() => Object.entries(currentPerms.value.competitions ?? {}).filter(([, on]) => on).map(([id]) => id))

// The list is read once, so keep it in step with a rename here.
const saveName = (id: string) => async (v: string | null) => {
  await write({ [`users/${id}/displayName`]: v })
  users.value = users.value.map((u) => (u.id === id ? { ...u, displayName: v || undefined } : u))
}

const currentTools = computed(() => (uid.value ? toolsOf(uid.value) : []))
const unlinking = ref<Audience | null>(null)
async function unlink(tool: Audience) {
  const user = current.value
  if (!user) return
  const { name } = TOOLS[tool]
  const who = user.displayName || user.email || 'They'
  const ok = await confirm({
    title: `Unlink ${name}?`,
    message: `${who} will be signed out of ${name} on every device within the hour. Their work there stays as it is.`,
    confirmLabel: `Unlink ${name}`,
    destructive: true,
  })
  if (!ok) return
  unlinking.value = tool
  try {
    await unlinkTool(tool, user.id)
    const rest = { ...(toolLinks.value[user.id] as Record<string, unknown>) }
    delete rest[tool]
    toolLinks.value = { ...toolLinks.value, [user.id]: rest }
    toast(`Unlinked ${name}`)
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  } finally {
    unlinking.value = null
  }
}

async function setAdmin(on: boolean) {
  const id = uid.value
  if (!id) return
  if (!on && id === auth.uid) {
    const ok = await confirm({ title: 'Remove your own system admin access?', message: 'You won’t be able to get back here without someone else adding it.', confirmLabel: 'Remove', destructive: true })
    if (!ok) return
  }
  await write({ [`users:permissions/${id}/admin`]: on || null })
}

// Taking access away is one tap, so it can be undone from the toast. (For
// the same account: the undo may come after moving on to someone else.)
async function setCompetition(competitionId: string, on: boolean, id = uid.value) {
  if (!id) return
  try {
    await write({
      [`users:permissions/${id}/competitions/${competitionId}`]: on || null,
      [`competitions:permissions/${competitionId}/users/${id}`]: on || null,
    })
    if (on) toast(`Can now manage ${competitionName(competitionId)}`)
    else
      toast(`No longer manages ${competitionName(competitionId)}`, {
        action: { label: 'Undo', run: () => setCompetition(competitionId, true, id) },
      })
  } catch (e) {
    toast(friendlyError(e), { tone: 'error' })
  }
}

const picking = useMorph()
const pickQuery = ref('')
const pickChoices = computed(() => {
  const q = pickQuery.value.trim().toLowerCase()
  return competitions.value
    .filter((c) => !managed.value.includes(c.id) && (!q || (c.name ?? '').toLowerCase().includes(q)))
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
    .slice(0, 50)
})
function pick(id: string) {
  void picking.hide()
  pickQuery.value = ''
  void setCompetition(id, true)
}
</script>

<template>
  <MasterDetail :show-detail="!!uid">
    <template #list>
      <div class="paper sticky top-(--chrome-top) z-10 p-4 md:top-0">
        <SectionHeader title="Users" :count="(toolFilter === 'all' && !query ? users.length : filtered.length) || null">
          <span class="relative block">
            <select v-model="toolFilter" aria-label="Show" class="field h-11 w-full appearance-none rounded-xl pr-9 pl-3 text-callout">
              <option v-for="o in toolOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <ChevronDown class="text-muted-foreground pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" aria-hidden="true" />
          </span>
          <SearchField v-model="query" label="Search users" placeholder="Search by email or name" />
        </SectionHeader>
      </div>
      <div v-if="!loaded" class="space-y-2 p-4"><Skeleton v-for="i in 6" :key="i" class="h-14 w-full rounded-xl!" /></div>
      <p v-else-if="loadError" class="text-destructive p-4 font-medium">Users couldn’t be loaded. Check your connection and reload.</p>
      <ul v-else class="rows-engraved [--inset:1rem] [--inset-end:1rem]">
        <li v-for="u in shown" :key="u.id">
          <RouterLink
            :to="{ name: 'admin.users', params: { userId: u.id } }"
            :replace="split"
            :aria-current="uid === u.id ? 'true' : undefined"
            :class="['press-row focus-inset flex min-h-14 items-center gap-3 px-4 py-2', uid === u.id && 'bg-blue-paper']"
          >
            <Avatar :name="u.displayName || u.email || '?'" :email="u.email" :image="u.photoURL" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-base font-medium">{{ u.displayName || u.email || 'No name' }}</span>
              <span v-if="u.displayName && u.email" class="text-muted-foreground block truncate text-sm">{{ u.email }}</span>
            </span>
            <span v-if="toolFilter === 'demo'" class="text-muted-foreground text-sm">{{ toolDate(u.demoAt) }}</span>
            <span v-if="toolsOf(u.id).length" class="flex -space-x-1">
              <img v-for="t in toolsOf(u.id)" :key="t.tool" :src="TOOLS[t.tool].icon" :alt="TOOLS[t.tool].name" class="ring-background size-5 rounded-[0.3rem] ring-2" />
            </span>
            <span v-if="perms[u.id]?.admin" class="flex" role="img" aria-label="System admin"><AdminMark inline system size="md" /></span>
            <span v-else-if="Object.keys(perms[u.id]?.competitions ?? {}).length" class="text-muted-foreground text-sm tabular-nums">{{ Object.keys(perms[u.id]?.competitions ?? {}).length }}</span>
            <ChevronRight class="text-muted-foreground size-5 shrink-0 md:hidden" />
          </RouterLink>
        </li>
        <li v-if="filtered.length > shown.length" class="text-muted-foreground p-4 text-sm">Showing the first 200. Search to find someone.</li>
      </ul>
    </template>
    <template #empty>
      <div class="hidden h-full items-center justify-center md:flex">
        <EmptyState :icon="UserCog" title="Choose a user" description="See and change what they can manage here." />
      </div>
    </template>
    <template #detail>
      <div v-if="current" :key="current.id" class="mx-auto max-w-2xl space-y-8 p-4 pb-[calc(3rem+var(--safe-bottom))] md:p-8">
        <header class="space-y-1">
          <Avatar :name="current.displayName || current.email || '?'" :email="current.email" :image="current.photoURL" size="lg" />
          <h2 class="text-display break-words">{{ current.displayName || current.email || 'No name' }}</h2>
          <p v-if="current.displayName && current.email" class="text-muted-foreground text-base">{{ current.email }}</p>
        </header>
        <TextField :model-value="current.displayName" label="Name" :save="saveName(current.id)" />

        <section class="space-y-3">
          <h3 class="text-heading">Access</h3>
          <SwitchField :model-value="!!currentPerms.admin" label="System admin" description="Can manage every competition and use these admin pages." :save="setAdmin" />
          <div class="space-y-2">
            <p class="text-callout font-medium">Competitions they manage</p>
            <MovingList v-if="managed.length" class="rows-engraved -mx-4 [--inset:1rem] [--inset-end:1rem]">
              <li v-for="cid in managed" :key="cid" class="flex min-h-13 items-center gap-2 py-1 pr-2 pl-4">
                <RouterLink :to="{ name: 'manage', params: { competitionId: cid } }" class="text-primary flex min-h-11 min-w-0 flex-1 items-center gap-2 font-medium">
                  <span class="truncate">{{ competitionName(cid) }}</span>
                  <VisibilityChip :visibility="hiddenAs(cid)" />
                </RouterLink>
                <Button variant="plain" class="text-destructive!" @click="setCompetition(cid, false)">Remove</Button>
              </li>
            </MovingList>
            <p v-else class="text-muted-foreground text-sm">None.</p>
            <Button variant="tonal" @click="picking.show($event)">
              <Plus /> Add a competition
            </Button>
          </div>
        </section>

        <section v-if="currentTools.length" class="space-y-2">
          <h3 class="text-heading">Tools</h3>
          <MovingList class="rows-engraved -mx-4 [--inset:4.25rem] [--inset-end:1rem]">
            <li v-for="{ tool, link } in currentTools" :key="tool" class="flex min-h-16 items-center gap-3 py-1 pr-2 pl-4">
              <img :src="TOOLS[tool].icon" alt="" class="size-10 shrink-0 rounded-[0.625rem]" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-base font-medium">{{ TOOLS[tool].name }}</span>
                <span class="text-muted-foreground block truncate text-sm">Since {{ toolDate(link.linkedAt) }} · last {{ toolDate(link.signedInAt) }}</span>
              </span>
              <Button variant="plain" class="text-destructive!" :busy="unlinking === tool" @click="unlink(tool)">Unlink</Button>
            </li>
          </MovingList>
        </section>

        <section v-if="current.demoAt" class="space-y-2">
          <h3 class="text-heading">Demo</h3>
          <p class="flex items-center gap-2 text-base"><FlaskConical class="text-muted-foreground size-5" aria-hidden="true" /> Last opened {{ toolDate(current.demoAt) }}</p>
        </section>
      </div>
      <EmptyState v-else-if="loaded" :icon="UserCog" title="This account isn’t here" />
    </template>
  </MasterDetail>

  <Dialog :open="picking.open" :morph="picking" variant="sheet" size="md" @close="picking.hide()">
    <template #header>
      <h2 class="text-title">Let them manage…</h2>
    </template>
    <div class="p-4">
      <SearchField v-model="pickQuery" label="Find a competition" />
    </div>
    <ul class="divide-y pb-[var(--safe-bottom)]">
      <li v-for="c in pickChoices" :key="c.id">
        <button type="button" class="press-row focus-inset flex min-h-14 w-full flex-col justify-center px-4 py-2 text-left" @click="pick(c.id)">
          <span class="text-base font-medium">{{ c.name || 'Untitled' }}</span>
          <span class="text-muted-foreground flex items-center gap-2 text-sm">
            {{ c.date ? formatLongDate(c.date) : '' }}
            <VisibilityChip :visibility="hiddenAs(c.id, c)" />
          </span>
        </button>
      </li>
    </ul>
  </Dialog>
</template>
