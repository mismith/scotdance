<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { getCurrentUser } from 'vuefire'
import { BrushCleaning, CalendarSearch, ChevronRight, Eye, EyeOff, Inbox, Landmark, Lock, LogIn, RefreshCw, Smartphone, UserCog, Users } from '@lucide/vue'
import AppBar from '@/components/nav/AppBar.vue'
import SidebarBranch from '@/components/nav/SidebarBranch.vue'
import SidebarLink from '@/components/nav/SidebarLink.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/EmptyState.vue'
import Skeleton from '@/components/Skeleton.vue'
import SaveStatus from '@/components/admin/SaveStatus.vue'
import { useSidebar, useSplit } from '@/composables/admin/useWide'
import { viaHistory } from '@/composables/admin/useManageBack'
import { provideSectionTitle } from '@/composables/admin/useSectionTitle'
import { usePageTitle } from '@/composables/usePageTitle'
import { useAuthStore } from '@/stores/auth'
import { useMeStore } from '@/stores/me'

// System admin: approving submitted competitions (the daily one), then the
// organisations, the governing bodies' lists, venues, stray dancer entries and
// people, then maintenance tools. Only for system admins.

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const me = useMeStore()
const sidebar = useSidebar()
const split = useSplit()

interface AdminSection {
  route: string
  title: string
  blurb: string
  icon: typeof Inbox
}
// Under a heading each: what comes in to review, who and what's on the
// app, the data worked out from competitions, and the apps themselves.
const GROUPS: Array<{ title: string; sections: AdminSection[] }> = [
  {
    title: 'Review',
    sections: [
      { route: 'admin.submissions', title: 'Submissions', blurb: 'Review and approve new competitions', icon: Inbox },
      { route: 'admin.shared', title: 'Shared names', blurb: 'Two dancers on one profile, and who’s who', icon: Users },
      { route: 'admin.views', title: 'Profile views', blurb: 'Accounts opening lots of dancers’ profiles', icon: Eye },
    ],
  },
  {
    title: 'Directory',
    sections: [
      { route: 'admin.organisations', title: 'Organisations', blurb: 'Every organisation, and which competitions they run', icon: Landmark },
      { route: 'admin.users', title: 'Users', blurb: 'Accounts and who can manage what', icon: UserCog },
      { route: 'admin.hidden', title: 'Hidden profiles', blurb: 'Profiles hidden when a family asked', icon: EyeOff },
      { route: 'admin.known', title: 'Known competitions', blurb: 'The governing bodies’ lists, offered when adding a competition', icon: CalendarSearch },
    ],
  },
  {
    title: 'Data',
    sections: [
      { route: 'admin.cleanup', title: 'Cleanup', blurb: 'Venues typed more than one way, leftover entries, whole names in First name', icon: BrushCleaning },
      { route: 'admin.backfills', title: 'Backfills', blurb: 'Search, profiles, alerts, and map positions', icon: RefreshCw },
    ],
  },
  { title: 'App', sections: [{ route: 'admin.versions', title: 'Versions', blurb: 'The versions people are asked to update to', icon: Smartphone }] },
]
const SECTIONS = GROUPS.flatMap((g) => g.sections)

const authReady = ref(false)
onMounted(async () => {
  await getCurrentUser()
  authReady.value = true
})
const access = computed(() => {
  if (!authReady.value) return 'checking'
  if (!auth.isSignedIn) return 'signed-out'
  if (!me.permissionsLoaded) return 'checking'
  return me.isAdmin ? 'ok' : 'denied'
})

const section = computed(() => SECTIONS.find((s) => route.matched.some((r) => r.name === s.route)))
const isHome = computed(() => route.name === 'admin')
usePageTitle(() => [section.value?.title, 'System admin'])

const exit = computed(() => {
  void route.fullPath
  const deep = Object.entries(route.params).some(([, v]) => v)
  if (!sidebar.value && !split.value && deep && section.value) return viaHistory(router, { to: { name: section.value.route }, label: section.value.title })
  if (!sidebar.value && !isHome.value) return viaHistory(router, { to: { name: 'admin' }, label: 'System admin' })
  return viaHistory(router, { to: { name: 'manage.competitions' }, label: 'Manage' })
})

// As in Manage: the bar names the section once the page's own title has
// scrolled away (see useSectionTitle), with System admin underneath, and
// never repeats what Back already says. The home page has its own big title.
const sectionTitle = provideSectionTitle()
const barTitle = computed(() => {
  const t = isHome.value ? null : (section.value?.title ?? null)
  return t === exit.value.label ? null : t
})
const barSubtitle = computed(() => (isHome.value || exit.value.label === 'System admin' ? null : 'System admin'))
</script>

<template>
  <div class="flex min-h-dvh flex-col md:fixed md:inset-x-chrome-0 md:inset-y-0 md:min-h-0">
    <AppBar wide :title="barTitle" :subtitle="barSubtitle" :show-title="sectionTitle.showInBar()" :scrolled="true" :exit="exit">
      <template #actions>
        <SaveStatus v-if="access === 'ok'" />
      </template>
    </AppBar>
    <div class="flex flex-1 pt-(--chrome-top) md:min-h-0 md:overflow-hidden">
      <main class="min-w-0 flex-1 md:overflow-y-auto">
        <div v-if="access === 'checking'" class="mx-auto max-w-3xl space-y-3 p-4"><Skeleton v-for="i in 3" :key="i" class="h-16 w-full rounded-2xl!" /></div>
        <template v-else-if="access === 'signed-out'">
          <EmptyState :icon="LogIn" title="Sign in to continue" />
          <div class="flex justify-center"><Button variant="primary" size="lg" @click="auth.openLogin()">Sign in</Button></div>
        </template>
        <EmptyState v-else-if="access === 'denied'" :icon="Lock" title="For system admins only" description="This area is for whoever runs ScotDance.app." />
        <template v-else>
          <div v-if="isHome" class="mx-auto max-w-3xl space-y-4 p-4">
            <h1 class="text-display">System admin</h1>
            <section v-for="g in GROUPS" :key="g.title" class="space-y-1 pt-2">
              <h2 class="text-muted-foreground text-sm font-semibold">{{ g.title }}</h2>
              <ul class="rows-engraved -mx-4 [--inset:3.25rem] [--inset-end:1rem]">
                <li v-for="s in g.sections" :key="s.route">
                  <RouterLink :to="{ name: s.route }" class="press-row focus-inset flex min-h-16 items-center gap-3 py-2.5 pr-3 pl-4">
                    <component :is="s.icon" class="text-primary size-6 shrink-0" stroke-width="1.75" aria-hidden="true" />
                    <span class="min-w-0 flex-1">
                      <span class="block text-base font-semibold">{{ s.title }}</span>
                      <span class="text-muted-foreground block text-sm">{{ s.blurb }}</span>
                    </span>
                    <ChevronRight class="text-muted-foreground size-5" />
                  </RouterLink>
                </li>
              </ul>
            </section>
          </div>
          <RouterView v-else />
        </template>
      </main>
    </div>
    <!-- Wide screens: the sections, nested under System admin in the sidebar. -->
    <SidebarBranch v-if="sidebar && access === 'ok'" under="admin">
      <template v-for="g in GROUPS" :key="g.title">
        <p class="text-muted-foreground px-3 pt-2 text-xs font-semibold">{{ g.title }}</p>
        <SidebarLink v-for="s in g.sections" :key="s.route" :to="{ name: s.route }" :icon="s.icon" :label="s.title" :state="section?.route === s.route ? 'current' : null" />
      </template>
    </SidebarBranch>
  </div>
</template>
