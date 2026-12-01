<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useOrganisations } from '@/composables/useOrganisations'
import { competitionTitle } from '@/lib/competitionTitle'
import type { Competition } from '@/types/competition'

// A competition's name as written, its organisation's name in another colour
// where it appears in it (lib/competitionTitle). With `link`, that goes to the
// organisation's page: for where the name isn't inside a link already.
const props = defineProps<{
  competition: Pick<Competition, 'name' | 'organisations'>
  link?: boolean
  /** On this organisation's own page: its name comes off the front, and nothing is marked. */
  within?: string | null
  fallback?: string
}>()
const organisations = useOrganisations()
const title = computed(() => competitionTitle(props.competition, organisations.byId.value, { fallback: props.fallback, within: props.within }))
</script>

<template>
  {{ title.before
  }}<RouterLink
    v-if="title.org && link"
    :to="{ name: 'organisation.info', params: { organisationId: title.organisationId } }"
    class="text-primary focus-inset rounded-sm hover:underline"
    >{{ title.org }}</RouterLink
  ><span v-else-if="title.org" class="text-muted-foreground">{{ title.org }}</span>{{ title.after }}
</template>
