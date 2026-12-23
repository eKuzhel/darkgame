<script setup>
import { computed } from 'vue';
import EMBLEMS from '../emblems';

const props = defineProps({
  slug: {
    type: String,
    required: true,
  },

  stroke: {
    type: Number,
    default: 2,
  },
});

const body = computed(() => EMBLEMS[props.slug] || '');
</script>

<template>
  <!-- eslint-disable vue/no-v-html -->
  <svg
    class="g-emblem"
    viewBox="0 0 64 64"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    :stroke-width="stroke"
    aria-hidden="true"
    v-html="body" />
</template>

<style scoped lang="scss">
.g-emblem {
  display: block;
  flex-shrink: 0;
  width: 1em;
  height: 1em;
  overflow: visible;
}
</style>
