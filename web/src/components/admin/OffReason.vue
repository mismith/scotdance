<script setup lang="ts">
import { CornerDownRight } from '@lucide/vue'

// Why a greyed-out row can't be used, on its second line. The arrow marks it as
// a reason, not more about the row. It wraps: half a reason is no use. The row
// fades around it: `off-row` in style.css.
</script>

<template>
  <span class="off-reason text-muted-foreground flex min-w-0 gap-1 text-sm font-normal">
    <CornerDownRight class="mt-1 size-3 shrink-0" :stroke-width="2.25" aria-hidden="true" />
    <span class="min-w-0"><slot /></span>
  </span>
</template>
