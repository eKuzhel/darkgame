/**
 * Игра для автопроверки: обычный dev-сервер плюс подмена зависимостей сессии (hook.js).
 * Сам код игры ничего о проверке не знает, поэтому в прод попасть нечему.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import base from '../../vite.config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const DEPS =
  '{ createFight, step, createRecorder, createRenderer, createInput }';

const hookSession = () => ({
  name: 'game-e2e-hook',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/src/game/session/index.js')) return null;
    if (!code.includes(DEPS))
      throw new Error('session/index.js изменился, поправь DEPS');

    return `import { wrapDeps } from '/tools/game-e2e/hook.js';\n${code.replace(DEPS, `wrapDeps(${DEPS})`)}`;
  },
});

export default defineConfig({
  ...base,
  root,
  // у каждого порта свой кеш: части проверки идут рядом
  cacheDir: path.join(
    root,
    `node_modules/.vite-e2e-${process.env.E2E_PORT || 5422}`,
  ),
  server: { ...base.server, host: '127.0.0.1', strictPort: true, hmr: false },
  plugins: [hookSession(), ...base.plugins],
});
