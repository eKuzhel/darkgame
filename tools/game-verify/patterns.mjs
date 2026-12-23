#!/usr/bin/env node
/* eslint-disable no-bitwise */
/**
 * Поиск лазеек: node tools/game-verify/patterns.mjs [дрожание] [--levels 8,11,12]
 * Перебирает повторяющиеся рисунки нажатий вслепую (n лёгких, тяжёлый в конце, пауза с кнопкой
 * или без) и показывает, какие из них слишком часто бьют ИИ на уровнях 8, 11 и против босса.
 * Дрожание — разброс паузы в тиках, у живого человека не меньше 5; каждое нажатие плывёт на треть
 * от него. 0 — точность макроса. Лучшие рисунки перепроверяются на большом числе боёв:
 * максимум из сотен коротких замеров всегда завышен.
 */
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import {
  createFight,
  step,
  PLAYABLE,
  BOSS,
} from '../../src/game/core/index.js';
import { randInt, seedRng } from '../../src/game/core/rng.js';

const FIGHTS = 36;
const RETRY = 480;
const TOP = 6;
/** Больше этого вслепую у босса выигрывать нельзя, %. */
export const BOSS_LIMIT = 15;
const HOLDS = { ничего: 0, вперёд: 2, блок: 16, назад: 1 };

function script(n, heavy, hold, wait) {
  const steps = [];
  for (let i = 0; i < n; i += 1)
    steps.push(
      ...(heavy && i === n - 1
        ? [[8, 30]]
        : [
            [8, 3],
            [0, 6],
          ]),
    );
  steps.push([hold, wait]);
  return steps;
}

/** Все рисунки: число ударов, тяжёлый в конце, чем заполнена пауза и сколько она длится. */
export function allPatterns() {
  const list = [];
  [1, 2, 3].forEach((n) =>
    [false, true].forEach((heavy) =>
      Object.keys(HOLDS).forEach((name) => {
        for (let wait = 4; wait <= 60; wait += 4)
          list.push({
            name: `${n} уд.${heavy ? ' + тяжёлый' : ''}, ${name} ${wait}`,
            steps: script(n, heavy, HOLDS[name], wait),
          });
      }),
    ),
  );
  return list;
}

export function winRate({ steps, level, jitter, fights, from = 0 }) {
  let won = 0;
  for (let i = from; i < from + fights; i += 1) {
    const state = createFight({
      seed: i * 31 + 7,
      player: PLAYABLE[i % 12].slug,
      opponent:
        level === 12
          ? BOSS.slug
          : PLAYABLE[(i + 1 + (Math.trunc(i / 12) % 11)) % 12].slug,
      level,
    });
    const rng = { rng: seedRng(i + 1) };
    let at = 0;
    let left = steps[0][1];
    while (!state.result) {
      step(state, steps[at][0]);
      left -= 1;
      if (left <= 0) {
        at = (at + 1) % steps.length;
        const by =
          at === steps.length - 1 ? jitter : Math.trunc((jitter + 1) / 3);
        left = Math.max(1, steps[at][1] + randInt(rng, -by, by));
      }
    }
    won += state.result.win ? 1 : 0;
  }
  return (won * 100) / fights;
}

if (!isMainThread) {
  parentPort.on('message', (job) => {
    if (!job) process.exit(0);
    parentPort.postMessage({ id: job.id, rate: winRate(job) });
  });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const jitter = Number(args[0]?.startsWith('--') ? 5 : (args[0] ?? 5));
  const flag = args.indexOf('--levels');
  const levels = (flag < 0 ? '8,11,12' : args[flag + 1]).split(',').map(Number);

  const pool = Array.from(
    { length: 4 },
    () => new Worker(fileURLToPath(import.meta.url)),
  );
  const measure = (jobs) => {
    const rates = [];
    let next = 0;
    return Promise.all(
      pool.map(
        (w) =>
          new Promise((resolve, reject) => {
            const give = () => {
              if (next < jobs.length) {
                w.postMessage({ id: next, ...jobs[next] });
                next += 1;
              } else resolve();
            };
            w.removeAllListeners();
            w.on('message', ({ id, rate }) => {
              rates[id] = rate;
              give();
            });
            w.on('error', reject);
            give();
          }),
      ),
    ).then(() => rates);
  };

  const patterns = allPatterns();
  console.log(
    `Рисунков ${patterns.length}, дрожание ±${jitter} тиков, % побед, лучшие перепроверены на ${RETRY} боях`,
  );
  let bossBest = 0;
  for (let k = 0; k < levels.length; k += 1) {
    const level = levels[k];
    // eslint-disable-next-line no-await-in-loop
    const rough = await measure(
      patterns.map((p) => ({ ...p, level, jitter, fights: FIGHTS })),
    );
    const best = patterns
      .map((p, i) => ({ ...p, rough: rough[i] }))
      .sort((a, b) => b.rough - a.rough)
      .slice(0, TOP);
    // eslint-disable-next-line no-await-in-loop
    const exact = await measure(
      best.map((p) => ({ ...p, level, jitter, fights: RETRY, from: 1000 })),
    );
    console.log(`\nПротив ${level === 12 ? 'босса' : `уровня ${level}`}:`);
    best
      .map((p, i) => ({ ...p, rate: exact[i] }))
      .sort((a, b) => b.rate - a.rate)
      .forEach((p) =>
        console.log(`  ${p.rate.toFixed(1).padStart(5)}  ${p.name}`),
      );
    if (level === 12) bossBest = Math.max(...exact);
  }
  pool.forEach((w) => w.postMessage(null));
  if (jitter >= 5 && bossBest > BOSS_LIMIT) {
    console.log(`\nВне цели: вслепую босса бьют чаще ${BOSS_LIMIT}%`);
    process.exitCode = 1;
  }
}
