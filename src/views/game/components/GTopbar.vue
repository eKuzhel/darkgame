<script setup>
import logo from '@images/logo.svg';

defineProps({
  back: {
    type: String,
    default: '',
  },

  muted: {
    type: Boolean,
    default: false,
  },

  sound: {
    type: Boolean,
    default: false,
  },

  // ник игрока: нажатие открывает его смену
  name: {
    type: String,
    default: '',
  },
});

defineEmits(['back', 'rename', 'toggle-sound']);
</script>

<template>
  <header class="g-topbar">
    <button v-if="back" class="g-topbar__back" type="button" @click="$emit('back')">
      <svg class="g-topbar__icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      <span class="g-topbar__back-text">{{ back }}</span>
    </button>
    <a v-else class="g-topbar__logo" href="/">
      <img :src="logo" alt="DARKGAME" />
    </a>
    <div class="g-topbar__side">
      <button
        v-if="name"
        class="g-topbar__name"
        type="button"
        :aria-label="`${name}, сменить ник`"
        @click="$emit('rename')">
        <span class="g-topbar__name-text">{{ name }}</span>
        <svg class="g-topbar__icon g-topbar__icon--small" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19Z" />
        </svg>
      </button>
      <button
        v-if="sound"
        class="g-topbar__sound"
        type="button"
        :aria-label="muted ? 'Включить звук' : 'Выключить звук'"
        @click="$emit('toggle-sound')">
        <svg class="g-topbar__icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5Z" />
          <path v-if="muted" d="M16 9.5l5 5M21 9.5l-5 5" />
          <path v-else d="M15.5 9a4.5 4.5 0 0 1 0 6M18.3 6.5a8 8 0 0 1 0 11" />
        </svg>
      </button>
    </div>
  </header>
</template>

<style scoped lang="scss">
.g-topbar {
  @import '@/styles/new/utils';

  position: relative;
  z-index: 3;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: em(12);
  box-sizing: border-box;
  min-height: em(64);
  padding: calc(#{em(8)} + env(safe-area-inset-top)) calc(#{em(16)} + env(safe-area-inset-right))
    em(8) calc(#{em(16)} + env(safe-area-inset-left));

  &__logo {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    height: em(44);
    border-radius: em(8);

    img {
      display: block;
      width: em(140);
      height: auto;
    }
  }

  &__back,
  &__name,
  &__sound {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: max(#{em(44)}, 40px);
    height: max(#{em(44)}, 40px);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: em(12);
    background: none;
    color: $color-white;
    font: inherit;
    cursor: pointer;
  }

  &__back {
    gap: em(6);
    margin-left: em(-8);
    padding: 0 em(10) 0 em(4);
  }

  &__back-text {
    @include typography(bv-tag);
  }

  &__name {
    gap: em(8);
    padding: 0 em(4);
    color: rgba($color-white, 0.7);

    @include hover {
      color: $color-white;
    }
  }

  &__name-text {
    overflow: hidden;

    @include typography(c-16-400);

    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__logo:focus-visible,
  &__back:focus-visible,
  &__name:focus-visible,
  &__sound:focus-visible {
    outline: 2px solid $color-white;
    outline-offset: 2px;
  }

  &__icon {
    width: em(24);
    height: em(24);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;

    &--small {
      flex-shrink: 0;
      width: em(16);
      height: em(16);
    }
  }

  &__side {
    display: flex;
    align-items: center;
    gap: em(12);
  }
}
</style>
