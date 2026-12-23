#!/usr/bin/env node
/**
 * Проверка записей боёв: node tools/game-verify/verify.mjs replays.json [--all]
 * Файл — ответ заглушки /__mock/fights?token=…. Каждый бой проигрывается ядром заново (с солями сервера)
 * и сравнивается с итогом, который записал сервер. Код выхода 1, если есть несовпадения.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createFight, step } from '../../src/game/core/index.js';
import { CONFIG_VERSION, STEP_TICKS } from '../../src/game/core/constants.js';

const FIELDS = ['win', 'ticks', 'hp', 'hpMax', 'rounds'];
const MAX_TICKS = 20000;

/** Проигрывает запись до последнего тика: брошенный бой сравнивается с тем, на чём его бросили. */
function play({ seed, salts, player, opponent, level, log }) {
  const state = createFight({ seed, salts, player, opponent, level });
  log.forEach(([ticks, mask]) => {
    for (let i = 0; i < ticks && !state.result; i += 1) step(state, mask);
  });
  const [me] = state.fighters;

  return {
    win: Boolean(state.result?.win),
    ticks: state.tick,
    hp: Math.max(0, me.hp),
    hpMax: me.hpMax,
    rounds: state.round,
    over: Boolean(state.result),
  };
}

/** null — бой повторился, иначе { kind, text }. */
export function verifyFight(fight) {
  if (Number(fight.configVersion) !== CONFIG_VERSION)
    return {
      kind: 'version',
      text: `версия правил ${fight.configVersion}, у ядра ${CONFIG_VERSION} — проверить нельзя`,
    };
  const { log, salts, claimed } = fight;
  if (!claimed) return { kind: 'bad', text: 'нет записанного результата' };
  const row = (r) =>
    Array.isArray(r) &&
    r.length === 2 &&
    r.every(Number.isInteger) &&
    r[0] > 0 &&
    r[1] >= 0 &&
    r[1] < 64;
  if (!Array.isArray(log) || !log.every(row))
    return { kind: 'bad', text: 'запись ввода повреждена' };
  const sum = log.reduce((s, r) => s + r[0], 0);
  if (sum > MAX_TICKS)
    return { kind: 'bad', text: `запись слишком длинная: ${sum} тиков` };
  if (!Array.isArray(salts) || !salts.every(Number.isInteger))
    return { kind: 'bad', text: 'в записи нет солей' };
  const need = Math.trunc(Math.max(0, sum - 1) / STEP_TICKS);
  if (salts.length < need)
    return { kind: 'bad', text: `солей ${salts.length}, а нужно ${need}` };

  let real;
  try {
    real = play(fight);
  } catch (e) {
    return { kind: 'bad', text: e.message };
  }
  if (claimed.win && !real.over)
    return {
      kind: 'mismatch',
      text: 'победа записана, но в записи бой не окончен',
    };
  const diff = FIELDS.filter((key) => real[key] !== claimed[key]).map(
    (key) => `${key}: записано ${claimed[key]}, на деле ${real[key]}`,
  );
  if (sum !== real.ticks)
    diff.push(`в записи ${sum} тиков, бой идёт ${real.ticks}`);
  return diff.length ? { kind: 'mismatch', text: diff.join('; ') } : null;
}

export function verifyAll(data) {
  const fights = Array.isArray(data) ? data : data.fights;
  if (!Array.isArray(fights)) throw new Error('В файле нет списка fights');
  return fights.map((fight) => ({ fight, problem: verifyFight(fight) }));
}

function main(argv) {
  const file = argv.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error(
      'Использование: node tools/game-verify/verify.mjs <файл.json> [--all]',
    );
    return 2;
  }
  let rows;
  try {
    rows = verifyAll(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    console.error(`Не прочитать ${file}: ${e.message}`);
    return 2;
  }
  const bad = rows.filter((r) => r.problem && r.problem.kind !== 'version');
  const skipped = rows.filter((r) => r.problem?.kind === 'version');
  rows.forEach(({ fight, problem }) => {
    if (!problem && !argv.includes('--all')) return;
    const who = `бой ${fight.fightId}, уровень ${fight.level}`;
    console.log(
      `${problem ? 'НЕТ' : 'да '}  ${who}${problem ? `: ${problem.text}` : ''}`,
    );
  });
  console.log(
    `Боёв: ${rows.length}, повторились: ${rows.length - bad.length - skipped.length}, не повторились: ${bad.length}, другая версия правил: ${skipped.length}`,
  );
  return bad.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href)
  process.exitCode = main(process.argv.slice(2));
