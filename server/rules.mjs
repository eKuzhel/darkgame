/**
 * Правила сервера из раздела 6 src/game/SPEC.md: баллы, соли, приём записи, результат из повтора.
 * Ими же пользуется заглушка tools/game-mock.
 */
import { createHmac } from 'node:crypto';
import {
  BOSS_LEVEL,
  INPUT_ALL,
  STEP_TICKS,
  TICK_RATE,
} from '../src/game/core/constants.js';
import { createFight, step } from '../src/game/core/index.js';

export const LIMITS = {
  fightTtlSec: 1200,
  ticksMaxPerRound: 5400,
  timeToleranceSec: 3,
  logMaxBytes: 262144,
  // дальше принятого клиент уйти не может: солей на это нет
  aheadTicks: 2 * STEP_TICKS,
};

export const MESSAGES = {
  season_closed: 'Турнир сейчас закрыт.',
  no_lives: 'Жизни закончились. Подожди, пока восстановятся.',
  run_not_found: 'Забег не найден. Выбери бойца и начни новый.',
  run_active: 'У тебя уже есть незаконченный забег.',
  run_completed: 'Этот забег уже пройден. Начни новый.',
  fight_not_found: 'Бой не найден.',
  fight_expired: 'Время боя вышло, засчитано поражение.',
  fight_finished: 'Этот бой уже закончен.',
  bad_fighter: 'Такого бойца нет.',
  bad_result: 'Не удалось принять результат боя.',
  config_outdated: 'Игра обновилась. Перезагрузи страницу.',
  too_fast: 'Бой закончился слишком быстро. Попробуй ещё раз.',
  step_conflict: 'Этот бой уже идёт в другой вкладке или на другом устройстве.',
  bad_name: 'Ник от 2 до 20 символов: буквы, цифры, пробел, точка, дефис и _.',
  name_taken: 'Этот ник уже занят.',
};

export const NO_SCORE = { base: 0, level: 0, hp: 0, time: 0 };

export function winBreakdown({ level, hp, hpMax, ticks }) {
  // время даётся на раунды, нужные для победы: третий раунд с боссом его не добавляет
  const seconds = level === BOSS_LEVEL ? 120 : 60;
  const left = Math.trunc(Math.max(0, seconds * TICK_RATE - ticks) / TICK_RATE);

  return {
    base: level === BOSS_LEVEL ? 3000 : 500,
    level: 100 * level,
    hp: Math.round((500 * hp) / hpMax),
    time: 5 * Math.min(60, left),
  };
}

export const total = (breakdown) =>
  Object.values(breakdown).reduce((sum, value) => sum + value, 0);

/** Лучше ли забег прежнего рекорда: больше баллов, при равенстве меньше поражений. */
export const isBetter = (run, best) =>
  run.score > (best?.score || 0) ||
  (run.score > 0 && run.score === best?.score && run.losses < best.losses);

/** Соль номер index (с нуля): первые 4 байта HMAC без знакового бита. */
export const saltAt = (key, index) =>
  // eslint-disable-next-line no-bitwise
  createHmac('sha256', key).update(String(index)).digest().readUInt32BE(0) &
  0x7fffffff;

/** Соли, которые можно показать клиенту, когда принято ticks тиков записи. */
export const saltsFor = (key, ticks) =>
  Array.from({ length: Math.trunc(ticks / STEP_TICKS) + 1 }, (_, index) =>
    saltAt(key, index),
  );

/** Самая длинная возможная запись: у босса до трёх раундов. */
export const ticksMax = (level) =>
  LIMITS.ticksMaxPerRound * (level === BOSS_LEVEL ? 3 : 1);

export const logTicks = (log) => log.reduce((sum, [count]) => sum + count, 0);

function parseLog(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > LIMITS.logMaxBytes)
    return null;
  try {
    const log = JSON.parse(raw);
    const isRow = (row) =>
      Array.isArray(row) &&
      row.length === 2 &&
      row.every(Number.isInteger) &&
      row[0] >= 1 &&
      row[0] <= ticksMax(BOSS_LEVEL) &&
      row[1] >= 0 &&
      row[1] <= INPUT_ALL;

    return Array.isArray(log) && log.length && log.every(isRow) ? log : null;
  } catch {
    return null;
  }
}

/** Кусок записи от тика from до тика to, соседние одинаковые маски склеены. */
export function cutLog(log, from, to) {
  const out = [];
  let at = 0;
  log.forEach(([count, mask]) => {
    const size = Math.min(at + count, to) - Math.max(at, from);
    at += count;
    if (size <= 0) return;
    const last = out.at(-1);
    if (last?.[1] === mask) last[0] += size;
    else out.push([size, mask]);
  });

  return out;
}

const joinLogs = (a, b) => cutLog([...a, ...b], 0, Infinity);

/**
 * Присоединяет присланный кусок к принятой записи.
 * fight — { level, startedAt (unix), log }, input — { from, log } как прислал клиент,
 * final — хвост из finish-fight, speed — во сколько раз ускорен бой (только для автопроверок).
 * Возвращает { error } или { log } со всей записью.
 */
export function acceptLog(
  fight,
  input,
  now,
  { final = false, speed = 1 } = {},
) {
  const from = /^\d+$/.test(String(input.from ?? '')) ? Number(input.from) : -1;
  const accepted = logTicks(fight.log);
  const piece = parseLog(input.log);
  if (!piece || from < 0 || from > accepted) return { error: 'bad_result' };

  const end = from + logTicks(piece);
  if (
    (!final && (from % STEP_TICKS || end % STEP_TICKS)) ||
    end > accepted + LIMITS.aheadTicks
  )
    return { error: 'bad_result' };

  const common = Math.min(end, accepted);
  const same =
    JSON.stringify(cutLog(piece, 0, common - from)) ===
    JSON.stringify(cutLog(fight.log, from, common));
  if (!same) return { error: 'step_conflict' };

  const log = joinLogs(fight.log, cutLog(piece, common - from, Infinity));
  const ticks = logTicks(log);
  if (ticks > ticksMax(fight.level)) return { error: 'bad_result' };
  const played = (now - fight.startedAt) * speed + LIMITS.timeToleranceSec;
  if (played * TICK_RATE < ticks) return { error: 'too_fast' };

  return { log };
}

/**
 * Итог боя по полной записи: сервер проигрывает её сам, словам клиента не верит. Не окончен — игрок сдался.
 * fight — { seed, player, opponent, level }, claimed — `win` или `loss` от клиента.
 * Возвращает { error } или { data: { won, ticks, hp, hpMax, rounds } }.
 */
export function judge(fight, salts, log, claimed) {
  const state = createFight({ ...fight, salts });
  const length = logTicks(log);
  log.forEach(([count, mask]) => {
    for (let i = 0; i < count && !state.result; i += 1) step(state, mask);
  });
  const won = Boolean(state.result?.win);
  if ((claimed === 'win' && !won) || state.tick !== length)
    return { error: 'bad_result' };
  const [me] = state.fighters;

  return {
    data: {
      won,
      ticks: state.tick,
      hp: Math.max(0, me.hp),
      hpMax: me.hpMax,
      rounds: state.round,
    },
  };
}
