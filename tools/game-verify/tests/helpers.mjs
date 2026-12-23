/* eslint-disable no-param-reassign */
import { createFight, step, UNIT } from '../../../src/game/core/index.js';

export const L = 1;
export const R = 2;
export const U = 4;
export const A = 8;
export const B = 16;
export const S = 32;

/** Бой без ИИ: мозг выключен, соперник стоит или слушается foeMask. */
export function arena(options = {}) {
  const state = createFight({
    seed: 1,
    player: 'supernova',
    opponent: 'yagoda-malina',
    level: 8,
    mirror: true,
    ...options,
  });
  const foe = { mask: 0 };
  const seen = [];
  // подменяем журнал наблюдений очередью готовых масок
  const drive = (mask = 0, foeMask = foe.mask) => {
    state.ai.queue = [[foeMask, 2]];
    state.ai.wait = 0;
    state.ai.seen = 1e9;
    state.ai.hurt = 0;
    state.ai.answer = 0;
    state.ai.blocked = 0;
    state.ai.lights = 0;
    state.ai.params = {
      ...state.ai.params,
      parry: foe.parry ? 100 : 0,
      punish: 0,
      windup: 0,
    };
    step(state, mask);
    seen.push(...state.events.map((e) => ({ ...e, tick: state.tick })));
    return state;
  };
  while (state.phase !== 'fight') step(state, 0);
  return {
    state,
    foe,
    seen,
    drive,
    me: state.fighters[0],
    him: state.fighters[1],
    run(n, mask = 0, foeMask = foe.mask) {
      for (let i = 0; i < n; i += 1) drive(mask, foeMask);
      return state;
    },
    /** Ставит бойцов на расстояние gap логических единиц. */
    gap(n) {
      state.fighters[0].x = 480 * UNIT - (n * UNIT) / 2;
      state.fighters[1].x = 480 * UNIT + (n * UNIT) / 2;
    },
    count: (t, who) =>
      seen.filter((e) => e.t === t && (who === undefined || e.who === who))
        .length,
  };
}

/** Псевдослучайный, но повторяемый ввод. */
export function noise(seed) {
  let s = seed;
  let left = 0;
  let mask = 0;
  return () => {
    if (left <= 0) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0; // eslint-disable-line no-bitwise
      mask = Math.floor(s / 65536) % 64;
      left = 1 + (Math.floor(s / 1024) % 14);
    }
    left -= 1;
    return mask;
  };
}
