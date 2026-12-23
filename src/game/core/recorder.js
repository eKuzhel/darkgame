/* eslint-disable no-bitwise */
import { INPUT_ALL } from './constants.js';

/** Запись ввода: [[тики, маска], ...]. push вызывается ровно один раз на каждый step до результата. */
export function createRecorder() {
  const log = [];
  let ticks = 0;
  return {
    push(mask) {
      const m = mask & INPUT_ALL;
      const last = log[log.length - 1];
      if (last && last[1] === m) last[0] += 1;
      else log.push([1, m]);
      ticks += 1;
    },
    get ticks() {
      return ticks;
    },
    toJSON() {
      return log.map(([n, m]) => [n, m]);
    },
  };
}
