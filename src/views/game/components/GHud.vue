<script setup>
import { computed } from 'vue';
import { BOSS_LEVEL, getFighter } from '../fighters';
import GEmblem from './GEmblem.vue';

const props = defineProps({
  // снимок из session.onHud, null до начала боя
  hud: {
    type: Object,
    default: null,
  },

  player: {
    type: String,
    required: true,
  },

  opponent: {
    type: String,
    required: true,
  },

  level: {
    type: Number,
    default: 1,
  },

  // под полосками висит надпись боя: на узком экране счётчик серии уступает ей место
  quiet: {
    type: Boolean,
    default: false,
  },
});

defineEmits(['pause']);

const LOW_TIME = 10;
const MIN_COMBO = 2;

const share = (value, max) => Math.max(0, Math.min(1, max ? value / max : 0));

const sides = computed(() =>
  ['player', 'opponent'].map((key, index) => {
    const fighter = getFighter(props[key]);
    const data = props.hud?.[key];
    const hp = data ? share(data.hp, data.hpMax) : 1;

    return {
      key,
      fighter,
      hp,
      percent: Math.ceil(hp * 100),
      energy: share(data?.energy || 0, 100),
      guard: data ? share(data.guard, 100) : 1,
      combo: data?.combo || 0,
      wins: props.hud?.wins?.[index] || 0,
    };
  }),
);

const isBoss = computed(() => props.level === BOSS_LEVEL);
const timer = computed(() => props.hud?.timer ?? 60);
const isLowTime = computed(() => props.hud?.phase === 'fight' && timer.value <= LOW_TIME);
</script>

<template>
  <div class="g-hud" :class="{ 'g-hud--boss': isBoss, 'g-hud--quiet': quiet }">
    <div
      v-for="side in sides"
      :key="side.key"
      class="g-hud__side"
      :class="`g-hud__side--${side.key}`"
      :style="{ '--accent': side.fighter.accent }">
      <div class="g-hud__who">
        <GEmblem class="g-hud__emblem" :slug="side.fighter.slug" :stroke="2.6" />
        <span class="g-hud__name">{{ side.fighter.name }}</span>
      </div>
      <div
        class="g-hud__hp"
        role="meter"
        :aria-label="`Здоровье, ${side.fighter.name}`"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="side.percent">
        <span class="g-hud__lag" :style="{ transform: `scaleX(${side.hp})` }" />
        <span
          class="g-hud__fill"
          :class="{ 'g-hud__fill--low': side.hp <= 0.25 }"
          :style="{ transform: `scaleX(${side.hp})` }" />
      </div>
      <div class="g-hud__small">
        <span class="g-hud__energy" :class="{ 'g-hud__energy--full': side.energy >= 1 }">
          <span class="g-hud__energy-fill" :style="{ transform: `scaleX(${side.energy})` }" />
        </span>
        <span class="g-hud__guard" :class="{ 'g-hud__guard--low': side.guard < 0.35 }">
          <span class="g-hud__guard-fill" :style="{ transform: `scaleX(${side.guard})` }" />
        </span>
      </div>
      <div v-if="side.key === 'player'" class="g-hud__labels" aria-hidden="true">
        <span class="g-hud__label g-hud__label--energy">Спец</span>
        <span class="g-hud__label">Блок</span>
      </div>
      <span v-if="isBoss" class="g-hud__pips" :aria-label="`Выиграно раундов: ${side.wins}`">
        <span
          v-for="pip in 2"
          :key="pip"
          class="g-hud__pip"
          :class="{ 'g-hud__pip--on': pip <= side.wins }" />
      </span>
      <transition name="g-hud-combo">
        <p v-if="side.combo >= MIN_COMBO" class="g-hud__combo">
          <span :key="side.combo" class="g-hud__combo-count">{{ side.combo }}</span>
          <span class="g-hud__combo-text">подряд</span>
        </p>
      </transition>
    </div>

    <div class="g-hud__center">
      <span
        class="g-hud__timer"
        :class="{ 'g-hud__timer--low': isLowTime }"
        role="timer"
        aria-label="Секунд до конца раунда"
        >{{ timer }}</span
      >
      <button class="g-hud__pause" type="button" aria-label="Пауза" @click="$emit('pause')">
        <span class="g-hud__pause-icon" />
      </button>
      <span class="g-hud__wait" role="status">{{ hud?.waiting ? 'Ждём связь…' : '' }}</span>
    </div>
  </div>
</template>

<style scoped lang="scss">
.g-hud {
  @import '@/styles/new/utils';

  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  z-index: 3;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: em(10);
  align-items: start;
  padding: calc(#{em(10)} + env(safe-area-inset-top)) calc(#{em(12)} + env(safe-area-inset-right)) 0
    calc(#{em(12)} + env(safe-area-inset-left));
  background: linear-gradient(to bottom, rgba($color-black, 0.7), transparent);
  pointer-events: none;

  @include media-landscape {
    gap: em(16);
    padding-right: calc(#{em(24)} + env(safe-area-inset-right));
    padding-left: calc(#{em(24)} + env(safe-area-inset-left));
  }

  &__side {
    position: relative;
    grid-row: 1;
    min-width: 0;

    &--player {
      grid-column: 1;
    }

    // зеркальная сторона: полоски убывают к центру
    &--opponent {
      grid-column: 3;
    }
  }

  &__who {
    display: flex;
    align-items: center;
    gap: em(6);
    height: em(26);
    margin-bottom: em(5);
  }

  &__side--opponent &__who {
    flex-direction: row-reverse;
  }

  &__emblem {
    font-size: em(22);
    color: var(--accent);
  }

  &__name {
    flex: 1;
    overflow: hidden;
    font-family: $font-family-uni-sans-name;
    font-size: em(13);
    font-weight: 700;
    line-height: 1.05;
    text-transform: uppercase;

    @include text-clamp(2);

    @include media-landscape {
      font-size: em(18);
    }
  }

  &__side--opponent &__name {
    text-align: right;
  }

  // победы в раундах: у центра, под полосками
  &__pips {
    position: absolute;
    top: 100%;
    right: em(4);
    display: flex;
    gap: em(6);
    margin-top: em(8);
  }

  &__side--opponent &__pips {
    right: auto;
    left: em(4);
  }

  &__pip {
    width: em(10);
    height: em(10);
    border: 1.5px solid rgba($color-white, 0.7);
    border-radius: 50%;

    &--on {
      border-color: $color-white;
      background-color: $color-white;
      box-shadow: 0 0 em(8) $color-white;
    }
  }

  &__hp {
    position: relative;
    height: em(16);
    overflow: hidden;
    border: 1px solid rgba($color-white, 0.55);
    border-radius: em(3);
    background-color: rgba(0, 0, 0, 0.65);
    transform: skewX(-14deg);

    @include media-landscape {
      height: em(20);
    }
  }

  &__side--opponent &__hp {
    transform: skewX(14deg);
  }

  &__fill,
  &__lag,
  &__energy-fill,
  &__guard-fill {
    position: absolute;
    inset: 0;
    transform-origin: right;
  }

  &__side--opponent &__fill,
  &__side--opponent &__lag,
  &__side--opponent &__energy-fill,
  &__side--opponent &__guard-fill {
    transform-origin: left;
  }

  &__fill {
    background: linear-gradient(to bottom, $color-white, #cfd3da);
    transition: transform 80ms linear;

    &--low {
      animation: g-hud-low 0.7s ease-in-out infinite alternate;
    }
  }

  // урон уходит с задержкой: видно, сколько сняли серией
  &__lag {
    background-color: var(--accent);
    transition: transform 0.55s ease 0.4s;
  }

  &__small {
    display: flex;
    gap: em(6);
    margin-top: em(6);
    transform: skewX(-14deg);
  }

  &__side--opponent &__small {
    flex-direction: row-reverse;
    transform: skewX(14deg);
  }

  // подписи только у своих шкал: чужие читаются по ним
  &__labels {
    display: flex;
    gap: em(6);
    margin-top: em(4);
  }

  &__label {
    flex: 1;
    font-family: $font-family-circe-name;
    font-size: em(12);
    line-height: 1;
    color: $color-white;
    text-shadow:
      0 0 em(3) $color-black,
      0 0 em(6) $color-black;

    @include media-landscape {
      font-size: em(14);
    }

    &--energy {
      flex: 2;
    }
  }

  &__energy,
  &__guard {
    position: relative;
    height: em(6);
    overflow: hidden;
    border-radius: em(2);
    background-color: rgba($color-white, 0.18);
  }

  &__energy {
    flex: 2;

    &--full {
      overflow: visible;
      box-shadow: 0 0 em(10) var(--accent);
    }
  }

  &__energy-fill {
    border-radius: em(2);
    background-color: var(--accent);
    transform-origin: left;
    transition: transform 120ms linear;
  }

  &__side--opponent &__energy-fill {
    transform-origin: right;
  }

  &__guard {
    flex: 1;
  }

  &__guard-fill {
    background-color: rgba($color-white, 0.65);
    transition: transform 120ms linear;
  }

  &__guard--low &__guard-fill {
    background-color: #ff5a4a;
  }

  &__center {
    position: relative;
    grid-row: 1;
    grid-column: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: em(4);
  }

  &__timer {
    min-width: 1.35em;
    font-family: $font-family-uni-sans-name;
    font-size: em(40);
    font-weight: 900;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    text-align: center;
    text-shadow: 0 0 0.3em rgba($color-white, 0.4);

    &--low {
      animation: g-hud-low 0.5s ease-in-out infinite alternate;
    }
  }

  &__pause {
    display: flex;
    align-items: center;
    justify-content: center;
    width: max(#{em(48)}, 44px);
    height: max(#{em(48)}, 44px);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    cursor: pointer;
    pointer-events: auto;

    &:focus-visible {
      outline: 2px solid $color-white;
    }
  }

  &__pause-icon {
    width: em(16);
    height: em(18);
    border: solid $color-white;
    border-width: 0 em(5);
    filter: drop-shadow(0 0 em(4) $color-black);
  }

  // бой ждёт сервер: строка под паузой, бойцов не закрывает
  &__wait {
    position: absolute;
    top: 100%;
    font-family: $font-family-circe-name;
    font-size: em(14);
    line-height: 1.2;
    white-space: nowrap;
    text-shadow:
      0 0 em(3) $color-black,
      0 0 em(6) $color-black;
  }

  &__combo {
    position: absolute;
    top: 100%;
    left: 0;
    display: flex;
    align-items: baseline;
    gap: em(6);
    margin: em(12) 0 0;
    font-family: $font-family-uni-sans-name;
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;
    text-shadow: 0 0 em(14) var(--accent);
  }

  &__side--opponent &__combo {
    right: 0;
    left: auto;
  }

  &--quiet &__combo {
    @include media-portrait {
      opacity: 0;
    }
  }

  &__combo-count {
    font-size: em(44);
    animation: g-hud-pop 0.18s ease-out;
  }

  &__combo-text {
    font-size: em(15);
  }
}

.g-hud-combo-leave-active {
  transition: opacity 0.4s ease 0.3s;
}

.g-hud-combo-leave-to {
  opacity: 0;
}

@keyframes g-hud-low {
  to {
    opacity: 0.45;
  }
}

@keyframes g-hud-pop {
  from {
    transform: scale(1.5);
  }
}
</style>
