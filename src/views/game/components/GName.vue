<script setup>
import { computed, ref } from 'vue';
import GButton from './GButton.vue';

const props = defineProps({
  // прежний ник: экран меняет его, а не создаёт игрока
  current: {
    type: String,
    default: '',
  },

  // сервер не узнал это устройство, игрок начинает заново
  lost: {
    type: Boolean,
    default: false,
  },

  // на устройстве остался результат боя, который новому игроку не достанется
  unsent: {
    type: Boolean,
    default: false,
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

const emit = defineEmits(['edit', 'save']);

const MIN_LENGTH = 2;
const RULE = 'От 2 до 20 символов: буквы, цифры, пробел, точка, дефис и\u00A0_.';

const name = ref(props.current);
const isShort = ref(false);

const title = computed(() => {
  if (props.lost) return 'Назовись заново';

  return props.current ? 'Сменить ник' : 'Придумай ник';
});

const text = computed(() => {
  if (props.lost) {
    const fight = props.unsent ? ' Последний бой отправить не успели, он не засчитается.' : '';

    return `Сервер не узнал это устройство. Забег и баллы начнутся с нуля.${fight}`;
  }
  if (props.current) return 'Забег, баллы и место в рейтинге останутся.';

  return 'Ник будет виден в рейтинге. Прогресс хранится только на этом устройстве, в этом браузере.';
});

const problem = computed(() => (isShort.value ? 'Нужно хотя бы 2 символа.' : props.error));

function onInput() {
  isShort.value = false;
  emit('edit');
}

function save() {
  if (props.pending) return;
  isShort.value = name.value.trim().length < MIN_LENGTH;
  if (!isShort.value) emit('save', name.value);
}
</script>

<template>
  <main class="g-name">
    <form class="g-name__form" novalidate @submit.prevent="save">
      <h1 class="g-name__title">{{ title }}</h1>
      <p class="g-name__text">{{ text }}</p>
      <input
        v-model="name"
        class="g-name__input"
        :class="{ 'g-name__input--wrong': problem }"
        type="text"
        name="nickname"
        maxlength="20"
        autocomplete="nickname"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="done"
        aria-label="Ник"
        aria-describedby="nickname-hint"
        :aria-invalid="Boolean(problem)"
        @input="onInput" />
      <p
        id="nickname-hint"
        class="g-name__hint"
        :class="{ 'g-name__hint--wrong': problem }"
        aria-live="polite">
        {{ problem || RULE }}
      </p>
      <GButton class="g-name__button" submit wide :loading="pending">
        {{ current && !lost ? 'Сохранить' : 'Дальше' }}
      </GButton>
    </form>
  </main>
</template>

<style scoped lang="scss">
.g-name {
  @import '@/styles/new/utils';

  // всё сверху: снизу на телефоне клавиатура
  display: flex;
  flex: 1;
  justify-content: center;
  padding: em(28) calc(#{em(20)} + env(safe-area-inset-right)) em(24)
    calc(#{em(20)} + env(safe-area-inset-left));

  @include media-landscape {
    padding-top: 14vh;
  }

  &__form {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: em(440);
  }

  &__title {
    margin: 0;
    font-family: $font-family-uni-sans-name;
    font-size: em(36);
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;
  }

  &__text {
    margin: em(12) 0 0;

    @include typography(c-18-400);

    color: rgba($color-white, 0.75);
    text-wrap: pretty;
  }

  // мельче 16px iPhone приближает страницу при вводе
  &__input {
    height: 3.2em;
    margin-top: em(20);
    padding: 0 1em;
    border: 1px solid rgba($color-white, 0.45);
    border-radius: em(16);
    background-color: #0d0d0d;
    font-family: $font-family-circe-name;
    font-size: max(#{em(18)}, 16px);

    // цветную рамку браузера заменяет своя
    &:focus {
      outline: none;
      border-color: $color-white;
      box-shadow: 0 0 0 1px $color-white;
    }

    &--wrong,
    &--wrong:focus {
      border-color: #ff6b5e;
      box-shadow: 0 0 0 1px #ff6b5e;
    }
  }

  &__hint {
    margin: em(8) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.6);

    &--wrong {
      color: #ff8a7f;
    }
  }

  &__button {
    margin-top: em(20);
  }

  // телефон боком: над клавиатурой помещаются только заголовок и поле, пояснение уходит вниз
  @media (orientation: landscape) and (max-height: 500px) {
    padding-top: 0;

    &__form {
      max-width: em(560);
    }

    &__title {
      font-size: em(26);
    }

    &__text {
      order: 1;
      margin-top: em(14);
    }

    &__input {
      height: 2.8em;
      margin-top: em(12);
    }

    &__button {
      margin-top: em(12);
    }
  }
}
</style>
