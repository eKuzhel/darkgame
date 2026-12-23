<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '@/stores/game';
import { BOSS_LEVEL, getFighter } from '../fighters';
import { formatScore, formatTime } from '../format';
import GButton from './GButton.vue';
import GLives from './GLives.vue';

const props = defineProps({
  // { win, level, player, opponent, expiresAt }
  bout: {
    type: Object,
    required: true,
  },

  // 'sending' | 'done' | 'saved' | 'unauthorized' | 'rejected'
  status: {
    type: String,
    required: true,
  },

  // ответ finish-fight: { score, breakdown }
  score: {
    type: Object,
    default: null,
  },

  error: {
    type: String,
    default: '',
  },

  pending: {
    type: Boolean,
    default: false,
  },
});

defineEmits(['next', 'ladder', 'resend', 'new-player', 'new-run']);

// кнопки итога встают туда же, где были кнопки боя: по инерции легко пропустить итог или потратить жизнь
const TAP_GUARD_MS = 800;
const isReady = ref(false);
let readyTimer = null;

onMounted(() => {
  readyTimer = setTimeout(() => {
    isReady.value = true;
  }, TAP_GUARD_MS);
});
onBeforeUnmount(() => clearTimeout(readyTimer));

const store = useGameStore();
const { run, best, livesCount } = storeToRefs(store);

const me = computed(() => getFighter(props.bout.player));
const rival = computed(() => getFighter(props.bout.opponent));
const isDone = computed(() => props.status === 'done');
const isRejected = computed(() => props.status === 'rejected');
const isBossWin = computed(
  () => props.bout.win && props.bout.level === BOSS_LEVEL && !isRejected.value,
);

// забег пройден и место есть, только когда это подтвердил сервер
const title = computed(() => {
  if (!props.bout.win) return 'Поражение';
  if (isRejected.value) return 'Бой не засчитан';

  return isBossWin.value && isDone.value ? 'Турнир пройден' : 'Победа';
});

const lead = computed(() => {
  if (isBossWin.value) {
    const place = isDone.value && best.value?.rank ? ' Имя уже в таблице.' : '';

    return `${me.value.name} гасит сверхновую.${place}`;
  }
  if (props.bout.win && isRejected.value) return '';
  if (props.bout.win) return `${rival.value.name} дальше не идёт.`;

  return `${rival.value.name} ждёт реванша.`;
});

const rows = computed(() => {
  const parts = props.score?.breakdown;
  if (!props.bout.win || !parts) return [];

  return [
    ['Победа', parts.base],
    [`Бой ${props.bout.level} из ${BOSS_LEVEL}`, parts.level],
    ['Остаток здоровья', parts.hp],
    ['Остаток времени', parts.time],
  ];
});

// после этого времени сервер результат уже не примет
const deadline = computed(() => formatTime(props.bout.expiresAt - store.clockShift));
const problem = computed(
  () =>
    ({
      saved: `Связь пропала. Результат сохранён на этом устройстве и уйдёт сам, как только появится сеть. Успеть нужно до ${deadline.value}, иначе засчитается поражение.`,
      unauthorized: `Сервер не узнал это устройство, результат пока не принят. Он сохранён здесь, отправить ещё раз можно до ${deadline.value}. Если назовёшься заново, этот бой не засчитается.`,
      rejected: props.error,
    })[props.status] || '',
);

const livesText = computed(() => {
  if (isDone.value && props.bout.win) return 'Жизнь за этот бой вернулась.';
  if (livesCount.value < 1) return 'Жизни закончились. Реванш откроется, когда появится новая.';

  return isDone.value ? 'Минус одна жизнь.' : '';
});
</script>

<template>
  <section
    class="g-result"
    :class="bout.win ? 'g-result--win' : 'g-result--loss'"
    aria-live="polite">
    <div class="g-result__inner">
      <header class="g-result__head">
        <h1 class="g-result__title">{{ title }}</h1>
        <p v-if="lead" class="g-result__lead">{{ lead }}</p>
      </header>

      <div class="g-result__body">
        <p v-if="status === 'sending'" class="g-result__problem">Считаем баллы</p>

        <dl v-if="rows.length" class="g-result__rows">
          <div v-for="[label, value] in rows" :key="label" class="g-result__row">
            <dt>{{ label }}</dt>
            <dd>{{ formatScore(value) }}</dd>
          </div>
          <div class="g-result__row g-result__row--total">
            <dt>Итого</dt>
            <dd>{{ formatScore(score.score) }}</dd>
          </div>
        </dl>

        <p v-if="problem" class="g-result__problem">{{ problem }}</p>

        <dl v-if="isDone && run" class="g-result__facts">
          <div class="g-result__fact">
            <dt>Забег</dt>
            <dd>{{ formatScore(run.score) }}</dd>
          </div>
          <div v-if="best?.rank" class="g-result__fact">
            <dt>Место</dt>
            <dd>{{ best.rank }}</dd>
          </div>
        </dl>

        <template v-if="(isDone || isRejected) && !isBossWin">
          <GLives class="g-result__lives" />
          <p v-if="livesText" class="g-result__lives-text">{{ livesText }}</p>
        </template>

        <div class="g-result__actions" :class="{ 'g-result__actions--locked': !isReady }">
          <template v-if="status === 'saved' || status === 'unauthorized'">
            <GButton wide :loading="pending" @click="$emit('resend')">Отправить ещё раз</GButton>
            <GButton
              v-if="status === 'unauthorized'"
              variant="outline"
              wide
              :disabled="pending"
              @click="$emit('new-player')">
              Назваться заново
            </GButton>
          </template>
          <template v-else>
            <GButton v-if="isBossWin" wide :disabled="!isDone" @click="$emit('new-run')">
              Новый забег
            </GButton>
            <GButton
              v-else
              wide
              :disabled="status === 'sending' || livesCount < 1"
              :loading="pending"
              @click="$emit('next')">
              {{ bout.win && !isRejected ? 'Следующий бой' : 'Реванш' }}
            </GButton>
            <GButton
              variant="outline"
              wide
              :disabled="status === 'sending' || pending"
              @click="$emit('ladder')">
              {{ isBossWin ? 'К рейтингу' : 'К карте турнира' }}
            </GButton>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss">
.g-result {
  @import '@/styles/new/utils';

  position: fixed;
  inset: 0;
  z-index: 30;
  overflow-y: auto;
  animation: g-result-in 0.4s ease;

  // за текстом стоит победитель, игрок или соперник: темнеет только низ или половина напротив него
  &::before {
    content: '';
    position: fixed;
    inset: 0;
    background: linear-gradient(
      to bottom,
      transparent 24%,
      rgba($color-black, 0.55) 40%,
      rgba($color-black, 0.88) 52%,
      rgba($color-black, 0.95)
    );

    @include media-landscape {
      background: linear-gradient(to top, rgba($color-black, 0.85), transparent 45%),
        linear-gradient(to right, transparent 38%, rgba($color-black, 0.86) 58%);
    }
  }

  &__inner {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    box-sizing: border-box;
    width: 100%;
    max-width: em(420);
    min-height: 100%;
    margin: 0 auto;
    padding: calc(#{em(24)} + env(safe-area-inset-top)) calc(#{em(24)} + env(safe-area-inset-right))
      calc(#{em(24)} + env(safe-area-inset-bottom)) calc(#{em(24)} + env(safe-area-inset-left));

    @include media-landscape {
      flex-direction: row;
      gap: em(64);
      align-items: stretch;
      justify-content: center;
      max-width: em(1000);
    }
  }

  &__head {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    text-align: center;

    @include media-landscape {
      flex: 1;
    }
  }

  &__title {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(52);
    font-weight: 900;
    line-height: 0.95;
    text-transform: uppercase;
    text-shadow: 0 0 0.5em rgba($color-white, 0.45);
    text-wrap: balance;
  }

  &--loss &__title {
    text-shadow: none;
  }

  // соперник победил и стоит справа: баллы и кнопки переезжают налево
  &--loss {
    @include media-landscape {
      &::before {
        background: linear-gradient(to top, rgba($color-black, 0.85), transparent 45%),
          linear-gradient(to left, transparent 38%, rgba($color-black, 0.86) 58%);
      }
    }
  }

  &--loss &__inner {
    @include media-landscape {
      flex-direction: row-reverse;
    }
  }

  &__lead {
    margin: em(10) 0 0;

    @include typography(c-18-400);

    color: rgba($color-white, 0.8);
    text-wrap: balance;
  }

  &__body {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100%;
    margin-top: em(24);

    @include media-landscape {
      flex: 1;
      margin-top: 0;
    }
  }

  &__rows {
    width: 100%;
    margin: 0;
  }

  &__row {
    display: flex;
    justify-content: space-between;
    padding: em(7) 0;
    font-family: $font-family-circe-name;
    color: rgba($color-white, 0.75);

    dt,
    dd {
      margin: 0;
      font-size: em(17);
      font-weight: 400;
      line-height: 1.25;
      font-variant-numeric: tabular-nums;
    }

    &--total {
      margin-top: em(6);
      padding-top: em(12);
      border-top: 1px solid rgba($color-white, 0.35);
      color: $color-white;

      dt,
      dd {
        font-size: em(22);
        font-weight: 700;
      }
    }
  }

  &__problem {
    margin: 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.85);
    text-align: center;
    text-wrap: balance;
  }

  &__facts {
    display: flex;
    gap: em(48);
    margin: em(18) 0 0;
    text-align: center;
  }

  &__fact {
    dt {
      margin: 0;

      @include typography(c-14-400);

      color: rgba($color-white, 0.65);
    }

    dd {
      margin: em(2) 0 0;
      font-family: $font-family-uni-sans-name;
      font-size: em(32);
      font-weight: 900;
      line-height: 1;
      font-variant-numeric: tabular-nums;
    }
  }

  &__lives {
    margin-top: em(20);
  }

  &__lives-text {
    margin: em(8) 0 0;

    @include typography(c-14-400);

    color: rgba($color-white, 0.75);
    text-align: center;
    text-wrap: balance;
  }

  &__actions {
    display: flex;
    flex-direction: column;
    gap: em(10);
    width: 100%;
    margin-top: em(24);

    &--locked {
      pointer-events: none;
    }
  }

  // телефон боком: баллы и кнопки помещаются без прокрутки
  @media (orientation: landscape) and (max-height: 500px) {
    &__inner {
      padding-top: calc(#{em(12)} + env(safe-area-inset-top));
      padding-bottom: calc(#{em(12)} + env(safe-area-inset-bottom));
    }

    &__row {
      padding: em(3) 0;

      &--total {
        margin-top: em(4);
        padding-top: em(6);
      }
    }

    &__facts,
    &__lives {
      margin-top: em(10);
    }

    &__actions {
      gap: em(8);
      margin-top: em(12);
    }
  }

  // Safari с панелями на телефоне боком
  @media (orientation: landscape) and (max-height: 360px) {
    &__inner {
      padding-top: calc(#{em(6)} + env(safe-area-inset-top));
      padding-bottom: calc(#{em(8)} + env(safe-area-inset-bottom));
    }

    &__row {
      padding: 0;

      &--total {
        margin-top: em(2);
        padding-top: em(3);
      }
    }

    &__facts,
    &__lives {
      margin-top: em(6);
    }

    &__lives-text {
      margin-top: em(2);
    }

    &__actions {
      gap: em(6);
      margin-top: em(6);
    }
  }
}

@keyframes g-result-in {
  from {
    opacity: 0;
  }
}
</style>
