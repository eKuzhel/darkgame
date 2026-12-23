<script setup>
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '@/stores/game';
import { BOSS, FIGHTERS } from '../fighters';
import { formatScore } from '../format';
import GButton from './GButton.vue';
import GControls from './GControls.vue';
import GEmblem from './GEmblem.vue';
import GLeaderboard from './GLeaderboard.vue';
import GOrbit from './GOrbit.vue';

defineProps({
  pending: {
    type: Boolean,
    default: false,
  },
});

defineEmits(['play']);

const store = useGameStore();
const { season, best, hasRun } = storeToRefs(store);

const playText = computed(() => (hasRun.value ? 'Продолжить забег' : 'Играть'));
const canPlay = computed(() => !season.value || season.value.isRunning);
</script>

<template>
  <main class="g-landing">
    <section class="g-landing__hero">
      <GOrbit class="g-landing__orbit" />
      <h1 class="g-landing__title">
        <span class="g-landing__title-line">Турнир</span>
        <span class="g-landing__title-line">легенд</span>
      </h1>
      <div class="g-landing__intro">
        <p class="g-landing__lead">
          Выбери бойца и начни забег: одиннадцать соперников подряд, потом босс.
        </p>
        <GButton
          v-if="canPlay"
          class="g-landing__play"
          wide
          :loading="pending"
          @click="$emit('play')">
          {{ playText }}
        </GButton>
        <p v-else class="g-landing__locked">Турнир сейчас закрыт. Загляни чуть позже.</p>
        <p v-if="best" class="g-landing__best">
          <template v-if="best.rank">
            Твоё место: <b>{{ best.rank }}</b
            >, лучший забег <b>{{ formatScore(best.score) }}</b>
          </template>
          <template v-else>
            Твой лучший забег: <b>{{ formatScore(best.score) }}</b>
          </template>
        </p>
      </div>
    </section>

    <section class="g-landing__info">
      <div v-if="season?.rulesHtml" class="g-landing__block">
        <h2 class="g-landing__heading">Правила</h2>
        <!-- eslint-disable-next-line vue/no-v-html -- разметка своего сервера -->
        <div class="g-landing__html" v-html="season.rulesHtml" />
      </div>
      <div class="g-landing__block">
        <h2 class="g-landing__heading">Управление</h2>
        <GControls />
      </div>
    </section>

    <section class="g-landing__section">
      <h2 class="g-landing__heading">Бойцы</h2>
      <ul class="g-landing__roster">
        <li
          v-for="fighter in FIGHTERS"
          :key="fighter.slug"
          class="g-landing__fighter"
          :style="{ '--accent': fighter.accent }">
          <GEmblem class="g-landing__emblem" :slug="fighter.slug" :stroke="1.6" />
          <span class="g-landing__name">{{ fighter.name }}</span>
        </li>
      </ul>
      <div class="g-landing__boss">
        <GEmblem class="g-landing__boss-emblem" :slug="BOSS.slug" :stroke="1.2" />
        <div>
          <p class="g-landing__boss-role">Финальный бой</p>
          <h3 class="g-landing__boss-name">{{ BOSS.name }}</h3>
          <p class="g-landing__boss-lore">{{ BOSS.lore }}</p>
        </div>
      </div>
    </section>

    <section class="g-landing__section">
      <h2 class="g-landing__heading">Рейтинг</h2>
      <GLeaderboard />
    </section>

    <div v-if="canPlay" class="g-landing__again">
      <GButton :loading="pending" @click="$emit('play')">{{ playText }}</GButton>
    </div>
  </main>
  <footer class="g-landing__footer">
    <a class="g-landing__licenses" href="/licenses.txt">Лицензии</a>
  </footer>
</template>

<style scoped lang="scss">
.g-landing {
  @import '@/styles/new/utils';

  box-sizing: border-box;
  width: 100%;
  max-width: em(1240);
  margin: 0 auto;
  padding: 0 calc(#{em(20)} + env(safe-area-inset-right)) em(80)
    calc(#{em(20)} + env(safe-area-inset-left));

  &__hero {
    --sky: 46vh;
    --sky: 46dvh;

    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;

    @include media-landscape {
      display: grid;
      grid-template: 1fr auto auto 1fr / minmax(0, 1fr) auto;
      column-gap: em(40);
      align-items: center;
      min-height: calc(100vh - #{em(64)});
      min-height: calc(100dvh - #{em(64)});
      padding-bottom: em(24);
    }
  }

  &__orbit {
    flex-shrink: 0;
    margin: em(6) em(-20) 0;

    // затмение 23.5em: на низком экране уступает место кнопке
    @include media-portrait {
      font-size: min(1em, calc(var(--sky) / 23.5));
    }

    @include media-landscape {
      grid-area: 1 / 2 / 5 / 3;
      margin: 0;
      font-size: min(1.55em, calc((100vh - 5em) / 24));
    }
  }

  &__title {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-weight: 900;
    line-height: 0.92;
    text-transform: uppercase;

    // название стоит на диске затмения
    @include media-portrait {
      position: absolute;
      top: em(6);
      left: 50%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: em(376);
      font-size: min(1em, calc(var(--sky) / 23.5));
      transform: translateX(-50%);
    }

    @include media-landscape {
      grid-area: 2 / 1 / 3 / 2;
      font-size: min(#{em(124)}, 21vh);
    }
  }

  &__title-line {
    display: block;

    @include media-portrait {
      font-size: em(60);
    }
  }

  &__intro {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    max-width: em(420);
    text-align: center;

    @include media-landscape {
      grid-area: 3 / 1 / 4 / 2;
      align-items: flex-start;
      margin-top: em(24);
      text-align: left;
    }
  }

  &__lead {
    margin: em(18) 0 0;

    @include typography(c-18-400);

    color: rgba($color-white, 0.78);
    text-wrap: balance;

    @include media-landscape {
      margin-top: 0;
    }
  }

  &__play {
    min-height: em(68);
    margin-top: em(24);
    font-size: em(17);

    @include media-landscape {
      max-width: em(300);
    }
  }

  &__locked {
    margin: em(20) 0 0;

    @include typography(c-18-400);

    color: rgba($color-white, 0.6);
  }

  &__best {
    margin: em(16) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.65);

    b {
      color: $color-white;
    }
  }

  &__info,
  &__section {
    margin-top: em(88);
  }

  &__info {
    display: grid;
    gap: em(64);

    @include media-landscape {
      grid-template-columns: 1.4fr 1fr;
      gap: em(80);
      margin-top: em(40);
    }
  }

  &__heading {
    margin: 0 0 em(20, 40);

    @include typography(bv-h1);
  }

  &__html {
    font-family: $font-family-circe-name;
    font-size: em(18);
    line-height: 1.4;
    color: rgba($color-white, 0.82);

    :deep(p) {
      margin: 0 0 0.8em;
    }

    :deep(h3) {
      margin: 1.6em 0 0.7em;
      font-size: 1em;
      font-weight: 700;
      line-height: 1.2;
      color: $color-white;
    }

    :deep(ul),
    :deep(ol) {
      display: grid;
      gap: 0.7em;
      margin: 0;
      padding: 0 0 0 1.1em;
    }

    :deep(li)::marker {
      color: rgba($color-white, 0.45);
    }
  }

  &__roster {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: em(28) em(8);
    margin: 0;
    padding: 0;
    list-style: none;

    @include media-landscape {
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: em(40) em(12);
    }
  }

  &__fighter {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: em(12);
    text-align: center;
  }

  // мир чёрно-белый, цвет несут бойцы
  &__emblem {
    font-size: em(76);
    color: var(--accent);
    filter: drop-shadow(0 0 0.12em color-mix(in srgb, var(--accent) 45%, transparent));

    @include media-landscape {
      font-size: em(104);
    }
  }

  &__name {
    font-family: $font-family-uni-sans-name;
    font-size: em(13);
    font-weight: 700;
    line-height: 1.15;
    text-transform: uppercase;
    text-wrap: balance;

    @include media-landscape {
      font-size: em(16);
    }
  }

  &__boss {
    display: flex;
    align-items: center;
    gap: em(20);
    margin-top: em(44);
    padding: em(24) em(20);
    border-radius: em(20);
    background: radial-gradient(circle at 14% 50%, #3a3a3a, #121212 58%);

    @include media-landscape {
      gap: em(40);
      padding: em(32) em(48);
    }
  }

  &__boss-emblem {
    font-size: em(96);
    filter: drop-shadow(0 0 0.12em rgba($color-white, 0.7));

    @include media-landscape {
      font-size: em(150);
    }
  }

  &__boss-role {
    margin: 0;

    @include typography(c-14-400);

    color: rgba($color-white, 0.7);
  }

  &__boss-name {
    margin: em(4) 0 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(20);
    font-weight: 900;
    line-height: 1.05;
    text-transform: uppercase;

    @include media-landscape {
      font-size: em(44);
    }
  }

  &__boss-lore {
    margin: em(8) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.8);
  }

  &__again {
    display: flex;
    justify-content: center;
    margin-top: em(48);
  }

  &__footer {
    padding: 0 em(20) calc(#{em(24)} + env(safe-area-inset-bottom));
    text-align: center;
  }

  &__licenses {
    display: inline-block;
    padding: em(12);

    @include typography(c-14-400);

    color: rgba($color-white, 0.5);

    @include hover {
      color: $color-white;
    }

    &:focus-visible {
      outline: 2px solid $color-white;
    }
  }

  // низкий экран: Safari с панелями, маленькие телефоны
  @media (orientation: portrait) and (max-height: 700px) {
    &__lead {
      margin-top: em(10);
    }

    &__play {
      min-height: em(60);
      margin-top: em(14);
    }
  }

  @media (orientation: landscape) and (max-height: 360px) {
    &__hero {
      padding-bottom: em(8);
    }

    &__title {
      font-size: 17vh;
    }

    &__intro {
      margin-top: em(12);
    }

    &__play {
      min-height: em(56);
      margin-top: em(14);
    }
  }
}
</style>
