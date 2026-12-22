<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import Avatar from '@/components/Avatar.vue'
import DancerStars from '@/components/DancerStars.vue'
import Medal from '@/components/Medal.vue'
import MyDancerLine from '@/components/MyDancerLine.vue'
import NumberCard from '@/components/NumberCard.vue'
import WnShot from './WnShot.vue'
import { clothBackground, PRESETS, weavePreset } from '@/lib/tartan'
import type { DancerColor } from '@/stores/dancerColors'

// Your dancers: a profile, the looks you can give them, and the star that
// says which platform they're on. Made-up dancers in the app's own pieces.
defineProps<{ shot: number }>()

const cloth = (preset: number, color: DancerColor, slot: string) => clothBackground(weavePreset(PRESETS[preset]!.sett, color), `whats-new-${slot}`)
const isla = cloth(0, 'dancer-1', 'isla')
const ruby = cloth(1, 'dancer-9', 'ruby')

const placings = [
  { place: 1, dance: 'Highland Fling', where: 'Cowal' },
  { place: 2, dance: 'Sword Dance', where: 'Braemar' },
  { place: 1, dance: 'Seann Triubhas', where: 'Spring' },
]

// Around the number card: the nine colours and a few of the tartans.
const looks = [
  'var(--dancer-5)',
  'var(--dancer-2)',
  cloth(3, 'dancer-4', 'jig'),
  'var(--dancer-3)',
  cloth(6, 'dancer-2', 'flora'),
  'var(--dancer-8)',
  cloth(4, 'dancer-7', 'hornpipe'),
  'var(--dancer-6)',
]
const orbit = looks.map((bg, i) => {
  const a = (i / looks.length) * Math.PI * 2 - Math.PI / 2
  return { bg, left: `calc(50% + ${Math.cos(a) * 128}px - 1.25rem)`, top: `calc(50% + ${Math.sin(a) * 128}px - 1.25rem)` }
})

const platforms: Array<{ name: string; groups: Array<{ label: string; count?: number; yours?: boolean }> }> = [
  { name: 'Platform 1', groups: [{ label: 'Primary', count: 12 }, { label: 'Beginner', count: 9 }] },
  { name: 'Platform 2', groups: [{ label: 'Novice', count: 10 }, { label: 'Intermediate', count: 7 }] },
  { name: 'Platform 3', groups: [{ label: 'Premier 12 & Under', yours: true }, { label: 'Premier 14 & Under', count: 8 }] },
]
</script>

<template>
  <WnShot :index="0" :shot="shot">
    <div class="relative w-72">
      <div class="bg-card overflow-hidden rounded-3xl shadow-2xl">
        <div class="h-14" :style="{ background: isla }" />
        <div class="space-y-2 px-4 pb-3.5">
          <div class="flex items-start gap-3">
            <Avatar name="Isla MacLeod" :color="isla" size="lg" class="ring-card -mt-8 ring-4" />
            <div class="pt-1">
              <p class="text-lg leading-tight font-bold">Isla MacLeod</p>
              <p class="text-muted-foreground text-sm">Premier · 14 competitions</p>
            </div>
          </div>
          <div v-for="p in placings" :key="p.dance" class="flex items-center gap-3">
            <Medal :place="p.place" size="sm" />
            <p class="text-[0.9375rem]"><span class="font-semibold">{{ p.dance }}</span> · {{ p.where }}</p>
          </div>
        </div>
      </div>
      <span class="animate-float absolute -top-8 -right-7 flex rotate-[8deg] drop-shadow-xl"><NumberCard number="142" :color="isla" size="md" /></span>
    </div>
  </WnShot>

  <WnShot :index="1" :shot="shot">
    <div class="relative size-80">
      <span
        v-for="(o, i) in orbit"
        :key="i"
        class="absolute size-10 scale-50 rounded-full opacity-0 shadow-lg transition duration-500 ease-(--ease-elastic) group-data-on:scale-100 group-data-on:opacity-100"
        :style="{ background: o.bg, left: o.left, top: o.top, transitionDelay: `${150 + i * 70}ms` }"
      />
      <div class="absolute inset-0 flex items-center justify-center">
        <NumberCard number="87" :color="ruby" size="xl" class="-rotate-3 shadow-2xl" />
      </div>
    </div>
  </WnShot>

  <!-- The schedule's platforms, swiped along to the one she's on. -->
  <WnShot :index="2" :shot="shot">
    <div class="bg-card relative w-[18.5rem] overflow-hidden rounded-3xl pt-3 pb-1.5 shadow-2xl">
      <p class="px-4 pb-1 text-lg leading-tight font-bold">Highland Fling</p>
      <div class="flex transition-[translate] duration-900 ease-(--ease-push) group-data-on:-translate-x-[30rem] group-data-on:delay-900">
        <div v-for="(p, i) in platforms" :key="p.name" :class="['shrink-0', i > 0 && 'border-l', i < platforms.length - 1 ? 'w-60' : 'w-[18.5rem]']">
          <p class="text-muted-foreground px-4 pb-1.5 text-[0.9375rem] font-semibold">{{ p.name }}</p>
          <div
            v-for="g in p.groups"
            :key="g.label"
            class="relative isolate flex h-[4.25rem] flex-col justify-center border-t px-4"
            :style="g.yours ? { '--dc': isla } : undefined"
          >
            <span v-if="g.yours" class="dancer-sash" />
            <p class="text-base leading-tight font-semibold">{{ g.label }}</p>
            <MyDancerLine v-if="g.yours" :color="isla" name="Isla" class="mt-1" />
            <p v-else class="text-muted-foreground text-sm">{{ g.count }} dancers</p>
          </div>
        </div>
      </div>
      <span
        class="frosted-paper menu-edge absolute top-9 right-2 flex h-8 items-center gap-0.5 rounded-full px-2 transition-opacity duration-300 group-data-on:opacity-0 group-data-on:delay-900"
      >
        <DancerStars :colors="[isla]" />
        <ChevronRight class="text-muted-foreground size-4" stroke-width="2.5" />
      </span>
    </div>
  </WnShot>
</template>
