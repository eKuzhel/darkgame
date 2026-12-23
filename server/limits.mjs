import { isIP, isIPv6 } from 'node:net';

const HOUR = 3600e3;
const SWEEP_SIZE = 10000;

/** Ведро: size запросов сразу, потом по одному за каждые periodMs / size. */
function createBucket(size, periodMs) {
  const used = new Map();
  const level = (key, now) => {
    const last = used.get(key);

    return last
      ? Math.max(0, last.level - ((now - last.at) * size) / periodMs)
      : 0;
  };

  return {
    isFull: (key, now) => level(key, now) + 1 > size,
    add(key, now) {
      if (used.size >= SWEEP_SIZE)
        used.forEach((_, old) => {
          if (!level(old, now)) used.delete(old);
        });
      used.set(key, { level: level(key, now) + 1, at: now });
    },
  };
}

/**
 * Бой шлёт запрос раз в полторы секунды, а за одним адресом мобильного оператора сидят многие:
 * 2400 в минуту — это около 60 боёв одновременно.
 */
export const createLimits = ({ playersPerHour }) => ({
  posts: createBucket(2400, 60e3),
  players: createBucket(playersPerHour, HOUR),
});

/** Адрес игрока. Заголовку верим: порт открыт только nginx на этом же сервере. */
export function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .at(-1)
    .trim();
  const ip = isIP(forwarded) ? forwarded : req.socket.remoteAddress || '';
  if (!isIPv6(ip) || ip.startsWith('::ffff:')) return ip;

  // у одного человека вся подсеть /64, поэтому считаем её одним адресом
  const [head, tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  const rest = tail ? tail.split(':') : [];
  while (tail !== undefined && groups.length + rest.length < 8)
    groups.push('0');

  return [...groups, ...rest]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
}
