/* eslint-disable no-bitwise, no-param-reassign */
/** xorshift32: состояние — беззнаковое 32-битное целое, ноль запрещён. */
export function seedRng(seed) {
  let s = Math.trunc(Number(seed) || 0) >>> 0;
  // соседние зёрна не должны давать похожее начало боя
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  s = (s ^ (s >>> 16)) >>> 0;
  return s || 0x9e3779b9;
}

/** Подмешивает соль сервера: до неё продолжение боя предсказать нельзя. */
export function mixRng(holder, salt) {
  holder.rng = seedRng((holder.rng ^ salt) >>> 0);
}

/** holder — любой объект с полем rng. */
export function nextRng(holder) {
  let s = holder.rng;
  s ^= s << 13;
  s ^= s >>> 17;
  s ^= s << 5;
  holder.rng = s >>> 0;
  return holder.rng;
}

/** Целое от min до max включительно. */
export function randInt(holder, min, max) {
  const r = nextRng(holder);
  return max > min ? min + ((r >>> 4) % (max - min + 1)) : min;
}

export function chance(holder, percent) {
  return randInt(holder, 0, 99) < percent;
}
