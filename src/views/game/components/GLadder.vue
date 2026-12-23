<script setup>
import { computed, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '@/stores/game';
import { BOSS, BOSS_LEVEL, getFighter } from '../fighters';
import { formatScore, lossesText, scoreText } from '../format';
import GButton from './GButton.vue';
import GDialog from './GDialog.vue';
import GEmblem from './GEmblem.vue';
import GLives from './GLives.vue';

const props = defineProps({
  pending: {
    type: Boolean,
    default: false,
  },

  // прерванный бой, в который можно вернуться
  returnable: {
    type: Boolean,
    default: false,
  },
});

defineEmits(['fight', 'restart']);

const store = useGameStore();
const { run, livesCount } = storeToRefs(store);
const asking = ref(false);

const me = computed(() => getFighter(run.value.fighter));
const rival = computed(() => getFighter(run.value.nextOpponent));
const isBoss = computed(() => run.value.level === BOSS_LEVEL);
const canFight = computed(() => props.returnable || livesCount.value > 0);

const steps = computed(() => {
  const results = Object.fromEntries(run.value.results.map((item) => [item.level, item]));

  return Array.from({ length: BOSS_LEVEL }, (_, index) => {
    const level = index + 1;
    const done = results[level];
    const current = !run.value.completed && level === run.value.level;
    let slug = done?.opponent || (current && run.value.nextOpponent) || '';
    if (level === BOSS_LEVEL) slug = BOSS.slug;

    return {
      level,
      slug,
      current,
      done: Boolean(done),
      boss: level === BOSS_LEVEL,
      score: done?.score || 0,
      label: slug ? getFighter(slug).name : 'соперник ещё не известен',
    };
  });
});

const stepLabel = (step) => {
  if (step.done) return `Бой ${step.level}, ${step.label}, выигран, баллов: ${step.score}`;

  return `Бой ${step.level}, ${step.label}${step.current ? ', следующий бой' : ''}`;
};
</script>

<template>
  <main class="g-ladder" :style="{ '--accent': me.accent }">
    <section class="g-ladder__duel">
      <h1 class="g-ladder__title">{{ isBoss ? 'Финал' : `Бой ${run.level}` }}</h1>
      <p class="g-ladder__score">{{ scoreText(run.score) }}, {{ lossesText(run.losses) }}</p>

      <div class="g-ladder__pair">
        <div class="g-ladder__side">
          <GEmblem class="g-ladder__mark" :slug="me.slug" :stroke="1.4" />
          <span class="g-ladder__name">{{ me.name }}</span>
        </div>
        <div class="g-ladder__side g-ladder__side--rival" :style="{ '--accent': rival.accent }">
          <GEmblem class="g-ladder__mark" :slug="rival.slug" :stroke="1.4" />
          <span class="g-ladder__name">{{ rival.name }}</span>
        </div>
      </div>

      <GLives class="g-ladder__lives" />

      <GButton
        class="g-ladder__fight"
        wide
        :disabled="!canFight"
        :loading="pending"
        @click="$emit('fight')">
        {{ returnable ? 'Вернуться в бой' : 'В бой' }}
      </GButton>
      <p v-if="returnable" class="g-ladder__hint">
        Прошлый бой прервался. Он продолжится с того же места, жизнь уже списана.
      </p>
      <p v-else-if="!canFight" class="g-ladder__hint">
        Жизни закончились. Как только появится новая, можно продолжать.
      </p>
      <p v-else class="g-ladder__hint">Бой стоит одну жизнь. Победишь, и она вернётся.</p>
    </section>

    <section class="g-ladder__map">
      <h2 class="g-ladder__heading">Путь к боссу</h2>
      <ol class="g-ladder__steps">
        <li
          v-for="step in steps"
          :key="step.level"
          class="g-ladder__step"
          :class="{
            'g-ladder__step--done': step.done,
            'g-ladder__step--current': step.current,
            'g-ladder__step--boss': step.boss,
          }"
          :aria-label="stepLabel(step)"
          :aria-current="step.current ? 'step' : undefined">
          <GEmblem v-if="step.slug" class="g-ladder__step-mark" :slug="step.slug" :stroke="2" />
          <span v-else class="g-ladder__step-number">{{ step.level }}</span>
          <span v-if="step.done" class="g-ladder__step-score">{{ formatScore(step.score) }}</span>
          <span v-else-if="step.boss" class="g-ladder__step-score">Босс</span>
        </li>
      </ol>
      <GButton class="g-ladder__restart" variant="text" @click="asking = true">
        Начать забег заново
      </GButton>
    </section>

    <GDialog
      :open="asking"
      title="Начать заново?"
      text="Этот забег закончится, в рейтинге останется твой лучший результат. Соперники выпадут новые, жизни не вернутся."
      @close="asking = false">
      <GButton wide :loading="pending" @click="$emit('restart')">Выбрать другого бойца</GButton>
      <GButton variant="outline" wide @click="asking = false">Продолжить этот забег</GButton>
    </GDialog>
  </main>
</template>

<style scoped lang="scss">
.g-ladder {
  @import '@/styles/new/utils';

  display: flex;
  flex: 1;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: em(560);
  margin: 0 auto;
  padding: em(8) calc(#{em(20)} + env(safe-area-inset-right))
    calc(#{em(24)} + env(safe-area-inset-bottom)) calc(#{em(20)} + env(safe-area-inset-left));

  @include media-landscape {
    display: grid;
    grid-template-columns: 1fr 1.1fr;
    gap: em(56);
    align-items: center;
    max-width: em(1240);
  }

  &__duel {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  &__title {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(52);
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;
  }

  &__score {
    margin: em(4) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.65);
  }

  &__pair {
    position: relative;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: em(12);
    width: 100%;
    margin-top: em(20);
    padding: em(20) 0 em(18);

    // косой луч между бойцами вместо надписи «VS»
    &::before {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      left: 50%;
      width: 2px;
      background: linear-gradient(to bottom, transparent, $color-white, transparent);
      box-shadow: 0 0 em(18) em(2) rgba($color-white, 0.55);
      transform: skewX(-12deg);
    }
  }

  &__side {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: em(14);
    min-width: 0;
  }

  &__mark {
    font-size: em(104);
    color: var(--accent);
    filter: drop-shadow(0 0 0.1em color-mix(in srgb, var(--accent) 70%, transparent));
  }

  &__name {
    font-family: $font-family-uni-sans-name;
    font-size: em(18);
    font-weight: 700;
    line-height: 1.1;
    text-transform: uppercase;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }

  &__lives {
    margin-top: em(20);
  }

  &__fight {
    max-width: em(360);
    min-height: em(64);
    margin-top: em(18);
    font-size: em(17);
  }

  &__hint {
    margin: em(12) 0 0;

    @include typography(c-14-400);

    color: rgba($color-white, 0.65);
    text-wrap: balance;
  }

  &__map {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-top: em(32);

    @include media-landscape {
      margin-top: 0;
    }
  }

  &__heading {
    width: 100%;
    margin: 0 0 em(12);

    @include typography(bv-h4);
  }

  &__steps {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: em(6);
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;

    @include media-landscape {
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: em(8);
    }
  }

  &__step {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: em(5);
    min-height: em(64);
    border: 1px solid rgba($color-white, 0.14);
    border-radius: em(12);
    color: rgba($color-white, 0.45);

    @include media-landscape {
      min-height: em(92);
    }

    &--done {
      border-color: transparent;
      background-color: #1b1b1b;
      color: $color-white;
    }

    &--current {
      border-color: $color-white;
      box-shadow: 0 0 em(16) rgba($color-white, 0.45);
      color: $color-white;
    }

    &--boss {
      color: rgba($color-white, 0.85);
    }
  }

  &__step-mark {
    font-size: em(28);

    @include media-landscape {
      font-size: em(40);
    }
  }

  &__step-number {
    font-family: $font-family-uni-sans-name;
    font-size: em(18);
    font-weight: 700;
    line-height: 1;
  }

  &__step-score {
    font-family: $font-family-circe-name;
    font-size: em(12);
    line-height: 1;
    color: rgba($color-white, 0.65);
    font-variant-numeric: tabular-nums;
  }

  &__restart {
    margin-top: em(10);
  }

  // телефон боком: всё на одном экране, без прокрутки до кнопки
  @media (orientation: landscape) and (max-height: 500px) {
    align-items: start;
    padding-top: 0;

    &__title {
      font-size: em(30);
    }

    &__pair {
      margin-top: em(8);
      padding: em(6) 0;
    }

    &__mark {
      font-size: em(66);
    }

    &__lives,
    &__fight,
    &__hint {
      margin-top: em(10);
    }

    &__fight {
      min-height: em(52);
    }

    &__step {
      min-height: em(68);
    }
  }

  // Safari с панелями на телефоне боком
  @media (orientation: landscape) and (max-height: 360px) {
    padding-bottom: calc(#{em(4)} + env(safe-area-inset-bottom));

    &__title {
      font-size: em(26);
    }

    &__pair {
      margin-top: em(4);
      padding: em(2) 0;
    }

    &__mark {
      font-size: em(58);
    }

    &__lives,
    &__fight,
    &__hint,
    &__restart {
      margin-top: em(6);
    }

    &__step {
      min-height: em(62);
    }
  }
}
</style>
