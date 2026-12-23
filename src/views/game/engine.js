/**
 * Движок и Three.js весят больше всего остального, поэтому грузятся только на выборе бойца и в бою.
 */
const cache = {};

function once(key, load) {
  if (!cache[key]) {
    cache[key] = load().catch((error) => {
      // Сам браузер неудачный импорт помнит до перезагрузки страницы, повтор почти всегда вернёт
      // ту же ошибку. Поэтому экраны после неё просят обновить страницу, а не попробовать ещё раз.
      delete cache[key];
      throw error;
    });
  }

  return cache[key];
}

export const loadRender = () => once('render', () => import('@/game/render'));
export const loadSession = () => once('session', () => import('@/game/session'));
export const loadAudio = () => once('audio', () => import('@/game/audio'));

/** Своя проверка, чтобы не тянуть Three.js ради ответа «нет». */
export function hasWebGL() {
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();

    return Boolean(context);
  } catch {
    return false;
  }
}
