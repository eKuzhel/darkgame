<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '@/stores/game';
import { formatClock } from '../format';

defineProps({
  // только таймер крупно, для экрана «жизни закончились»
  big: {
    type: Boolean,
    default: false,
  },
});

const REFRESH_GAP_MS = 10000;

const store = useGameStore();
const { lives } = storeToRefs(store);
const now = ref(store.serverNow());
let timer = null;
let refreshedAt = 0;

const left = computed(() =>
  lives.value?.nextLifeAt ? Math.max(0, lives.value.nextLifeAt - now.value) : 0,
);

function tick() {
  now.value = store.serverNow();
  // срок вышел: жизнь начисляет сервер, спрашиваем у него, но не чаще раза в 10 секунд
  if (lives.value?.nextLifeAt && left.value <= 0 && Date.now() - refreshedAt > REFRESH_GAP_MS) {
    refreshedAt = Date.now();
    store.loadState();
  }
}

onMounted(() => {
  tick();
  timer = setInterval(tick, 1000);
});

onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div v-if="lives" class="g-lives" :class="{ 'g-lives--big': big }">
    <span v-if="!big" class="g-lives__count">Жизни {{ lives.count }} из {{ lives.max }}</span>
    <span
      class="g-lives__dots"
      role="img"
      :aria-hidden="!big"
      :aria-label="`Жизни: ${lives.count} из ${lives.max}`">
      <span
        v-for="index in lives.max"
        :key="index"
        class="g-lives__dot"
        :class="{ 'g-lives__dot--on': index <= lives.count }" />
    </span>
    <span v-if="lives.nextLifeAt" class="g-lives__timer">
      <span v-if="big" class="g-lives__caption">Следующая жизнь через</span>
      <span class="g-lives__clock" role="timer"
        >{{ big ? '' : '+1 через ' }}{{ formatClock(left) }}</span
      >
    </span>
  </div>
</template>

<style scoped lang="scss">
.g-lives {
  @import '@/styles/new/utils';

  display: flex;
  align-items: center;
  gap: em(10);

  &__dots {
    display: flex;
    gap: em(5);
  }

  // жизнь — вертикальный световой клинок, гаснет, когда потрачена
  &__dot {
    width: em(5);
    height: em(20);
    border-radius: em(3);
    background-color: rgba($color-white, 0.2);
    transform: skewX(-12deg);

    &--on {
      background-color: $color-white;
      box-shadow: 0 0 em(8) rgba($color-white, 0.7);
    }
  }

  &__count {
    font-family: $font-family-circe-name;
    font-size: em(16);
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  &__clock {
    font-family: $font-family-circe-name;
    font-size: em(14);
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    color: rgba($color-white, 0.65);
    white-space: nowrap;
  }

  &--big {
    flex-direction: column;
    gap: em(28);
  }

  &--big &__dot {
    width: em(9);
    height: em(44);
  }

  &--big &__dots {
    gap: em(10);
  }

  &--big &__timer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: em(6);
  }

  &--big &__caption {
    @include typography(c-16-400);

    color: rgba($color-white, 0.65);
  }

  &--big &__clock {
    font-family: $font-family-uni-sans-name;
    font-size: em(64);
    font-weight: 900;
    line-height: 1;
    color: $color-white;
  }
}
</style>
