<script setup>
import { computed } from 'vue';
import { getControls, useTouch } from '../controls';

const touch = useTouch();
const rows = computed(() => getControls(touch.value));
</script>

<template>
  <dl class="g-controls">
    <div v-for="row in rows" :key="row.title" class="g-controls__row">
      <dt class="g-controls__title">
        <template v-if="!touch">
          <kbd v-for="key in row.keys" :key="key" class="g-controls__key">{{ key }}</kbd>
        </template>
        {{ row.title }}
      </dt>
      <dd class="g-controls__text">{{ row.text }}</dd>
    </div>
  </dl>
</template>

<style scoped lang="scss">
.g-controls {
  @import '@/styles/new/utils';

  display: grid;
  gap: em(14);
  margin: 0;
  text-align: left;

  &__title {
    display: flex;
    align-items: center;
    gap: em(6);
    margin: 0;

    @include typography(c-16-400);

    font-weight: 700;
  }

  &__key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: 1.7em;
    height: 1.7em;
    padding: 0 0.4em;
    border: 1px solid rgba($color-white, 0.6);
    border-radius: 0.4em;
    font-family: $font-family-uni-sans-name;
    font-size: em(13);
    font-weight: 700;
    line-height: 1;
  }

  &__text {
    margin: em(2) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.75);
    text-wrap: pretty;
  }
}
</style>
