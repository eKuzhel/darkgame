import { createHash, randomBytes } from 'node:crypto';
import { cleanName, nameKey } from './names.mjs';

const hash = (token) => createHash('sha256').update(token).digest('hex');
const playerView = ({ id, name }) => ({ id, name });

export const findByToken = (db, token) =>
  (token && db.get('SELECT * FROM player WHERE token_hash = ?', hash(token))) ||
  null;

/** { name, key } или { code }. id — чей это ник: свой можно переписать другим регистром. */
function checkName(db, raw, id = 0) {
  const name = cleanName(raw);
  if (!name) return { code: 'bad_name' };
  const key = nameKey(name);
  const owner = db.get('SELECT id FROM player WHERE name_key = ?', key);

  return owner && owner.id !== id ? { code: 'name_taken' } : { name, key };
}

/** Токен виден один раз, в этом ответе: в базе только его SHA-256. */
export function createPlayer(db, rawName, livesMax, now) {
  const { code, name, key } = checkName(db, rawName);
  if (code) return { code };
  const token = randomBytes(32).toString('base64url');
  const { lastInsertRowid } = db.run(
    `INSERT INTO player (name, name_key, token_hash, created_at, lives)
     VALUES (?, ?, ?, ?, ?)`,
    name,
    key,
    hash(token),
    now,
    livesMax,
  );

  return { data: { token, player: { id: Number(lastInsertRowid), name } } };
}

export const getPlayer = (player) => ({
  data: { player: playerView(player) },
});

export function renamePlayer(db, player, rawName) {
  const { code, name, key } = checkName(db, rawName, player.id);
  if (code) return { code };
  db.run(
    'UPDATE player SET name = ?, name_key = ? WHERE id = ?',
    name,
    key,
    player.id,
  );

  return { data: { player: { id: player.id, name } } };
}
