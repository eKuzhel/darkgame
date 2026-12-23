import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { fetchBuffer, twice } from './download.js';

// Файлов может ещё не быть: glob вернёт только то, что реально лежит в папке
const FIGHTERS = import.meta.glob('../../assets/game/fighters/*.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});
const ANIMS = import.meta.glob('../../assets/game/anims/*.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});
const ARENA = import.meta.glob('../../assets/game/arena.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});
const EVENTS = import.meta.glob('../../assets/game/anims/events.json', {
  import: 'default',
  eager: true,
});

const byName = (map, name) => map[Object.keys(map).find((k) => k.endsWith(`/${name}`))] || null;

export const fighterUrl = (slug) => byName(FIGHTERS, `${slug}.glb`);
export const animsUrl = (style) => byName(ANIMS, `${style}.glb`);
export const ARENA_URL = byName(ARENA, 'arena.glb');

/** Таблица контактов `{ style: { clip: { contact, dur } } }`. */
export const CLIP_EVENTS = Object.values(EVENTS)[0] || {};

let loader = null;

async function loadOnce(url, onProgress) {
  const buf = await fetchBuffer(url, onProgress);
  if (!buf || buf.byteLength < 20 || new DataView(buf).getUint32(0, true) !== 0x46546c67) {
    return null;
  }
  if (!loader) loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(buf, '');
}

/**
 * Грузит GLB. Если файла нет, сайт отвечает своей страницей с кодом 200,
 * поэтому сначала смотрим на первые байты.
 * @returns {Promise<Object|null>} gltf или null, если грузить нечего. Обрыв и зависание сети — исключение
 * после второй попытки: такой ответ запоминать нельзя
 */
export async function loadGLB(url, onProgress) {
  return url ? twice(() => loadOnce(url, onProgress)) : null;
}

/**
 * Одна загрузка на ключ. Неудачная из памяти убирается: следующий бой попробует снова.
 * @returns {Promise<Object|null>} null — файла нет или он пока не загрузился
 */
export function remember(map, key, load) {
  if (!map.has(key)) {
    const job = load().catch((e) => {
      console.warn('[game] файл не загрузился, беру запасное', key, e?.message);
      if (map.get(key) === job) map.delete(key);
      return null;
    });
    map.set(key, job);
  }
  return map.get(key);
}
