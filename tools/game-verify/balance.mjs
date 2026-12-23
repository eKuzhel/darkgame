#!/usr/bin/env node
/* eslint-disable no-param-reassign */
/**
 * Баланс: node tools/game-verify/balance.mjs [--fights 40] [--ladder 10] [--workers 4] [--mirror-level 8]
 *   --fights  боёв на каждую пару и сторону в зеркальной матрице
 *   --ladder  боёв на каждого бойца против каждого соперника на каждом уровне для скриптов
 *   --only mirror|ladder
 *   --players casual,good   только эти игроки, без проверки целей
 * Матрица: оба бойца под одним и тем же ИИ без поправок здоровья и урона.
 * Лестница: долбёжка и модели людей (players.mjs) против уровней 1–12.
 */
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  createFight,
  step,
  PLAYABLE,
  BOSS,
} from '../../src/game/core/index.js';
import { createBrain, observe, think } from '../../src/game/core/ai.js';
import { getFighter } from '../../src/game/core/fighters.js';
import { randInt, seedRng } from '../../src/game/core/rng.js';
import { PLAYERS } from './players.mjs';

const LIMIT = 13000;

function run(state, input) {
  let left = LIMIT;
  while (!state.result && left > 0) {
    step(state, input(state));
    left -= 1;
  }
  if (!state.result) throw new Error('Бой не закончился');
  return state.result;
}

function mirrorFight(a, b, seed, level) {
  const state = createFight({
    seed,
    player: a,
    opponent: b,
    level,
    mirror: true,
  });
  const brain = createBrain(level, getFighter(a));
  const rng = { rng: seedRng(seed * 7 + 3) };
  return run(state, (s) => {
    if (s.phase !== 'fight') return 0;
    observe(brain, s, 0);
    const mask = think(brain, rng, s, 0);
    // отбив только по броску, как у бота
    if (s.fighters[0].blockAge === 0 && !brain.guardRoll)
      s.fighters[0].parryWindow = -1;
    return mask;
  });
}

function work(job) {
  if (job.type === 'mirror') {
    const out = [];
    for (let i = 0; i < job.fights; i += 1) {
      const r = mirrorFight(job.a, job.b, job.seed + i, job.level);
      out.push([r.win ? 1 : 0, r.ticks]);
    }
    return out;
  }
  const out = [];
  const foes =
    job.level === 12 ? [BOSS] : PLAYABLE.filter((f) => f.slug !== job.a);
  const repeats = job.level === 12 ? job.fights * 11 : job.fights;
  foes.forEach((foe, k) => {
    for (let i = 0; i < repeats; i += 1) {
      const seed = job.seed + k * 1000 + i;
      const state = createFight({
        seed,
        player: job.a,
        opponent: foe.slug,
        level: job.level,
      });
      const r = run(state, PLAYERS[job.player](seed + 77));
      out.push([r.win ? 1 : 0, r.ticks, Math.round((r.hp * 100) / r.hpMax)]);
    }
  });
  return out;
}

if (!isMainThread) {
  parentPort.on('message', (job) => {
    if (!job) process.exit(0);
    parentPort.postMessage({ id: job.id, out: work(job) });
  });
} else {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const fights = Number(arg('fights', 40));
  const ladder = Number(arg('ladder', 10));
  const level = Number(arg('mirror-level', 8));
  const only = arg('only', '');
  const workers = Math.min(4, Number(arg('workers', 4)));
  const started = performance.now();

  const jobs = [];
  if (only !== 'ladder')
    PLAYABLE.forEach((a, i) =>
      PLAYABLE.forEach((b, j) => {
        if (i !== j)
          jobs.push({
            type: 'mirror',
            a: a.slug,
            b: b.slug,
            fights,
            level,
            seed: 100000 + i * 5000 + j * 200,
          });
      }),
    );
  if (only !== 'mirror')
    Object.keys(PLAYERS).forEach((player, p) => {
      for (let l = 1; l <= 12; l += 1)
        PLAYABLE.forEach((a, i) =>
          jobs.push({
            type: 'ladder',
            player,
            a: a.slug,
            level: l,
            fights: ladder,
            seed: (p + 1) * 1e7 + l * 200000 + i * 14000,
          }),
        );
    });
  jobs.forEach((job, id) => Object.assign(job, { id }));

  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from(
      { length: workers },
      () =>
        new Promise((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData });
          const give = () => {
            if (next < jobs.length) {
              w.postMessage(jobs[next]);
              next += 1;
            } else {
              w.postMessage(null);
              resolve();
            }
          };
          w.on('message', ({ id, out }) => {
            results[id] = out;
            give();
          });
          w.on('error', reject);
          give();
        }),
    ),
  );

  const pct = (n, d) => (d ? Math.round((n * 1000) / d) / 10 : 0);
  const pad = (s, n) => String(s).padStart(n);
  const median = (list) => {
    const s = [...list].sort((x, y) => x - y);
    return s[Math.trunc(s.length / 2)] || 0;
  };
  let total = 0;
  const problems = [];

  if (only !== 'ladder') {
    const cell = {};
    const ticks = [];
    jobs.forEach((job, id) => {
      if (job.type !== 'mirror') return;
      results[id].forEach(([win, t]) => {
        ticks.push(t);
        total += 1;
        const [x, y] = win ? [job.a, job.b] : [job.b, job.a];
        cell[x] = cell[x] || {};
        cell[x][y] = (cell[x][y] || 0) + 1;
      });
    });
    console.log(
      `\nЗеркальная матрица, ИИ уровня ${level} с обеих сторон, % побед строки над столбцом`,
    );
    console.log(
      `${pad('', 15)}${PLAYABLE.map((f) => pad(f.slug.slice(0, 6), 7)).join('')}   итого`,
    );
    PLAYABLE.forEach((a) => {
      let won = 0;
      let all = 0;
      const row = PLAYABLE.map((b) => {
        if (a === b) return pad('·', 7);
        const w = cell[a.slug]?.[b.slug] || 0;
        const l = cell[b.slug]?.[a.slug] || 0;
        won += w;
        all += w + l;
        return pad(Math.round(pct(w, w + l)), 7);
      });
      const share = pct(won, all);
      if (share < 43 || share > 57)
        problems.push(`${a.slug}: ${share}% в матрице`);
      console.log(`${pad(a.slug, 15)}${row.join('')}   ${share}%`);
    });
    const s = [...ticks].sort((x, y) => x - y);
    const at = (q) => (s[Math.trunc(s.length * q)] / 60).toFixed(1);
    console.log(
      `Длительность, с: 10% ${at(0.1)}, медиана ${at(0.5)}, 90% ${at(0.9)}`,
    );
  }

  if (only !== 'mirror') {
    console.log('\nИгроки против уровней: % побед (медиана секунд)');
    console.log(
      `${pad('', 10)}${Array.from({ length: 12 }, (_, i) => pad(i + 1, 10)).join('')}`,
    );
    const rates = {};
    const seconds = {};
    const byFighter = {};
    Object.keys(PLAYERS).forEach((player) => {
      const row = [];
      for (let l = 1; l <= 12; l += 1) {
        const list = [];
        jobs.forEach((job, id) => {
          if (job.player !== player || job.level !== l) return;
          list.push(...results[id]);
          const key = `${player}|${job.a}`;
          byFighter[key] = byFighter[key] || {};
          byFighter[key][l] = pct(
            results[id].filter((r) => r[0]).length,
            results[id].length,
          );
        });
        total += list.length;
        const rate = pct(list.filter((r) => r[0]).length, list.length);
        row.push([rate, (median(list.map((r) => r[1])) / 60).toFixed(0)]);
      }
      rates[player] = row.map((r) => r[0]);
      seconds[player] = row.map((r) => Number(r[1]));
      console.log(
        `${pad(player, 10)}${row.map(([r, t]) => pad(`${r} (${t})`, 10)).join('')}`,
      );
    });

    // пять жизней: победа возвращает жизнь, значит забег кончается на пятом поражении
    console.log(
      '\nЗабег на пять жизней: где кончается (10% / медиана / 90%), прошли 5-й уровень, дошли до босса, побили босса',
    );
    const runs = {};
    Object.keys(rates).forEach((player) => {
      const rng = { rng: seedRng(1) };
      const ends = [];
      for (let i = 0; i < 12000; i += 1) {
        const mine = byFighter[`${player}|${PLAYABLE[i % 12].slug}`];
        let lvl = 1;
        let lives = 5;
        while (lives > 0 && lvl <= 12) {
          if (randInt(rng, 0, 999) < mine[lvl] * 10) lvl += 1;
          else lives -= 1;
        }
        ends.push(lvl);
      }
      ends.sort((x, y) => x - y);
      const share = (min) =>
        pct(ends.filter((l) => l >= min).length, ends.length);
      const at = (q) => Math.min(12, ends[Math.trunc(ends.length * q)]);
      runs[player] = {
        median: at(0.5),
        past5: share(6),
        boss: share(12),
        done: share(13),
      };
      const r = runs[player];
      console.log(
        `${pad(player, 10)}  ${at(0.1)} / ${r.median} / ${at(0.9)}   ${pad(r.past5, 5)}%  ${pad(r.boss, 5)}%  ${pad(r.done, 5)}%`,
      );
    });

    console.log(
      '\nПо бойцам: casual 5–9, good 6–11 и босс, expert босс, % побед',
    );
    PLAYABLE.forEach((f) => {
      const mean = (player, from, to) => {
        let sum = 0;
        for (let l = from; l <= to; l += 1)
          sum += byFighter[`${player}|${f.slug}`][l];
        return pad((sum / (to - from + 1)).toFixed(0), 4);
      };
      console.log(
        `${pad(f.slug, 15)}  ${mean('casual', 5, 9)}  ${mean('good', 6, 11)}  ${mean('good', 12, 12)}  ${mean('expert', 12, 12)}`,
      );
    });

    const check = (ok, text) => {
      if (!ok) problems.push(text);
    };
    ['masher', 'rusher'].forEach((name) => {
      const r = rates[name];
      check(r[0] >= 90 && r[1] >= 85, `${name} на 1–2: ${r.slice(0, 2)}`);
      check(
        runs[name].past5 <= 15,
        `${name} проходит 5-й уровень: ${runs[name].past5}%`,
      );
    });
    check(
      runs.casual.median >= 7 && runs.casual.median <= 9,
      `casual доходит до ${runs.casual.median}`,
    );
    check(runs.good.boss >= 80, `good доходит до босса: ${runs.good.boss}%`);
    const between = (name, min, max) =>
      check(
        rates[name][11] >= min && rates[name][11] <= max,
        `${name} против босса: ${rates[name][11]}%, нужно ${min}–${max}`,
      );
    between('good', 25, 35);
    between('expert', 50, 65);
    // без стены: сосед по лестнице труднее не больше чем на 22 пункта, и нигде заметно не легче
    ['casual', 'good', 'expert'].forEach((name) =>
      rates[name].slice(1, 11).forEach((r, i) => {
        const drop = rates[name][i] - r;
        check(
          drop <= 22 && drop >= -6,
          `${name}: скачок ${rates[name][i]} → ${r} на уровне ${i + 2}`,
        );
      }),
    );
    ['casual', 'good', 'expert'].forEach((name) =>
      seconds[name].forEach((t, i) => {
        // бой с боссом — это два-три раунда
        const [min, max] = i === 11 ? [40, 135] : [20, 45];
        check(t >= min && t <= max, `${name}, уровень ${i + 1}: ${t} с`);
      }),
    );
  }
  console.log(
    `\nБоёв: ${total}, время ${((performance.now() - started) / 1000).toFixed(1)} с`,
  );
  console.log(
    problems.length
      ? `Вне целей:\n  ${problems.join('\n  ')}`
      : 'Все цели выполнены',
  );
}
