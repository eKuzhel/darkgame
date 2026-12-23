import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Время везде в unix-секундах. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS player (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  lives INTEGER NOT NULL,
  lives_at INTEGER,
  best_score INTEGER NOT NULL DEFAULT 0,
  best_losses INTEGER NOT NULL DEFAULT 0,
  best_at INTEGER,
  best_level INTEGER,
  best_completed INTEGER,
  best_fighter TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS player_rating
  ON player (hidden, best_score DESC, best_losses, best_at, id);

CREATE TABLE IF NOT EXISTS run (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL REFERENCES player (id),
  fighter TEXT NOT NULL,
  opponents TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  score INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  results TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS run_player ON run (player_id, id);

-- closed: код отказа тому, кто придёт в закрытый бой; NULL — бой идёт
-- response: ответ finish-fight, повтор получает его слово в слово
CREATE TABLE IF NOT EXISTS fight (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL REFERENCES player (id),
  run_id INTEGER NOT NULL REFERENCES run (id),
  idempotency_key TEXT NOT NULL,
  config_version INTEGER NOT NULL,
  level INTEGER NOT NULL,
  fighter TEXT NOT NULL,
  opponent TEXT NOT NULL,
  seed INTEGER NOT NULL,
  salt_key TEXT NOT NULL,
  log TEXT NOT NULL DEFAULT '[]',
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed TEXT,
  closed_at INTEGER,
  response TEXT,
  UNIQUE (player_id, idempotency_key)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS fight_open ON fight (player_id) WHERE closed IS NULL;
`;

/** Открывает базу и создаёт таблицы. transaction(fn) — всё или ничего, исключение откатывает. */
export function openDb(file) {
  if (file !== ':memory:')
    mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  // рядом с сервером базу правит admin.mjs: ждём друг друга, а не падаем
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec(SCHEMA);

  const statements = new Map();
  const prepare = (sql) => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));

    return statements.get(sql);
  };

  return {
    get: (sql, ...params) => prepare(sql).get(...params),
    all: (sql, ...params) => prepare(sql).all(...params),
    run: (sql, ...params) => prepare(sql).run(...params),
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        db.exec('COMMIT');

        return result;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
