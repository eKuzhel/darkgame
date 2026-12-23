/** 1:05:09 или 17:34 */
export function formatClock(seconds) {
  const total = Math.max(0, Math.ceil(seconds));
  const pad = (number) => String(number).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const tail = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;

  return hours ? `${hours}:${tail}` : tail;
}

/** Часы и минуты по времени устройства */
export const formatTime = (unix) =>
  new Date(unix * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

export function formatScore(value) {
  return Math.round(Number(value) || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
}

/** 1 бой, 2 боя, 5 боёв */
function declOfNum(count, [one, few, many]) {
  const tail = count % 100;
  if (tail > 10 && tail < 20) return many;
  if (tail % 10 === 1) return one;

  return tail % 10 > 1 && tail % 10 < 5 ? few : many;
}

export const pluralize = (count, words) => `${count}\u00A0${declOfNum(count, words)}`;

export const scoreText = (value) =>
  `${formatScore(value)}\u00A0${declOfNum(Math.round(Number(value) || 0), ['балл', 'балла', 'баллов'])}`;

export const lossesText = (count) =>
  count ? pluralize(count, ['поражение', 'поражения', 'поражений']) : 'без поражений';
