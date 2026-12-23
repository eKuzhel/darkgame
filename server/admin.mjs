/**
 * Управление рейтингом: node server/admin.mjs list | export csv | hide <id> | unhide <id>
 * | rename <id> <ник> | lives <id> <n>. Сервер при этом можно не останавливать.
 */
import { existsSync } from 'node:fs';
import { config } from './config.mjs';
import { openDb } from './db.mjs';
import { moscowDate } from './game.mjs';
import { renamePlayer } from './players.mjs';
import { RATING_ORDER } from './rating.mjs';
import { MESSAGES } from './rules.mjs';

const USAGE = `node server/admin.mjs list              рейтинг, скрытые отмечены
node server/admin.mjs export csv        рейтинг для Excel, в стандартный вывод
node server/admin.mjs hide <id>         убрать игрока из рейтинга
node server/admin.mjs unhide <id>       вернуть
node server/admin.mjs rename <id> <ник>
node server/admin.mjs lives <id> <n>    сколько жизней сейчас`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

const [command, arg, ...rest] = process.argv.slice(2);
if (!existsSync(config.dbFile)) fail(`База не найдена: ${config.dbFile}`);
const db = openDb(config.dbFile);

/** Строки рейтинга вместе со скрытыми: у них место пустое. */
function ratingRows() {
  let place = 0;

  return db
    .all(`SELECT * FROM player WHERE best_score > 0 ORDER BY ${RATING_ORDER}`)
    .map((player) => {
      if (!player.hidden) place += 1;

      return {
        Место: player.hidden ? '' : place,
        id: player.id,
        Ник: player.name,
        Баллы: player.best_score,
        Боец: player.best_fighter,
        Поражений: player.best_losses,
        Дата: moscowDate(player.best_at),
        Скрыт: player.hidden ? 'да' : '',
      };
    });
}

function csvCell(value) {
  // ник вида «-1+2» Excel посчитал бы формулой
  const text = String(value).replace(/^(?=[=+\-@\t\r])/, "'");

  return `"${text.replaceAll('"', '""')}"`;
}

function exportCsv() {
  const rows = ratingRows();
  const head = [
    'Место',
    'id',
    'Ник',
    'Баллы',
    'Боец',
    'Поражений',
    'Дата',
    'Скрыт',
  ];
  const lines = [head, ...rows.map((row) => head.map((name) => row[name]))];
  process.stdout.write(
    `\uFEFF${lines.map((line) => line.map(csvCell).join(';')).join('\r\n')}\r\n`,
  );
}

function findPlayer() {
  const player = /^\d+$/.test(arg || '')
    ? db.get('SELECT * FROM player WHERE id = ?', Number(arg))
    : null;

  return player || fail(`Игрок не найден: ${arg ?? 'не указан id'}`);
}

function setHidden(hidden) {
  const player = findPlayer();
  db.run('UPDATE player SET hidden = ? WHERE id = ?', hidden, player.id);
  console.log(
    `${player.name}: ${hidden ? 'скрыт из рейтинга' : 'снова в рейтинге'}`,
  );
}

const COMMANDS = {
  list: () => console.table(ratingRows()),
  export: () => (arg === 'csv' ? exportCsv() : fail(USAGE)),
  hide: () => setHidden(1),
  unhide: () => setHidden(0),
  rename() {
    const player = findPlayer();
    const { code, data } = db.transaction(() =>
      renamePlayer(db, player, rest.join(' ')),
    );
    if (code) fail(MESSAGES[code]);
    console.log(`${player.name} → ${data.player.name}`);
  },
  lives() {
    const player = findPlayer();
    const count = /^\d+$/.test(rest[0] || '') ? Number(rest[0]) : -1;
    if (count < 0 || count > config.livesMax)
      fail(`Жизней может быть от 0 до ${config.livesMax}`);
    db.run(
      'UPDATE player SET lives = ?, lives_at = ? WHERE id = ?',
      count,
      count < config.livesMax ? Math.floor(Date.now() / 1000) : null,
      player.id,
    );
    console.log(`${player.name}: жизней ${count}`);
  },
};

(COMMANDS[command] || (() => fail(USAGE)))();
db.close();
