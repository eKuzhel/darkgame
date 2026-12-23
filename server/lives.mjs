/**
 * Жизни считаются по запросу, без таймеров: в базе лежат число и точка отсчёта следующей жизни.
 * Состояние — { count, at }; at = null, когда все жизни на месте.
 */
export function currentLives(
  { lives, lives_at: at },
  { livesMax, regenSec },
  now,
) {
  if (at === null || lives >= livesMax) return { count: livesMax, at: null };
  const gained = Math.max(0, Math.trunc((now - at) / regenSec));
  const count = lives + gained;

  return count >= livesMax
    ? { count: livesMax, at: null }
    : { count, at: at + gained * regenSec };
}

export const spendLife = ({ count, at }, now) => ({
  count: count - 1,
  at: at ?? now,
});

/** Отсчёт до следующей жизни от возврата не сдвигается. */
export const refundLife = ({ count, at }, { livesMax }) =>
  count + 1 >= livesMax
    ? { count: livesMax, at: null }
    : { count: count + 1, at };
