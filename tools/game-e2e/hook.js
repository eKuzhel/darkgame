/**
 * Страничная половина автопроверки. Игрок-скрипт смотрит на состояние боя и просит Node нажать
 * кнопки: нажатия приходят настоящими событиями браузера и проходят весь путь через input/.
 * Скорость и режим задаёт window.__e2e = { speed, pilot }.
 */
import { PLAYERS } from '../game-verify/players.mjs';

const FRAME_MS = 1000 / 60;

/** Ускоренные часы: кадров больше, но шаг боя по-прежнему один на кадр. */
function fastClock(speed) {
  return {
    now: () => performance.now() * speed,
    raf: (fn) => window.setTimeout(fn, FRAME_MS / speed),
    caf: (id) => window.clearTimeout(id),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms / speed),
    clearTimeout: (id) => window.clearTimeout(id),
  };
}

export function wrapDeps(deps) {
  const e2e = window.__e2e || {};
  const speed = e2e.speed || 1;
  let play = null;
  let asked = 0;

  return {
    ...deps,
    ...(speed > 1 && { clock: fastClock(speed) }),
    createFight(options) {
      const state = deps.createFight(options);
      play = PLAYERS[e2e.pilot]?.(options.seed);
      asked = 0;
      e2e.state = state;
      e2e.seen = 0;
      return state;
    },
    step(state, mask) {
      e2e.seen |= mask; // eslint-disable-line no-bitwise
      e2e.mask = mask;
      const wanted = play && !state.result ? play(state) : 0;
      if (play && wanted !== asked) {
        asked = wanted;
        window.__e2ePress(wanted);
      }
      return deps.step(state, mask);
    },
  };
}
