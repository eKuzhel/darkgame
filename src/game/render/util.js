// Мелкая математика и уборка ресурсов.
// rng, damp, smooth: из Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT.
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const saturate = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
export const easeOut = (t) => 1 - (1 - t) ** 3;

/** Случайность только для картинки: бой про неё не знает. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Координаты в состоянии боя целые: 256 на одну логическую единицу. */
export { UNIT } from '../core/constants.js';

/** Логические единицы → метры сцены: центр площадки в нуле, 100 единиц = 1 м. */
export const worldX = (x) => (x - 480) / 100;
export const worldY = (y) => y / 100;

export function disposeMaterial(m) {
  Object.keys(m).forEach((k) => {
    const v = m[k];
    if (v && v.isTexture && !v.userData.shared) v.dispose();
  });
  m.dispose();
}

/** Освобождает геометрию, материалы и скелеты всего поддерева. */
export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.skeleton) o.skeleton.dispose();
    if (o.material)
      (Array.isArray(o.material) ? o.material : [o.material]).forEach(disposeMaterial);
    if (o.isInstancedMesh) o.dispose();
  });
}

/** Отдать управление странице и продолжить. Кадра не ждём: в скрытой вкладке его не будет. */
export const breath = (ms = 0) =>
  new Promise((ok) => {
    setTimeout(ok, ms);
  });
