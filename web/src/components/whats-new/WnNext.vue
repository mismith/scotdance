<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { ChevronRight, FlaskConical, Star } from '@lucide/vue'
import WnShot from './WnShot.vue'

// The end: a way on for each kind of person. Nobody's told which they are, so
// both always show, each under the name of who it's for.
defineProps<{ shot: number }>()
const emit = defineEmits<{ leave: [] }>()

const ways = [
  { who: 'Dancers and parents', label: 'See your dancers', about: 'Pick a colour for each one', to: '/dancers', icon: Star, tint: 'bg-primary-fill' },
  { who: 'Organisers', label: 'Practise on a demo', about: 'Run a made-up competition', to: '/demo', icon: FlaskConical, tint: 'bg-demo-fill' },
]
</script>

<template>
  <WnShot :index="0" :shot="shot">
    <ul class="w-[19.5rem] space-y-4">
      <li v-for="w in ways" :key="w.to">
        <p :id="`wn-${w.to.slice(1)}`" class="mb-1.5 px-1 text-[0.9375rem] font-bold text-white">{{ w.who }}</p>
        <RouterLink
          :to="w.to"
          :aria-describedby="`wn-${w.to.slice(1)}`"
          class="press bg-card text-foreground pointer-events-auto flex min-h-20 items-center gap-3 rounded-3xl p-3.5 shadow-2xl"
          @click="emit('leave')"
        >
          <span :class="['flex size-12 shrink-0 items-center justify-center rounded-full text-white', w.tint]"><component :is="w.icon" class="size-6" aria-hidden="true" /></span>
          <span class="min-w-0 flex-1">
            <span class="block text-lg leading-tight font-bold">{{ w.label }}</span>
            <span class="text-muted-foreground block text-sm">{{ w.about }}</span>
          </span>
          <ChevronRight class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
  </WnShot>
</template>
