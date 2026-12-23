import { onBeforeUnmount, onMounted, ref } from 'vue';

/** Управление словами: подсказки первого боя, пауза и главный экран говорят одно и то же. */
export const getControls = (touch) => [
  {
    title: 'Движение',
    keys: ['A', 'D', 'W'],
    text: touch ? 'Тяни стик в стороны, вверх — прыжок.' : 'A и D — шаги, W — прыжок.',
  },
  {
    title: 'Удар',
    keys: ['J'],
    text: 'Жми подряд для серии, держи для тяжёлого.',
  },
  {
    title: 'Блок',
    keys: ['K'],
    text: 'Держи, чтобы защищаться. Нажми прямо перед ударом, и отобьёшь его: соперник откроется, а «Спец» зарядится быстрее.',
    // в бою длинный текст закрывал бойцам ноги
    short: 'Держи, чтобы защищаться. Нажми прямо перед ударом, и отобьёшь его.',
  },
  {
    title: 'Спецприём',
    keys: ['L'],
    text: touch ? 'Готов, когда кнопка «Спец» светится.' : 'Готов, когда шкала «Спец» полная.',
  },
];

/** Играют пальцами: кнопки на экране, а не клавиши. */
export function useTouch() {
  const query = window.matchMedia('(any-pointer: coarse)');
  const isTouch = () => query.matches || navigator.maxTouchPoints > 0;
  const touch = ref(isTouch());
  const update = () => {
    touch.value = isTouch();
  };

  onMounted(() => query.addEventListener('change', update));
  onBeforeUnmount(() => query.removeEventListener('change', update));

  return touch;
}
