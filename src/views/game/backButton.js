import { onBeforeUnmount, onMounted, watch } from 'vue';

/**
 * Кнопка «назад» браузера. Пока inside, сверху в истории лежит наша запись: «назад» снимает её,
 * а шаг назад делаем мы сами. На главном экране записи нет, и «назад» уводит с сайта, как обычно.
 */
export default function useBackButton(inside, stepBack) {
  // своё «назад»: снимаем запись, когда игрок вернулся на главный кнопкой игры
  let clearing = false;

  function sync() {
    const isMarked = Boolean(window.history.state?.inside);
    if (inside.value && !isMarked) window.history.pushState({ inside: true }, '');
    if (!inside.value && isMarked && !clearing) {
      clearing = true;
      window.history.back();
    }
  }

  function onPopState() {
    const isPressed = !clearing && !window.history.state?.inside;
    clearing = false;
    if (isPressed && inside.value) stepBack();
    sync();
  }

  watch(inside, sync, { flush: 'sync' });
  onMounted(() => {
    window.addEventListener('popstate', onPopState);
    // страницу обновили посреди игры: запись осталась, а экран уже главный
    sync();
  });
  onBeforeUnmount(() => window.removeEventListener('popstate', onPopState));
}
