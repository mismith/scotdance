<script setup lang="ts">
import type { RailPosition } from '@/lib/linked'

// The blue bar that joins a linked group's date tiles in a list (ADR 0007
// §8): thick enough to see at a glance, and touching both tiles. Its row is
// `relative`, and the tile sits centred in it, 4.5rem + 2px tall (DateTile),
// so each piece runs from the row's edge to half that from the middle. The
// rows after the first drop their hairline (`bg-none!`).
defineProps<{ rail: RailPosition }>()
</script>

<template>
  <span
    v-if="rail === 'middle' || rail === 'last'"
    aria-hidden="true"
    class="bg-primary pointer-events-none absolute top-0 left-8 h-[calc(50%-2.25rem-1px)] w-3"
  />
  <span
    v-if="rail === 'first' || rail === 'middle'"
    aria-hidden="true"
    class="bg-primary pointer-events-none absolute top-[calc(50%+2.25rem+1px)] bottom-0 left-8 w-3"
  />
</template>
