<script setup lang="ts">
import { useButtonAction, type ButtonAction } from '@/lib/buttonAction'
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { LoaderCircle } from '@lucide/vue'

// One button, one shape: a capsule. One `primary` per view; the rest are
// `tonal` (blue-tinted), `secondary` (paper), `plain` (text only) or
// `destructive`. Busy keeps the label (so the width holds) and adds a
// spinner; it stays at full strength rather than looking disabled. At very big
// text a long label wraps rather than running off the screen. A `to`
// renders a RouterLink, an `href` a plain link, otherwise a <button>.
const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'tonal' | 'secondary' | 'plain' | 'destructive'
    size?: 'sm' | 'md' | 'lg'
    /** Fill the row. */
    block?: boolean
    to?: RouteLocationRaw
    href?: string
    type?: 'button' | 'submit' | 'reset'
    onClick?: ButtonAction | ButtonAction[]
    busy?: boolean
    disabled?: boolean
    /** Replace the default router navigation. */
    replace?: boolean
  }>(),
  { variant: 'secondary', size: 'md', type: 'button', onClick: undefined, to: undefined, href: undefined },
)

const SIZE = {
  // 36px to the eye, 44px to the finger.
  sm: 'relative min-h-9 gap-1.5 px-3.5 text-callout [&_svg]:size-4 after:absolute after:-inset-1',
  md: 'min-h-11 gap-1.5 px-4 text-callout [&_svg]:size-4',
  lg: 'min-h-12 gap-2 px-6 text-base [&_svg]:size-5',
}
const VARIANT = {
  primary: 'bg-primary-fill text-primary-foreground press-fill proximity shadow-[0_1px_2px_rgb(10_40_90/0.22)]',
  tonal: 'bg-blue-paper text-primary press',
  secondary: 'button-fill text-foreground press',
  plain: 'text-primary press-row',
  destructive: 'bg-destructive-fill text-destructive-foreground press-fill',
}

const action = useButtonAction(props)
const inactive = action.disabled
const classes = computed(() => [
  // High contrast drops fills and shadows: an edge keeps it a button.
  'inline-flex max-w-full shrink-0 items-center justify-center rounded-full font-semibold select-none forced-colors:border',
  'disabled:opacity-(--disabled-opacity) [&[aria-disabled]:not([aria-busy])]:opacity-(--disabled-opacity) aria-disabled:pointer-events-none',
  SIZE[props.size],
  VARIANT[props.variant],
  props.block && 'w-full',
])
</script>

<template>
  <RouterLink
    v-if="to"
    v-proximity="variant === 'primary'"
    :to="to"
    :replace="replace"
    :class="classes"
    :aria-disabled="inactive || undefined"
    :tabindex="inactive ? -1 : undefined"
    @click.capture="action.guard"
    @click="action.click"
  >
    <slot />
  </RouterLink>
  <a
    v-else-if="href"
    v-proximity="variant === 'primary'"
    :href="href"
    :class="classes"
    :aria-disabled="inactive || undefined"
    @click.capture="action.guard"
    @click="action.click"
  >
    <slot />
  </a>
  <button
    v-else
    v-proximity="variant === 'primary'"
    :type="type"
    :disabled="inactive"
    :aria-busy="action.busy.value || undefined"
    :aria-disabled="action.busy.value || undefined"
    :class="classes"
    @click="action.click"
  >
    <LoaderCircle v-if="action.busy.value" class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
    <slot v-if="!action.busy.value" />
    <span v-else class="contents" :class="{ '[&>svg]:hidden': action.busy.value }"><slot /></span>
  </button>
</template>
