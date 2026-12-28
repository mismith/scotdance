<script setup lang="ts">
// Words only the demo has (ADR 0022): what a real competition does instead.
// The purple squiggle is the one the demo's strip is ruled off with (DemoNote),
// so it's plain they're the demo talking, and won't be on a real one. Everything written
// for the demo goes in here.
</script>

<template>
  <span class="decoration-demo underline decoration-wavy decoration-1 underline-offset-4 [text-decoration-skip-ink:none]"><span class="sr-only">Demo only: </span><slot /></span>
</template>
