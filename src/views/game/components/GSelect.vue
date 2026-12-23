<script setup>
import { computed, ref } from 'vue';
import { FIGHTERS, STYLE_LABELS, getFighter } from '../fighters';
import GButton from './GButton.vue';
import GEmblem from './GEmblem.vue';
import GPreview from './GPreview.vue';
import GStats from './GStats.vue';

const props = defineProps({
  initial: {
    type: String,
    default: '',
  },

  pending: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(['choose', 'pick']);

const known = FIGHTERS.some((item) => item.slug === props.initial);
const slug = ref(known ? props.initial : FIGHTERS[0].slug);
const fighter = computed(() => getFighter(slug.value));
const list = ref(null);

function pick(next) {
  if (next === slug.value) return;
  slug.value = next;
  emit('pick', next);
}

const STEPS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

function onKeydown(event) {
  const step = STEPS[event.key];
  if (!step) return;
  event.preventDefault();
  const index = FIGHTERS.findIndex((item) => item.slug === slug.value);
  const next = (index + step + FIGHTERS.length) % FIGHTERS.length;
  pick(FIGHTERS[next].slug);
  list.value?.children[next]?.focus();
}
</script>

<template>
  <main class="g-select" :style="{ '--accent': fighter.accent, '--accent-alt': fighter.accentAlt }">
    <h1 class="g-select__title">Выбери бойца</h1>

    <div class="g-select__stage">
      <div class="g-select__light" />
      <GPreview class="g-select__preview" :slug="slug" />
      <div class="g-select__who" aria-live="polite">
        <h2 class="g-select__name">{{ fighter.name }}</h2>
        <p class="g-select__style">{{ STYLE_LABELS[fighter.style] }}, {{ fighter.weapon }}</p>
      </div>
    </div>

    <div
      ref="list"
      class="g-select__list"
      role="radiogroup"
      tabindex="-1"
      aria-label="Бойцы"
      @keydown="onKeydown">
      <button
        v-for="item in FIGHTERS"
        :key="item.slug"
        class="g-select__card"
        :class="{ 'g-select__card--on': item.slug === slug }"
        :style="{ '--card': item.accent }"
        type="button"
        role="radio"
        :aria-checked="item.slug === slug"
        :aria-label="item.name"
        :tabindex="item.slug === slug ? 0 : -1"
        @click="pick(item.slug)">
        <GEmblem :slug="item.slug" :stroke="1.8" />
      </button>
    </div>

    <div class="g-select__info">
      <GStats :stats="fighter.stats" />
      <h3 class="g-select__special">Спецприём: {{ fighter.specialName }}</h3>
      <p class="g-select__text">{{ fighter.specialText }}</p>
      <p class="g-select__lore">{{ fighter.lore }}</p>
    </div>

    <div class="g-select__action">
      <GButton class="g-select__button" wide :loading="pending" @click="$emit('choose', slug)">
        Начать забег
      </GButton>
    </div>
  </main>
</template>

<style scoped lang="scss">
.g-select {
  @import '@/styles/new/utils';

  display: flex;
  flex: 1;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: em(640);
  margin: 0 auto;
  padding: 0 calc(#{em(16)} + env(safe-area-inset-right)) 0
    calc(#{em(16)} + env(safe-area-inset-left));

  @include media-landscape {
    display: grid;
    grid-template: auto minmax(0, 1fr) auto / minmax(0, 0.9fr) minmax(0, 1.25fr) minmax(0, 1fr);
    grid-template-areas:
      'title stage info'
      'list stage info'
      'list stage action';
    gap: 0 em(28);
    max-width: em(1500);
    padding-bottom: calc(#{em(20)} + env(safe-area-inset-bottom));
  }

  &__title {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(26);
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;

    @include media-landscape {
      grid-area: title;
      align-self: start;
      padding-bottom: em(12);
      font-size: em(36);
    }
  }

  &__stage {
    position: relative;
    height: min(#{em(350)}, 44vh);
    margin: 0 em(-16);

    @include media-landscape {
      grid-area: stage;
      height: auto;
      margin: em(-56) 0 0;
    }
  }

  // свет за спиной: цвет только от бойца
  &__light {
    position: absolute;
    inset: 0;
    background: radial-gradient(
        ellipse 46% 9% at 50% 88%,
        rgba($color-white, 0.22),
        transparent 72%
      ),
      radial-gradient(ellipse 42% 52% at 50% 46%, var(--accent), transparent 72%);
    opacity: 0.42;
    transition: background $time-slow ease;
  }

  &__preview {
    position: absolute;
    inset: 0;
  }

  &__who {
    position: absolute;
    right: em(16);
    bottom: em(8);
    left: em(16);
    pointer-events: none;

    @include media-landscape {
      bottom: em(16);
      text-align: center;
    }
  }

  &__name {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(38);
    font-weight: 900;
    line-height: 0.95;
    text-transform: uppercase;
    text-shadow: 0 0 em(16) $color-black;

    @include media-landscape {
      font-size: em(48);
    }
  }

  &__style {
    margin: em(4) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.8);
    text-shadow: 0 0 em(8) $color-black;
  }

  &__list {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: em(6);
    margin-top: em(12);

    @include media-landscape {
      grid-area: list;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      align-content: end;
      gap: em(8);
      margin-top: 0;
    }
  }

  &__card {
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
    min-height: 44px;
    margin: 0;
    padding: 0;
    border: 1px solid rgba($color-white, 0.16);
    border-radius: em(12);
    background: #0d0d0d;
    color: rgba($color-white, 0.8);
    font: inherit;
    cursor: pointer;
    touch-action: manipulation;
    transition:
      color $time-fast ease,
      border-color $time-fast ease,
      box-shadow $time-normal ease;

    @include hover {
      border-color: var(--card);
      color: $color-white;
    }

    &:focus-visible {
      outline: 2px solid $color-white;
      outline-offset: 2px;
    }

    :deep(.g-emblem) {
      font-size: em(38);

      @include media-landscape {
        font-size: min(#{em(56)}, 9vh);
      }
    }

    &--on {
      border-color: var(--card);
      background: radial-gradient(circle, var(--card), #0d0d0d 135%);
      box-shadow: 0 0 em(18) color-mix(in srgb, var(--card) 55%, transparent);
      color: $color-white;
    }
  }

  &__info {
    margin-top: em(20);

    @include media-landscape {
      grid-area: info;
      align-self: end;
      max-height: 100%;
      margin-top: 0;
      overflow-y: auto;

      @include hide-scrollbar;
    }
  }

  &__lore {
    margin: em(16) 0 0;

    @include typography(c-18-400);

    text-wrap: pretty;
  }

  &__special {
    margin: em(24) 0 0;

    @include typography(bv-h4);
  }

  &__text {
    margin: em(6) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.75);
    text-wrap: pretty;
  }

  &__action {
    position: sticky;
    bottom: 0;
    z-index: 2;
    margin: auto em(-16) 0;
    padding: em(20) em(16) calc(#{em(14)} + env(safe-area-inset-bottom));
    background: linear-gradient(to bottom, transparent, $color-black 32%);

    @include media-landscape {
      position: static;
      grid-area: action;
      margin: 0;
      padding: em(14) 0 0;
      background: none;
    }
  }

  &__button {
    min-height: em(60);
  }

  // телефон боком: имя в одну строку под ногами бойца, кнопка на виду без прокрутки
  @media (orientation: landscape) and (max-height: 500px) {
    padding-bottom: calc(#{em(10)} + env(safe-area-inset-bottom));

    &__title {
      font-size: em(28);
    }

    &__name {
      font-size: em(30);
      white-space: nowrap;
    }

    &__who {
      right: 0;
      bottom: em(6);
      left: 0;
    }

    &__special {
      margin-top: em(14);
    }

    &__lore {
      display: none;
    }

    &__action {
      position: sticky;
      bottom: calc(#{em(10)} + env(safe-area-inset-bottom));
      padding-top: em(10);
    }

    &__button {
      min-height: em(52);
    }
  }
}
</style>
