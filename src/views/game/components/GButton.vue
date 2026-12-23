<script setup>
defineProps({
  variant: {
    type: String,
    default: 'light',
    validator: (value) => ['light', 'outline', 'text'].includes(value),
  },

  disabled: {
    type: Boolean,
    default: false,
  },

  loading: {
    type: Boolean,
    default: false,
  },

  submit: {
    type: Boolean,
    default: false,
  },

  wide: {
    type: Boolean,
    default: false,
  },
});
</script>

<template>
  <button
    class="g-button"
    :type="submit ? 'submit' : 'button'"
    :disabled="disabled || loading"
    :aria-busy="loading"
    :class="[
      `g-button--${variant}`,
      { 'g-button--wide': wide, 'g-button--loading': loading, 'g-button--off': disabled },
    ]">
    <span class="g-button__label"><slot /></span>
    <span v-if="loading" class="g-button__loader" aria-hidden="true" />
  </button>
</template>

<style scoped lang="scss">
.g-button {
  @import '@/styles/new/utils';

  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: em(180);
  min-height: max(#{em(56)}, 44px);
  margin: 0;
  padding: em(10) em(26);
  border: 1px solid transparent;
  border-radius: em(20);
  background: none;
  color: $color-white;
  font: inherit;
  text-align: center;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    background-color $time-fast ease,
    border-color $time-fast ease,
    box-shadow $time-normal ease,
    transform $time-fast ease;

  &:focus-visible {
    outline: 2px solid $color-white;
    outline-offset: 3px;
  }

  &:active {
    opacity: 1;
    transform: scale(0.98);
  }

  &--light {
    background-color: $color-white;
    color: $color-black;

    @include hover {
      box-shadow: 0 0 em(28) rgba($color-white, 0.45);
    }
  }

  &--outline {
    border-color: rgba($color-white, 0.45);

    @include hover {
      border-color: $color-white;
    }
  }

  &--text {
    min-width: 0;
    padding: em(10) em(14);
    color: rgba($color-white, 0.7);

    @include hover {
      color: $color-white;
    }
  }

  &--wide {
    width: 100%;
  }

  &--off {
    opacity: 0.4;
    cursor: default;
  }

  &__label {
    @include typography(bv-h4);
  }

  &--loading &__label {
    opacity: 0;
  }

  &__loader {
    position: absolute;
    top: 50%;
    left: 50%;
    width: em(22);
    height: em(22);
    margin: em(-11) 0 0 em(-11);
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: g-button-spin 0.8s linear infinite;
  }
}

@keyframes g-button-spin {
  to {
    transform: rotate(1turn);
  }
}
</style>
