<script setup lang="ts">
import NotificationCard from '@/components/NotificationCard.vue'
import WnShot from './WnShot.vue'

// On the day: a notification arriving on a locked phone, and the pink line
// over the age group people there say is dancing (Event.vue), with the
// question that puts it there (OnNowAsk).
defineProps<{ shot: number }>()

const groups = [
  { label: 'Premier 10 & Under', count: 9 },
  { label: 'Premier 12 & Under', count: 11, on: true },
]
</script>

<template>
  <WnShot :index="0" :shot="shot">
    <div class="relative flex w-[19rem] flex-col items-center gap-3 text-white">
      <span class="absolute top-36 left-1/2 size-64 -translate-1/2 animate-ping rounded-full border-2 border-white/40 [animation-duration:2.4s]" aria-hidden="true" />
      <p class="text-sm font-semibold opacity-85">Saturday 14 November</p>
      <p class="mb-2 text-[4.5rem] leading-[0.95] font-light tracking-[-0.03em] tabular-nums">10:41</p>
      <NotificationCard
        title="Isla placed 1st"
        body="Highland Fling · Cowal Highland Gathering"
        class="w-full -translate-y-16 scale-90 text-(--foreground) opacity-0 shadow-[0_0_2.5rem_rgb(140_200_255/0.6)] transition duration-700 ease-(--ease-elastic) group-data-on:translate-y-0 group-data-on:scale-100 group-data-on:opacity-100 group-data-on:delay-300"
      />
      <NotificationCard title="Isla dances today" body="Platform 2 at 10:40" when="7:02 am" class="w-full scale-95 text-(--foreground) opacity-80" />
    </div>
  </WnShot>

  <WnShot :index="1" :shot="shot">
    <div class="relative w-[18.5rem] pb-20">
      <div class="bg-card rounded-3xl pt-3 pb-8 shadow-2xl">
        <p class="px-4 text-lg leading-tight font-bold">Sword Dance</p>
        <p class="text-muted-foreground px-4 pb-1.5 text-[0.9375rem] font-semibold">Platform 1</p>
        <div v-for="g in groups" :key="g.label" class="relative border-t px-4 py-2">
          <template v-if="g.on">
            <span
              class="bg-live absolute inset-x-0 -top-px h-0.5 origin-left scale-x-0 rounded-full transition-[scale] duration-700 ease-(--ease-push) group-data-on:scale-x-100 group-data-on:delay-500"
            />
            <span class="bg-live absolute -top-[5px] left-3 size-2.5 animate-[live-pulse_2s_ease-out_infinite] rounded-full motion-reduce:animate-none" />
          </template>
          <p class="text-base leading-tight font-semibold">{{ g.label }}</p>
          <p class="text-muted-foreground text-sm">{{ g.count }} dancers</p>
        </div>
      </div>
      <div
        class="bg-live-paper border-live/40 absolute inset-x-3 bottom-0 translate-y-8 space-y-2 rounded-[1.375rem] border px-3.5 py-3 opacity-0 shadow-2xl transition duration-700 ease-(--ease-elastic) group-data-on:translate-y-0 group-data-on:opacity-100 group-data-on:delay-300"
      >
        <p class="text-[0.9375rem] leading-tight font-semibold">Is Premier 12 &amp; Under on now?</p>
        <div class="flex gap-1.5 text-center text-sm leading-9 font-semibold">
          <span class="bg-live text-live-paper h-9 flex-1 rounded-full">Yes</span>
          <span class="border-live/40 h-9 flex-1 rounded-full border leading-[2.125rem]">No</span>
          <span class="border-live/40 h-9 flex-1 rounded-full border leading-[2.125rem]">Not sure</span>
        </div>
      </div>
    </div>
  </WnShot>
</template>
