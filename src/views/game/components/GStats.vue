<script setup>
import { STAT_LABELS } from '../fighters';

defineProps({
  stats: {
    type: Object,
    required: true,
  },
});
</script>

<template>
  <dl class="g-stats">
    <div v-for="[key, label] in STAT_LABELS" :key="key" class="g-stats__row">
      <dt class="g-stats__label">{{ label }}</dt>
      <dd class="g-stats__value">
        <span class="g-stats__hidden">{{ stats[key] }} из 5</span>
        <span
          v-for="step in 5"
          :key="step"
          class="g-stats__step"
          :class="{ 'g-stats__step--on': step <= stats[key] }"
          aria-hidden="true" />
      </dd>
    </div>
  </dl>
</template>

<style scoped lang="scss">
.g-stats {
  @import '@/styles/new/utils';

  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: em(14) em(24);
  margin: 0;

  &__label {
    margin: 0 0 em(7);
    font-family: $font-family-circe-name;
    font-size: em(14);
    font-weight: 400;
    line-height: 1.1;
    color: rgba($color-white, 0.65);
  }

  &__value {
    position: relative;
    display: flex;
    gap: em(4);
    margin: 0;
  }

  &__step {
    flex: 1;
    height: em(5);
    border-radius: em(3);
    background-color: rgba($color-white, 0.16);
    transition: background-color $time-normal ease;

    &--on {
      background-color: var(--accent, #{$color-white});
    }
  }

  &__hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
