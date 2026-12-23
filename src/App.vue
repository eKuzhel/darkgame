<script setup>
import Game from '@/views/game/Index.vue';
</script>

<template>
  <div class="app">
    <Game />
  </div>
</template>

<style scoped lang="scss">
.app {
  @import '@/styles/new/utils';

  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
  background-color: $color-black;
  color: $color-white;

  // Корень считается от 1920 в альбоме и от 393 в портрете: на телефоне, повёрнутом
  // боком, это 6 px, на портретном планшете 31 px. Игра держит кегль в читаемых пределах.
  @include media-portrait {
    font-size: min(1rem, 21px);
  }

  @include media-landscape {
    font-size: max(1rem, 13.5px, min(1.1vw, 1.75vh));
  }

  // планшет боком держат ближе монитора, но дальше телефона: текст крупнее
  @media (orientation: landscape) and (min-height: 600px) and (pointer: coarse) {
    font-size: clamp(14px, min(1.5vw, 2.3vh), 20px);
  }
}
</style>
