export const TICK_RATE = 60;
/** 1 логическая единица = 256 в состоянии боя (x, y, vx, vy и координаты событий). */
export const UNIT = 256;
/** Размеры мира в логических единицах, y растёт вверх. */
export const WORLD = { width: 960, floor: 0, minX: 40, maxX: 920, maxGap: 420 };
export const INPUT = {
  LEFT: 1,
  RIGHT: 2,
  UP: 4,
  ATTACK: 8,
  BLOCK: 16,
  SPECIAL: 32,
};
export const INPUT_ALL = 63;
/** Меняется при любой правке, после которой старые записи боёв перестают повторяться. */
export const CONFIG_VERSION = 2;
/** Через сколько тиков в ГСЧ боя подмешивается следующая соль сервера. */
export const STEP_TICKS = 90;
export const BOSS_LEVEL = 12;
