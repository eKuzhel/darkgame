import { createFight, step } from './simulation.js';

/**
 * Повтор боя по записи. null — запись кончилась раньше боя.
 * Лишние тики после конца боя не проигрываются: сумму тиков сверяет вызывающий.
 * salts — соли сервера этого боя; если их не хватило на запись, будет исключение.
 */
export function replay({ seed, salts, player, opponent, level, log }) {
  const state = createFight({ seed, salts, player, opponent, level });
  for (let i = 0; i < log.length; i += 1) {
    const [ticks, mask] = log[i];
    for (let t = 0; t < ticks; t += 1) {
      step(state, mask);
      if (state.result) return state.result;
    }
  }
  return null;
}
