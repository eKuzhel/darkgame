<script setup>
import { FIGHTERS } from '../fighters';
import GEmblem from './GEmblem.vue';
</script>

<template>
  <div class="g-orbit" aria-hidden="true">
    <div class="g-orbit__sun" />
    <div class="g-orbit__ring">
      <span
        v-for="(fighter, index) in FIGHTERS"
        :key="fighter.slug"
        class="g-orbit__item"
        :style="{ '--angle': `${index * 30}deg` }">
        <span class="g-orbit__spin">
          <GEmblem :slug="fighter.slug" :stroke="2.2" />
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped lang="scss">
// Затмение — финальный босс, вокруг него двенадцать знаков. Размер задаёт родитель через font-size.
.g-orbit {
  @import '@/styles/new/utils';

  --radius: #{em(168)};
  --turn: 180s;

  position: relative;
  width: em(376);
  height: em(376);

  &__sun {
    position: absolute;
    inset: em(48);
    border-radius: 50%;
    background: radial-gradient(circle at 50% 108%, #1d1d1d, $color-black 46%);
    box-shadow:
      0 0 em(1.5) rgba($color-white, 0.95),
      0 0 em(14) rgba($color-white, 0.55),
      em(3) em(-5) em(54) rgba($color-white, 0.42),
      em(8) em(-14) em(150) rgba($color-white, 0.22);
    animation: g-orbit-breathe 9s ease-in-out infinite;
  }

  &__ring {
    position: absolute;
    inset: 0;
    animation: g-orbit-turn var(--turn) linear infinite;
  }

  &__item {
    position: absolute;
    top: 50%;
    left: 50%;
    width: em(32);
    height: em(32);
    margin: em(-16);
    transform: rotate(var(--angle)) translateY(calc(var(--radius) * -1))
      rotate(calc(var(--angle) * -1));
  }

  // знаки остаются вертикальными, пока кольцо вращается
  &__spin {
    display: block;
    font-size: em(32);
    color: rgba($color-white, 0.86);
    animation: g-orbit-turn var(--turn) linear infinite reverse;
  }
}

@keyframes g-orbit-turn {
  to {
    transform: rotate(1turn);
  }
}

@keyframes g-orbit-breathe {
  50% {
    opacity: 0.86;
  }
}
</style>
