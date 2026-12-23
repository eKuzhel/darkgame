/** Настройки из переменных окружения. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function number(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`${name}: нужно целое число от 1`);

  return value;
}

export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: number('PORT', 8080),
  dbFile: process.env.DB_FILE || path.join(root, 'data/darkgame.sqlite'),
  dist: path.join(root, 'dist'),
  livesMax: number('LIVES_MAX', 5),
  lifeRegenMin: number('LIFE_REGEN_MIN', 30),
  // сколько новых игроков можно завести с одного адреса
  playersPerHour: number('PLAYERS_PER_HOUR', 10),
};
