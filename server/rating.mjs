/** Рейтинг: лучший забег каждого, кто не скрыт. Больше баллов → меньше поражений → раньше набрал. */
const VISIBLE = 'hidden = 0 AND best_score > 0';
export const RATING_ORDER = 'best_score DESC, best_losses, best_at, id';

const bestFields = (player) => ({
  score: player.best_score,
  level: player.best_level,
  losses: player.best_losses,
  completed: Boolean(player.best_completed),
  fighter: player.best_fighter,
});

/** Лучший забег игрока; rank = null, если он скрыт. */
export function bestView(db, player) {
  if (!player?.best_score) return null;
  const { place } = db.get(
    `SELECT COUNT(*) + 1 AS place FROM player
     WHERE ${VISIBLE} AND (-best_score, best_losses, best_at, id) < (?, ?, ?, ?)`,
    -player.best_score,
    player.best_losses,
    player.best_at,
    player.id,
  );

  return { ...bestFields(player), rank: player.hidden ? null : place };
}

export function leaderboard(db, me, { limit, offset }) {
  const rows = db.all(
    `SELECT * FROM player WHERE ${VISIBLE} ORDER BY ${RATING_ORDER} LIMIT ? OFFSET ?`,
    limit,
    offset,
  );
  const { total } = db.get(
    `SELECT COUNT(*) AS total FROM player WHERE ${VISIBLE}`,
  );

  return {
    items: rows.map((row, index) => ({
      rank: offset + index + 1,
      name: row.name,
      ...bestFields(row),
      isMe: row.id === me?.id,
    })),
    total,
    me: bestView(db, me),
  };
}
