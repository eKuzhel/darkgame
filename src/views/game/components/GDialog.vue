<script setup>
import { nextTick, ref, watch } from 'vue';

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },

  title: {
    type: String,
    required: true,
  },

  text: {
    type: String,
    default: '',
  },
});

const emit = defineEmits(['close']);

const root = ref(null);

// showModal сам держит фокус внутри, закрывает по Esc и делает фон неактивным
watch(
  () => props.open,
  async (open) => {
    await nextTick();
    if (open && !root.value?.open) root.value?.showModal();
    if (!open && root.value?.open) root.value.close();
  },
  { immediate: true },
);

function onBackdrop(event) {
  if (event.target === root.value) emit('close');
}
</script>

<template>
  <dialog
    ref="root"
    class="g-dialog"
    :aria-label="title"
    @cancel.prevent="$emit('close')"
    @click="onBackdrop">
    <div class="g-dialog__box">
      <h2 class="g-dialog__title">{{ title }}</h2>
      <p v-if="text" class="g-dialog__text">{{ text }}</p>
      <div class="g-dialog__actions"><slot /></div>
    </div>
  </dialog>
</template>

<style scoped lang="scss">
.g-dialog {
  @import '@/styles/new/utils';

  width: min(#{em(400)}, calc(100% - #{em(32)}));
  max-width: none;
  max-height: calc(100% - #{em(24)});
  margin: auto;
  padding: 0;
  border: 1px solid rgba($color-white, 0.2);
  border-radius: em(20);
  background-color: #0b0b0b;
  color: $color-white;
  font-size: inherit;

  &::backdrop {
    background-color: rgba($color-black, 0.75);
  }

  &__box {
    padding: em(28) em(24) em(24);
  }

  &__title {
    margin: 0;

    @include typography(u-24-700);
  }

  &__text {
    margin: em(12) 0 0;

    @include typography(c-16-400);

    color: rgba($color-white, 0.75);
  }

  &__actions {
    display: flex;
    flex-direction: column;
    gap: em(10);
    margin-top: em(24);
  }
}
</style>
