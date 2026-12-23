<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { stepGameFight } from '@/api/game';
import { useGameStore } from '@/stores/game';
import { getItem, setItem } from '@/utils/storage';
import { getControls, useTouch } from '../controls';
import { loadSession } from '../engine';
import { noteFightStart } from '../savedFights';
import { BOSS_LEVEL, getFighter } from '../fighters';
import { formatClock } from '../format';
import GButton from './GButton.vue';
import GControls from './GControls.vue';
import GDialog from './GDialog.vue';
import GEmblem from './GEmblem.vue';
import GHud from './GHud.vue';
import GVersus from './GVersus.vue';

const props = defineProps({
  // { player, opponent, level } известны сразу, fight приходит с сервера
  matchup: {
    type: Object,
    required: true,
  },

  fight: {
    type: Object,
    default: null,
  },

  audio: {
    type: Object,
    default: null,
  },

  muted: {
    type: Boolean,
    default: false,
  },

  // итог уже на экране: бой остаётся фоном без управления
  finished: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits([
  'end',
  'expired',
  'failed',
  'leave',
  'refused',
  'surrender',
  'toggle-sound',
]);

const HINTS_KEY = 'game-legends:hints';
const HINT_SECONDS = 6;
const VERSUS_MS = 1700;
const CALL_MS = 900;
const ENGINE_SHARE = 0.2;
const START_SHARE = 0.3;
// размер моделей сервер сообщает не всегда (сжатие на лету): полоса подползает к этой доле сама
const CREEP_SHARE = 0.9;
const CREEP_STEP = 0.02;
const SLOW_MS = 10000;
// когда на паузе пора показать, сколько осталось до закрытия боя, секунды
const LAST_CALL = 300;
const TICK_MS = 250;

const canvas = ref(null);
const stick = ref(null);
const base = ref(null);
const knob = ref(null);
const attack = ref(null);
const block = ref(null);
const special = ref(null);
const resumeButton = ref(null);

const hud = shallowRef(null);
const progress = ref(0.05);
const versus = ref(true);
const asking = ref(false);
const callText = ref('');
// надпись посреди боя: мельче и над головами
const isNote = ref(false);
const withHints = ref(!getItem(HINTS_KEY));

const touch = useTouch();
const store = useGameStore();
const isStarted = ref(false);
const isSlow = ref(false);
// секунд до того, как сервер закроет бой; считаем только на паузе
const left = ref(Infinity);

let session = null;
let destroyed = false;
let ended = false;
let callTimer = null;
let ticker = null;
const shownAt = Date.now();

const me = computed(() => getFighter(props.matchup.player));
const paused = computed(() => Boolean(hud.value?.paused) && !props.finished);
const countdown = computed(() => hud.value?.countdown || 0);
const energy = computed(() => hud.value?.player.energy || 0);

// подсказки идут по таймеру раунда, поэтому на паузе стоят вместе с боем
const hint = computed(() => {
  if (!withHints.value || hud.value?.phase !== 'fight' || hud.value.round > 1) return null;
  const index = Math.floor((60 - hud.value.timer) / HINT_SECONDS);

  return getControls(touch.value)[index] || null;
});

function call(text, ms = CALL_MS, note = false) {
  clearTimeout(callTimer);
  callText.value = text;
  isNote.value = note;
  if (ms) {
    callTimer = setTimeout(() => {
      callText.value = '';
    }, ms);
  }
}

watch(
  () => hud.value?.phase,
  (phase, before) => {
    if (phase === 'intro' && hud.value.round > 1) call(`Раунд ${hud.value.round}`, 1100);
    if (phase === 'fight') call('Бой');
    if (phase === 'roundEnd') call(hud.value.timer ? 'Нокаут' : 'Время', 1500);
    if (phase === 'over' && before === 'fight') call(hud.value.timer ? 'Нокаут' : 'Время', 1500);
  },
);

watch(
  paused,
  (isPaused) => {
    if (isPaused) resumeButton.value?.$el.focus();
  },
  { flush: 'post' },
);

watch(
  () => hud.value?.opponent.phase2,
  (isPhase2) => {
    if (isPhase2) call('Она злится', 1000, true);
  },
);

async function start(fight) {
  progress.value = Math.max(progress.value, START_SHARE);
  try {
    const { createSession } = await loadSession();
    if (destroyed) return;
    session = createSession({
      canvas: canvas.value,
      fight,
      audio: props.audio || undefined,
      quality: 'auto',
      controls: touch.value
        ? {
            stick: stick.value,
            base: base.value,
            knob: knob.value,
            attack: attack.value,
            block: block.value,
            special: special.value,
          }
        : undefined,
      onProgress: (value) => {
        const share = START_SHARE + (1 - START_SHARE) * Math.min(1, value || 0);
        progress.value = Math.max(progress.value, share);
      },
      onHud: (value) => {
        hud.value = value;
      },
      onStep: (chunk) => stepGameFight({ fightId: fight.id, ...chunk }),
      onFail: (error) => emit('refused', error),
      onEnd: (result) => {
        ended = true;
        emit('end', result);
        setItem(HINTS_KEY, '1');
      },
    });
    await session.start();
  } catch (error) {
    console.log(error);
    // итог уже отдан: без бойцов на фоне можно обойтись
    if (!destroyed && !ended) emit('failed', error);
    return;
  }
  if (destroyed) return;
  noteFightStart(fight.id);
  isStarted.value = true;
  progress.value = 1;
  // вступление бойцов длится 1,8 с: экран «друг против друга» успевает его не перекрыть
  setTimeout(
    () => {
      versus.value = false;
    },
    Math.min(700, Math.max(0, VERSUS_MS - (Date.now() - shownAt))),
  );
}

function pause() {
  session?.pause();
}

function resume() {
  asking.value = false;
  session?.resume();
}

function surrender() {
  asking.value = false;
  emit('surrender', session?.surrender());
}

/** Раз в четверть секунды: полоса загрузки, а на паузе срок боя. */
function tick() {
  if (!isStarted.value) {
    progress.value += Math.max(0, CREEP_SHARE - progress.value) * CREEP_STEP;
    isSlow.value = Date.now() - shownAt > SLOW_MS;
    return;
  }
  if (!paused.value) return;
  left.value = props.fight.expiresAt - store.serverNow();
  // сервер закрывает бой, когда срок уже прошёл, а не в ту же секунду
  if (left.value < -1) emit('expired');
}

function onKeydown(event) {
  if (event.code !== 'Escape' && event.code !== 'KeyP') return;
  if (props.finished || asking.value || !hud.value) return;
  event.preventDefault();
  if (paused.value) resume();
  else pause();
}

watch(
  () => props.fight,
  (fight) => {
    if (fight && !session) start(fight);
  },
);

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  ticker = setInterval(tick, TICK_MS);
  loadSession()
    .then(() => {
      progress.value = Math.max(progress.value, ENGINE_SHARE);
    })
    .catch(() => {});
  if (props.fight) start(props.fight);
});

onBeforeUnmount(() => {
  destroyed = true;
  clearTimeout(callTimer);
  clearInterval(ticker);
  window.removeEventListener('keydown', onKeydown);
  session?.destroy();
  session = null;
});

defineExpose({ pause, isLoading: () => !isStarted.value });
</script>

<template>
  <div
    class="g-fight"
    :class="{
      'g-fight--touch': touch,
      'g-fight--paused': paused,
      'g-fight--finished': finished,
    }">
    <canvas ref="canvas" class="g-fight__canvas" aria-label="Арена боя" role="img" />

    <template v-if="!finished">
      <GHud
        :hud="hud"
        :player="matchup.player"
        :opponent="matchup.opponent"
        :level="matchup.level"
        :quiet="isNote && Boolean(callText)"
        @pause="pause" />

      <div v-show="touch" class="g-fight__controls" :style="{ '--accent': me.accent }">
        <div ref="stick" class="g-fight__stick">
          <div ref="base" class="g-fight__base">
            <svg class="g-fight__arrows" viewBox="0 0 120 120" aria-hidden="true">
              <path d="M22 50L12 60l10 10M98 50l10 10-10 10M50 22l10-10 10 10" />
            </svg>
            <div ref="knob" class="g-fight__knob" />
          </div>
        </div>
        <button
          ref="special"
          class="g-fight__btn g-fight__btn--special"
          type="button"
          tabindex="-1">
          <span class="g-fight__ring" :style="{ '--energy': `${energy}%` }" />
          <GEmblem class="g-fight__special-mark" :slug="matchup.player" :stroke="2.4" />
          <span class="g-fight__btn-text">Спец</span>
        </button>
        <button ref="block" class="g-fight__btn g-fight__btn--block" type="button" tabindex="-1">
          Блок
        </button>
        <button ref="attack" class="g-fight__btn g-fight__btn--attack" type="button" tabindex="-1">
          Удар
        </button>
      </div>

      <transition name="g-fight-hint" mode="out-in">
        <p v-if="hint && !paused" :key="hint.title" class="g-fight__hint">
          <kbd v-for="key in touch ? [] : hint.keys" :key="key" class="g-fight__key">{{ key }}</kbd>
          <span
            ><b>{{ hint.title }}.</b> {{ hint.short || hint.text }}</span
          >
        </p>
      </transition>

      <p v-if="countdown" :key="countdown" class="g-fight__call g-fight__call--count" role="status">
        {{ countdown }}
      </p>
      <p
        v-else-if="callText && !paused"
        :key="callText"
        class="g-fight__call"
        :class="{ 'g-fight__call--note': isNote }"
        role="status">
        {{ callText }}
      </p>

      <!-- на время боя ввод гасит прокрутку страницы; паузе на низком экране она нужна -->
      <div
        v-if="paused"
        class="g-fight__pause"
        role="dialog"
        aria-modal="true"
        aria-label="Пауза"
        @touchmove.stop>
        <h2 class="g-fight__pause-title">Пауза</h2>
        <p v-if="hud.blind" class="g-fight__pause-left">
          Браузер отключил графику. Если картинка не вернётся сама, обнови страницу.
        </p>
        <p v-if="hud.offline" class="g-fight__pause-left">
          Нет связи с сервером, поэтому бой остановлен. Проверь интернет и нажми «Продолжить».
        </p>
        <p v-if="left < LAST_CALL" class="g-fight__pause-left">
          Бой закроется поражением через {{ formatClock(left) }}
        </p>
        <GButton ref="resumeButton" class="g-fight__pause-button" @click="resume"
          >Продолжить</GButton
        >
        <GButton class="g-fight__pause-button" variant="outline" @click="$emit('toggle-sound')">
          {{ muted ? 'Включить звук' : 'Выключить звук' }}
        </GButton>
        <GButton class="g-fight__pause-button" variant="text" @click="asking = true">
          Сдаться
        </GButton>
        <GControls class="g-fight__pause-controls" />
      </div>
    </template>

    <transition name="g-fight-versus">
      <GVersus
        v-if="versus && !finished"
        :player="matchup.player"
        :opponent="matchup.opponent"
        :level="matchup.level"
        :progress="progress"
        :slow="isSlow && !isStarted"
        @leave="$emit('leave')" />
    </transition>

    <GDialog
      :open="asking"
      title="Сдаться?"
      :text="
        matchup.level === BOSS_LEVEL
          ? 'Бой с боссом засчитается как поражение, жизнь не вернётся. Забег продолжится с этого же боя.'
          : 'Бой засчитается как поражение, жизнь не вернётся. Забег продолжится с этого же боя.'
      "
      @close="asking = false">
      <GButton wide @click="resume">Драться дальше</GButton>
      <GButton variant="outline" wide @click="surrender">Сдаться</GButton>
    </GDialog>
  </div>
</template>

<style scoped lang="scss">
.g-fight {
  @import '@/styles/new/utils';

  --btn-a: clamp(80px, 23vmin, 116px);
  --btn-b: clamp(62px, 18vmin, 90px);
  --pad-b: calc(18px + env(safe-area-inset-bottom));
  --pad-r: calc(16px + env(safe-area-inset-right));
  --stick: 120px;
  --stick-x: calc(92px + env(safe-area-inset-left));
  --stick-y: calc(92px + env(safe-area-inset-bottom));
  --btn-font: 14px;

  position: fixed;
  inset: 0;
  z-index: 20;
  overflow: hidden;
  background-color: $color-black;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: none;
  overscroll-behavior: none;

  // планшет держат за бока, и в самый угол большой палец не достаёт: управление крупнее и выше
  @media (min-width: 700px) and (min-height: 600px) {
    --btn-a: 134px;
    --btn-b: 102px;
    --pad-b: calc(60px + env(safe-area-inset-bottom));
    --pad-r: calc(28px + env(safe-area-inset-right));
    --stick: 156px;
    --stick-x: calc(122px + env(safe-area-inset-left));
    --stick-y: calc(146px + env(safe-area-inset-bottom));
    --btn-font: 17px;
  }

  &__canvas {
    position: absolute;
    top: 0;
    left: 0;
    display: block;
    width: 100%;
    height: 100%;
    outline: none;
  }

  // в портрете бойцы во весь рост: арена ниже полосок здоровья, кнопки под ней
  @include media-portrait {
    --hud: calc(#{em(56)} + env(safe-area-inset-top));

    &__canvas {
      top: var(--hud);
      height: calc(100% - var(--hud));
      mask-image: linear-gradient(transparent, $color-black 12%);
    }

    &--touch &__canvas {
      height: calc(100% - var(--hud) - var(--btn-a) - var(--btn-b) - var(--pad-b));
      mask-image: linear-gradient(transparent, $color-black 12%, $color-black 86%, transparent);
    }

    // полосок здоровья уже нет: победитель занимает и верх экрана
    &--finished &__canvas,
    &--touch#{&}--finished &__canvas {
      top: 0;
      height: calc(100% - var(--btn-a) - var(--btn-b));
      mask-image: linear-gradient($color-black 86%, transparent);
    }
  }

  &__controls {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
  }

  // на паузе кнопки просвечивали под меню и управлением
  &--paused &__controls {
    visibility: hidden;
  }

  &__stick {
    position: absolute;
    bottom: 0;
    left: 0;
    width: 48%;
    height: 62%;
    pointer-events: auto;

    @include media-portrait {
      height: 44%;
    }
  }

  &__base {
    position: absolute;
    top: calc(100% - var(--stick-y));
    left: var(--stick-x);
    width: var(--stick);
    height: var(--stick);
    margin: calc(var(--stick) / -2) 0 0 calc(var(--stick) / -2);
    border: 1px solid rgba($color-white, 0.3);
    border-radius: 50%;
    background: radial-gradient(circle, rgba($color-white, 0.1), rgba($color-black, 0.35) 72%);
    opacity: 0.75;
    pointer-events: none;
  }

  &__stick[data-active] &__base {
    opacity: 1;
  }

  &__arrows {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: rgba($color-white, 0.65);
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  &__knob {
    position: absolute;
    top: 50%;
    left: 50%;
    width: calc(var(--stick) * 0.43);
    height: calc(var(--stick) * 0.43);
    margin: calc(var(--stick) * -0.215);
    border-radius: 50%;
    background-color: rgba($color-white, 0.88);
    box-shadow: 0 0 20px rgba($color-white, 0.4);
  }

  &__btn {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0;
    border: 1.5px solid rgba($color-white, 0.55);
    border-radius: 50%;
    background-color: rgba(10, 10, 12, 0.6);
    color: $color-white;
    font-family: $font-family-uni-sans-name;
    font-size: var(--btn-font);
    font-weight: 700;
    line-height: 1;
    text-transform: uppercase;
    cursor: pointer;
    pointer-events: auto;
    transition: transform 60ms ease;

    &[data-pressed] {
      background-color: rgba($color-white, 0.35);
      transform: scale(0.93);
    }

    &--attack {
      right: var(--pad-r);
      bottom: var(--pad-b);
      width: var(--btn-a);
      height: var(--btn-a);
      border-color: $color-white;
      background-color: rgba($color-white, 0.92);
      color: $color-black;
      font-size: calc(var(--btn-font) * 1.2);

      &[data-pressed] {
        background-color: $color-white;
        box-shadow: 0 0 26px rgba($color-white, 0.7);
      }
    }

    &--block {
      right: calc(var(--pad-r) + var(--btn-a) + 12px);
      bottom: var(--pad-b);
      width: var(--btn-b);
      height: var(--btn-b);
    }

    &--special {
      right: calc(var(--pad-r) + 2px);
      bottom: calc(var(--pad-b) + var(--btn-a) + 14px);
      flex-direction: column;
      gap: 3px;
      width: var(--btn-b);
      height: var(--btn-b);
      border-color: transparent;
      color: rgba($color-white, 0.6);

      &[data-ready] {
        color: $color-white;
        box-shadow: 0 0 24px var(--accent);
      }
    }
  }

  &__btn-text {
    font-size: calc(var(--btn-font) * 0.8);
  }

  &__special-mark {
    font-size: calc(var(--btn-b) * 0.4);
  }

  &__ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: conic-gradient(var(--accent) var(--energy), rgba($color-white, 0.22) 0);
    mask: radial-gradient(
      farthest-side,
      transparent calc(100% - 4px),
      $color-black calc(100% - 3px)
    );
  }

  &__hint {
    position: absolute;
    bottom: calc(var(--pad-b) + var(--btn-a) + var(--btn-b) + 26px);
    left: 50%;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: em(10);
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100% - #{em(32)});
    margin: 0;
    padding: em(10) em(16);
    border-radius: em(14);
    background-color: rgba($color-black, 0.72);
    font-family: $font-family-circe-name;
    font-size: em(16);
    line-height: 1.25;
    pointer-events: none;
    transform: translateX(-50%);

    @include media-landscape {
      bottom: calc(#{em(6)} + env(safe-area-inset-bottom));
      max-width: 40%;
      padding: em(6) em(14);
      text-wrap: balance;
    }
  }

  // планшет стоя: подсказка между стиком и «Спецем», а не на ногах бойцов
  @media (orientation: portrait) and (min-width: 700px) and (min-height: 600px) {
    &--touch &__hint {
      bottom: calc(var(--pad-b) + var(--btn-a) + 40px);
      max-width: 54%;
      text-wrap: balance;
    }
  }

  &:not(.g-fight--touch) &__hint {
    bottom: em(28);
    max-width: calc(100% - #{em(32)});
  }

  &__key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: 1.9em;
    height: 1.9em;
    padding: 0 0.4em;
    border: 1px solid rgba($color-white, 0.6);
    border-radius: 0.4em;
    font-family: $font-family-uni-sans-name;
    font-weight: 700;
    line-height: 1;
  }

  &__call {
    position: absolute;
    top: 34%;
    right: 0;
    left: 0;
    z-index: 4;
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(64);
    font-weight: 900;
    line-height: 0.95;
    text-align: center;
    text-transform: uppercase;
    text-shadow:
      0 0 0.12em rgba($color-white, 0.9),
      0 0 0.6em rgba($color-white, 0.5);
    text-wrap: balance;
    pointer-events: none;
    animation: g-fight-call 0.35s cubic-bezier(0.22, 1, 0.36, 1);

    @include media-landscape {
      font-size: em(84);
    }

    &--count {
      font-size: em(120);
    }

    &--note {
      // отступ считается от кегля самой надписи: это место сразу под полосками
      top: calc(#{em(56)} + env(safe-area-inset-top));
      font-size: em(34);
      // под надписью белая вспышка второй фазы
      text-shadow:
        0 0 0.1em rgba($color-black, 0.9),
        0 0 0.4em rgba($color-black, 0.85),
        0 0 0.9em rgba($color-black, 0.7);

      @include media-landscape {
        top: calc(#{em(38)} + env(safe-area-inset-top));
        font-size: em(44);
      }
    }
  }

  &__pause {
    position: absolute;
    inset: 0;
    z-index: 6;
    display: flex;
    flex-direction: column;
    gap: em(10);
    align-items: center;
    padding: calc(#{em(16)} + env(safe-area-inset-top)) em(16)
      calc(#{em(16)} + env(safe-area-inset-bottom));
    overflow-y: auto;
    background-color: rgba($color-black, 0.78);
    touch-action: manipulation;

    // по центру, а если не влезло — с начала и с прокруткой: justify-content обрезал бы верх
    &::before,
    &::after {
      content: '';
      margin: auto;
    }

    > * {
      flex-shrink: 0;
    }
  }

  &__pause-title {
    margin: 0 0 em(14);
    font-family: $font-family-uni-sans-name;
    font-size: em(48);
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;
  }

  &__pause-button {
    width: em(280);
  }

  &__pause-left {
    max-width: em(420);
    margin: 0 0 em(8);

    @include typography(c-16-400);

    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  &__pause-controls {
    width: em(340);
    max-width: 100%;
    margin-top: em(16);

    // невысокий телефон: важнее кнопки, управление есть на главном экране игры
    @media (orientation: portrait) and (max-height: 600px) {
      display: none;
    }
  }

  // телефон боком: кнопки слева, управление справа, прокрутки нет
  @media (orientation: landscape) and (max-height: 500px) {
    &__pause {
      display: grid;
      grid-template-columns: auto em(360);
      gap: em(8) em(40);
      align-content: center;
      align-content: safe center;
      justify-content: center;
      justify-content: safe center;

      &::before,
      &::after {
        content: none;
      }
    }

    &__pause-title {
      margin: 0 0 em(4);
      font-size: em(34);
      text-align: center;
    }

    // длинный текст переносится, а не раздвигает колонку кнопок
    &__pause-left {
      width: 0;
      min-width: 100%;
    }

    &__pause-controls {
      grid-row: 1 / span 5;
      grid-column: 2;
      align-self: center;
      margin: 0;
    }
  }
}

.g-fight-versus-leave-active {
  transition:
    opacity 0.35s ease,
    transform 0.35s ease;
}

.g-fight-versus-leave-to {
  opacity: 0;
  transform: scale(1.08);
}

.g-fight-hint-enter-active,
.g-fight-hint-leave-active {
  transition: opacity 0.25s ease;
}

.g-fight-hint-enter-from,
.g-fight-hint-leave-to {
  opacity: 0;
}

@keyframes g-fight-call {
  from {
    opacity: 0;
    transform: scale(1.7);
  }
}
</style>
