<script setup>
import { computed } from 'vue';
import { BOSS_LEVEL, getFighter } from '../fighters';
import GButton from './GButton.vue';
import GEmblem from './GEmblem.vue';

const props = defineProps({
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

  // 0..1
  progress: {
    type: Number,
    default: 0,
  },

  // грузится слишком долго: показываем выход
  slow: {
    type: Boolean,
    default: false,
  },
});

defineEmits(['leave']);

const me = computed(() => getFighter(props.player));
const rival = computed(() => getFighter(props.opponent));
const percent = computed(() => Math.round(Math.min(1, props.progress) * 100));
</script>

<template>
  <div class="g-versus" :class="{ 'g-versus--slow': slow }">
    <div class="g-versus__side g-versus__side--me" :style="{ '--accent': me.accent }">
      <GEmblem class="g-versus__mark" :slug="me.slug" :stroke="1" />
      <p class="g-versus__name">{{ me.name }}</p>
    </div>
    <div class="g-versus__side g-versus__side--rival" :style="{ '--accent': rival.accent }">
      <GEmblem class="g-versus__mark" :slug="rival.slug" :stroke="1" />
      <p class="g-versus__name" :class="{ 'g-versus__name--long': rival.name.length > 13 }">
        {{ rival.name }}
      </p>
      <p v-if="!slow" class="g-versus__lore">{{ rival.lore }}</p>
    </div>
    <div class="g-versus__beam" />
    <div class="g-versus__foot">
      <p class="g-versus__level">
        {{
          level === BOSS_LEVEL ? 'Финальный бой, до двух побед' : `Бой ${level} из ${BOSS_LEVEL}`
        }}
      </p>
      <div
        class="g-versus__bar"
        role="progressbar"
        aria-label="Загрузка боя"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="percent">
        <span class="g-versus__bar-fill" :style="{ transform: `scaleX(${percent / 100})` }" />
      </div>
      <div v-if="slow" class="g-versus__slow" role="status">
        <p class="g-versus__slow-text">Загрузка затянулась. Можно выйти на карту, бой подождёт.</p>
        <GButton variant="outline" @click="$emit('leave')">К карте турнира</GButton>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.g-versus {
  @import '@/styles/new/utils';

  position: absolute;
  inset: 0;
  z-index: 5;
  overflow: hidden;
  background-color: $color-black;

  &__side {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    box-sizing: border-box;
    animation: g-versus-in 0.5s cubic-bezier(0.22, 1, 0.36, 1) backwards;

    // в портрете бойцы друг под другом, в альбоме рядом; граница косая
    &--me {
      --from: -12%;

      clip-path: polygon(0 0, 100% 0, 100% 40%, 0 52%);
      background: radial-gradient(ellipse at 24% 24%, var(--accent), transparent 66%);
      padding: em(40) em(24) 54%;
      padding-bottom: 54vh;

      @include media-landscape {
        clip-path: polygon(0 0, 54% 0, 46% 100%, 0 100%);
        padding: em(40) 54% em(80) calc(#{em(48)} + env(safe-area-inset-left));
        background: radial-gradient(ellipse at 16% 50%, var(--accent), transparent 52%);
      }
    }

    &--rival {
      --from: 12%;

      align-items: flex-end;
      clip-path: polygon(0 52%, 100% 40%, 100% 100%, 0 100%);
      background: radial-gradient(ellipse at 78% 72%, var(--accent), transparent 66%);
      padding: 46vh em(24) em(110);
      text-align: right;

      @include media-landscape {
        clip-path: polygon(54% 0, 100% 0, 100% 100%, 46% 100%);
        padding: em(40) calc(#{em(48)} + env(safe-area-inset-right)) em(80) 54%;
        background: radial-gradient(ellipse at 84% 50%, var(--accent), transparent 52%);
      }
    }
  }

  &__mark {
    font-size: min(#{em(190)}, 26vh);
    filter: drop-shadow(0 0 0.06em rgba($color-white, 0.8));

    @include media-landscape {
      font-size: min(#{em(300)}, 42vh);
    }
  }

  &__name {
    margin: em(14) 0 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(40);
    font-weight: 900;
    line-height: 0.95;
    text-transform: uppercase;
    text-shadow: 0 0 em(14) rgba($color-black, 0.6);

    @include media-landscape {
      font-size: em(52);
    }
  }

  &__name--long {
    font-size: em(36);

    @include media-landscape {
      font-size: em(42);
    }
  }

  &__lore {
    max-width: em(320);
    margin: em(8) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.88);
    text-wrap: pretty;
  }

  &__beam {
    position: absolute;
    top: 46%;
    left: -10%;
    width: 120%;
    height: 3px;
    background-color: $color-white;
    box-shadow: 0 0 em(30) em(3) rgba($color-white, 0.7);
    transform: rotate(calc(atan2(-12vh, 100vw)));

    @include media-landscape {
      top: -10%;
      left: 50%;
      width: 3px;
      height: 120%;
      transform: rotate(calc(atan2(8vw, 100vh)));
    }
  }

  &__foot {
    position: absolute;
    right: calc(#{em(24)} + env(safe-area-inset-right));
    bottom: calc(#{em(28)} + env(safe-area-inset-bottom));
    left: calc(#{em(24)} + env(safe-area-inset-left));

    @include media-landscape {
      right: calc(#{em(48)} + env(safe-area-inset-right));
      left: calc(#{em(48)} + env(safe-area-inset-left));
    }
  }

  &__level {
    margin: 0 0 em(10);

    @include typography(bv-h4);

    text-align: center;

    @include media-landscape {
      text-align: left;
    }
  }

  // под кнопку выхода нужно место: в портрете сжимается нижний боец, в альбоме оба
  &--slow &__side--rival {
    padding-bottom: em(200);
  }

  &--slow &__side--rival &__mark {
    font-size: min(#{em(110)}, 14vh);
  }

  @include media-landscape {
    &--slow &__side {
      padding-bottom: em(140);
    }

    &--slow &__side &__mark {
      font-size: min(#{em(240)}, 30vh);
    }
  }

  &__slow {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: em(10);
    margin-top: em(14);

    @include media-landscape {
      flex-direction: row;
      justify-content: space-between;
    }
  }

  &__slow-text {
    margin: 0;

    @include typography(c-16-400);

    text-align: center;
    text-wrap: balance;
  }

  &__bar {
    height: em(4);
    overflow: hidden;
    border-radius: em(2);
    background-color: rgba($color-white, 0.25);
  }

  &__bar-fill {
    display: block;
    height: 100%;
    background-color: $color-white;
    box-shadow: 0 0 em(10) $color-white;
    transform-origin: left;
    transition: transform 0.3s ease;
  }
}

@keyframes g-versus-in {
  from {
    opacity: 0;
    transform: translateX(var(--from));
  }
}
</style>
