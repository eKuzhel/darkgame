/**
 * Ядро боя: чистый целочисленный JS без внешних зависимостей, работает и в Node.
 *
 * x, y, vx, vy в состоянии и x, y в событиях — в 1/256 логической единицы (UNIT).
 * timer — в тиках. actionTick === замах приёма — первый активный тик; actionLen 0 — действие зациклено.
 * combo — сколько ударов подряд нанёс этот боец.
 * После появления state.result step можно звать дальше (доиграть позы), но писать ввод уже не надо.
 */
export {
  TICK_RATE,
  UNIT,
  WORLD,
  INPUT,
  CONFIG_VERSION,
  BOSS_LEVEL,
  STEP_TICKS,
} from './constants.js';
export { RULES, PHYSICS, MOVES, SPECIAL } from './config.js';
export { FIGHTERS, PLAYABLE, BOSS, getFighter } from './fighters.js';
export { createFight, needsSalt, step } from './simulation.js';
export { createRecorder } from './recorder.js';
export { replay } from './replay.js';
