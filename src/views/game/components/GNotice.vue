<script setup>
defineProps({
  title: {
    type: String,
    required: true,
  },

  text: {
    type: String,
    default: '',
  },
});
</script>

<template>
  <section class="g-notice" role="status">
    <div class="g-notice__inner">
      <h1 class="g-notice__title">{{ title }}</h1>
      <p v-if="text" class="g-notice__text">{{ text }}</p>
      <div v-if="$slots.default" class="g-notice__body"><slot /></div>
      <div v-if="$slots.actions" class="g-notice__actions"><slot name="actions" /></div>
    </div>
  </section>
</template>

<style scoped lang="scss">
.g-notice {
  @import '@/styles/new/utils';

  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: em(24) em(20) em(40);
  overflow: hidden;

  // отсвет из-за горизонта, как у затмения на главном экране турнира
  &::before {
    content: '';
    position: absolute;
    top: calc(100% - #{em(90)});
    left: 50%;
    width: em(900);
    height: em(900);
    border-radius: 50%;
    background-color: $color-black;
    box-shadow:
      0 0 em(2) rgba($color-white, 0.9),
      0 em(-6) em(40) rgba($color-white, 0.35),
      0 em(-20) em(140) rgba($color-white, 0.18);
    transform: translateX(-50%);
  }

  &__inner {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    max-width: em(520);
    text-align: center;
  }

  &__title {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(40);
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;
    text-wrap: balance;
  }

  &__text {
    margin: em(16) 0 0;

    @include typography(c-18-400);

    color: rgba($color-white, 0.75);
    text-wrap: balance;
  }

  &__body {
    margin-top: em(32);
  }

  &__actions {
    display: flex;
    flex-direction: column;
    gap: em(10);
    width: 100%;
    max-width: em(320);
    margin-top: em(36);
  }

  // телефон боком: кнопки в ряд, иначе они уезжают под край
  @media (orientation: landscape) and (max-height: 500px) {
    padding-top: 0;
    padding-bottom: em(16);

    &__title {
      font-size: em(34);
    }

    &__text {
      margin-top: em(8);
    }

    &__body {
      margin-top: em(14);
    }

    &__actions {
      flex-direction: row;
      justify-content: center;
      max-width: em(480);
      margin-top: em(18);

      > * {
        flex: 1;
      }
    }
  }
}
</style>
