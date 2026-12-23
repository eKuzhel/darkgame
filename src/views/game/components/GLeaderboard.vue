<script setup>
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '@/stores/game';
import { BOSS_LEVEL, getFighter } from '../fighters';
import { formatScore, lossesText } from '../format';
import GButton from './GButton.vue';
import GEmblem from './GEmblem.vue';

const TOP_COUNT = 3;

const store = useGameStore();
const { rows, total, best, rowsPending, season } = storeToRefs(store);

const progressText = (row) =>
  row.completed ? 'Турнир пройден' : `Бой ${row.level} из ${BOSS_LEVEL}`;

const list = computed(() =>
  rows.value.map((row) => ({
    ...row,
    fighterName: getFighter(row.fighter).name,
    details: `${progressText(row)}, ${lossesText(row.losses)}`,
    top: row.rank <= TOP_COUNT,
  })),
);

// моё место вне загруженной части показываем отдельной строкой снизу
const mine = computed(() => {
  if (!best.value?.rank || rows.value.some((row) => row.isMe)) return null;

  return {
    ...best.value,
    name: 'Ты',
    isMe: true,
    fighterName: getFighter(best.value.fighter).name,
    details: `${progressText(best.value)}, ${lossesText(best.value.losses)}`,
  };
});

const shown = computed(() => (mine.value ? [...list.value, mine.value] : list.value));
</script>

<template>
  <div class="g-board">
    <p v-if="!shown.length && !rowsPending" class="g-board__empty">
      {{
        season?.isRunning
          ? 'Пока никто не набрал ни балла. Первое место свободно.'
          : 'Таблица появится, когда начнутся бои.'
      }}
    </p>
    <ol v-else class="g-board__list">
      <li
        v-for="row in shown"
        :key="row.isMe ? 'me' : row.rank"
        class="g-board__row"
        :class="{
          'g-board__row--top': row.top,
          'g-board__row--me': row.isMe,
          'g-board__row--apart': row === mine,
        }">
        <span class="g-board__rank">{{ row.rank }}</span>
        <GEmblem class="g-board__emblem" :slug="row.fighter" :stroke="2.4" />
        <span class="g-board__who">
          <span class="g-board__name">{{ row.name }}</span>
          <span class="g-board__details">
            <span class="g-board__fighter">{{ row.fighterName }}. </span>{{ row.details }}
          </span>
        </span>
        <span class="g-board__score">{{ formatScore(row.score) }}</span>
      </li>
    </ol>
    <GButton
      v-if="rows.length < total"
      class="g-board__more"
      variant="outline"
      :loading="rowsPending"
      @click="store.loadLeaderboard({ more: true })">
      Показать ещё
    </GButton>
  </div>
</template>

<style scoped lang="scss">
.g-board {
  @import '@/styles/new/utils';

  display: flex;
  flex-direction: column;
  align-items: center;

  &__empty {
    width: 100%;
    margin: 0;

    @include typography(c-18-400);

    color: rgba($color-white, 0.65);
  }

  &__list {
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  &__row {
    display: flex;
    align-items: center;
    gap: em(12);
    padding: em(12) em(14);
    border-bottom: 1px solid rgba($color-white, 0.12);

    &--me {
      border-color: transparent;
      border-radius: em(14);
      background-color: $color-white;
      color: $color-black;
    }

    &--apart {
      margin-top: em(20);
    }
  }

  &__rank {
    flex-shrink: 0;
    min-width: em(26);
    font-family: $font-family-uni-sans-name;
    font-size: em(20);
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: rgba($color-white, 0.5);
  }

  &__row--top &__rank {
    font-weight: 900;
    color: $color-white;
    text-shadow: 0 0 em(12) rgba($color-white, 0.8);
  }

  &__row--me &__rank {
    color: $color-black;
    text-shadow: none;
  }

  &__emblem {
    font-size: em(32);
  }

  &__who {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: em(3);
    min-width: 0;
  }

  &__name {
    overflow: hidden;
    font-family: $font-family-circe-name;
    font-size: em(17);
    font-weight: 700;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__details {
    font-family: $font-family-circe-name;
    font-size: em(13);
    line-height: 1.25;
    color: rgba($color-white, 0.6);
  }

  // на узком экране бойца показывает значок, имя остаётся для скринридера
  &__fighter {
    @include media-portrait {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  &__row--me &__details {
    color: rgba($color-black, 0.7);
  }

  &__score {
    flex-shrink: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(20);
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  &__more {
    margin-top: em(24);
  }
}
</style>
