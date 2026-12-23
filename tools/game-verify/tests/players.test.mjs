/* eslint-disable no-param-reassign, no-bitwise */
/** Модели людей и то, что ИИ оставляет им время на ответ. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFight,
  step,
  PLAYABLE,
  BOSS,
  MOVES,
} from '../../../src/game/core/index.js';
import { AI_LEVELS, AI_WINDUP } from '../../../src/game/core/config.js';
import { PLAYERS, SKILLS, human } from '../players.mjs';
import { BOSS_LIMIT, allPatterns, winRate } from '../patterns.mjs';
import { arena, A, B } from './helpers.mjs';

const slugs = PLAYABLE.map((f) => f.slug);
const HUMANS = ['casual', 'good', 'expert'];

function fightOf(level, i) {
  return createFight({
    seed: i * 31 + 7,
    player: slugs[i % 12],
    opponent: level === 12 ? BOSS.slug : slugs[(i + 1 + (i % 11)) % 12],
    level,
  });
}

function rate(play, level, fights) {
  let won = 0;
  for (let i = 0; i < fights; i += 1) {
    const s = fightOf(level, i);
    const input = play(i + 5);
    while (!s.result) step(s, input(s));
    won += s.result.win ? 1 : 0;
  }
  return (won * 100) / fights;
}

test('одно зерно — один и тот же человек, другое — другой', () => {
  const log = (name, seed) => {
    const s = fightOf(6, 3);
    const input = PLAYERS[name](seed);
    const out = [];
    while (!s.result) {
      out.push(input(s));
      step(s, out[out.length - 1]);
    }
    return out.join();
  };
  HUMANS.forEach((name) => {
    assert.equal(log(name, 1), log(name, 1));
    assert.notEqual(log(name, 1), log(name, 2));
  });
});

test('человек не отвечает на то, чего ещё не мог увидеть', () => {
  HUMANS.forEach((name) => {
    const soonest = 8 + SKILLS[name].input[0];
    let answered = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const calm = arena();
      const hit = arena();
      const eyes = [PLAYERS[name](seed), PLAYERS[name](seed)];
      [calm, hit].forEach((t) => t.gap(110));
      // первые тики одинаковы, дальше соперник во втором бою начинает удар
      for (let i = 0; i < 30; i += 1) {
        const masks = [eyes[0](calm.state), eyes[1](hit.state)];
        const seen = i - 12;
        if (seen <= soonest)
          assert.equal(masks[0], masks[1], `${name}, ${seen} тиков`);
        else if (masks[0] !== masks[1]) answered = 1;
        // бьют мимо: касание чувствуется и без глаз
        [calm, hit].forEach((t) => t.gap(150));
        calm.drive(0, 0);
        hit.drive(0, i >= 12 ? A : 0);
      }
    }
    assert.ok(answered, `${name} так ни разу и не ответил`);
  });
});

test('ответ на замах приходит с заявленной задержкой и разбросом', () => {
  HUMANS.forEach((name) => {
    const skill = {
      ...SKILLS[name],
      defend: 100,
      rhythm: 0,
      fumble: 0,
      lapse: { every: 1e6, len: [1, 1] },
      near: { light: 0, heavy: 0, wait: 1, block: 0, back: 0 },
    };
    const times = [];
    for (let seed = 1; seed <= 300; seed += 1) {
      const t = arena();
      const input = human(skill)(seed);
      t.gap(110);
      for (let i = 0; i < 30; i += 1) {
        input(t.state);
        t.gap(110);
        t.drive(0, 0);
      }
      for (let i = 0; i < 60; i += 1) {
        const mask = input(t.state);
        if (mask & B) {
          times.push(i - 1);
          break;
        }
        t.gap(150);
        t.drive(0, A);
      }
    }
    assert.ok(times.length > 280, `${name} ответил ${times.length} раз`);
    const mean = times.reduce((s, n) => s + n, 0) / times.length;
    const sd = Math.sqrt(
      times.reduce((s, n) => s + (n - mean) ** 2, 0) / times.length,
    );
    const want = skill.see[0] + 2.5;
    assert.ok(Math.abs(mean - want) < 1.5, `${name}: ${mean}, ждали ${want}`);
    assert.ok(
      sd > skill.see[1] * 0.7 && sd < skill.see[1] * 1.4 + 1,
      `${name}: разброс ${sd}`,
    );
  });
});

test('знакомый замах человек отбивает по счёту чаще, чем с ходу', () => {
  // на первом уровне замах самый долгий: кто жмёт сразу, жмёт слишком рано
  const parries = (rhythm) => {
    const play = human({ ...SKILLS.expert, rhythm });
    let n = 0;
    for (let i = 0; i < 80; i += 1) {
      const s = fightOf(1, i);
      const input = play(i);
      while (!s.result) {
        step(s, input(s));
        n += s.events.filter((e) => e.t === 'parry' && e.who === 0).length;
      }
    }
    return n;
  };
  const [counted, rushed] = [parries(100), parries(0)];
  assert.ok(counted > rushed * 1.2, `${counted} против ${rushed}`);
});

/** Первый удар бота вблизи: press — через сколько тиков после начала замаха игрок жмёт блок. */
function meet(level, press) {
  const t = arena({
    opponent: level === 12 ? BOSS.slug : 'yagoda-malina',
    level,
  });
  const { windup } = t.state.ai.params;
  t.gap(85);
  t.drive(0);
  let age = -1;
  let ticks = 0;
  while (!t.seen.some((e) => ['hit', 'block', 'parry'].includes(e.t))) {
    if (t.him.action === 'light1') age += 1;
    // arena выключает показной замах, здесь он и проверяется
    t.state.ai.params = { ...t.state.ai.params, windup };
    t.state.ai.queue = [[A, 2]];
    step(t.state, age >= press ? B : 0);
    t.seen.push(...t.state.events);
    ticks += 1;
    assert.ok(ticks < 120, 'удара так и не было');
  }
  return { what: t.seen.find((e) => /hit|block|parry/.test(e.t)).t, age };
}

test('первый удар бота успевает закрыть любой человек, а отбить — сильный', () => {
  for (let level = 1; level <= 12; level += 1) {
    const { age } = meet(level, 999);
    const show = Math.trunc(
      (AI_LEVELS.windup[level - 1] * AI_WINDUP.light1.percent) / 100,
    );
    assert.equal(age + 1, MOVES.light1.startup + show, `уровень ${level}`);
    // средняя реакция плюс три тика касания
    assert.notEqual(meet(level, SKILLS.good.see[0] + 3).what, 'hit');
    assert.equal(
      meet(level, age - 5).what,
      'parry',
      `уровень ${level}: отбив в середине окна`,
    );
    // с пятого уровня хватает нажать сразу, как увидел
    if (level >= 5)
      assert.equal(meet(level, SKILLS.good.see[0] + 3).what, 'parry');
  }
});

test('ответ на раскрытие и попавшая серия идут без показного замаха', () => {
  const held = []; // [приём, серия уже попадала, на сколько тиков замах длиннее табличного]
  for (let i = 0; i < 24; i += 1) {
    const s = fightOf(11, i);
    const input = PLAYERS.casual(i);
    const own = { serial: -1, start: 0, combo: false };
    const note = (e) => {
      if (e.t === 'whoosh' && e.who === 1 && AI_WINDUP[e.move])
        held.push([
          e.move,
          own.combo,
          s.tick - own.start - s.fighters[1].actionTick,
        ]);
    };
    while (!s.result) {
      step(s, input(s));
      const bot = s.fighters[1];
      if (bot.serial !== own.serial)
        Object.assign(own, {
          serial: bot.serial,
          start: s.tick,
          combo: bot.combo > 0,
        });
      s.events.forEach(note);
    }
  }
  // стоп-кадр тоже держит тик, но не дольше 12
  held.forEach(([move, combo, extra]) =>
    assert.ok(!combo || extra <= 12, `${move} в серии задержан на ${extra}`),
  );
  const openers = held.filter(([move, combo]) => move === 'light1' && !combo);
  const quick = openers.filter((h) => h[2] <= 9).length;
  const slow = openers.length - quick;
  assert.ok(quick > 20 && slow > 20, `сразу ${quick}, с замахом ${slow}`);
});

test('ровный рисунок вслепую не бьёт босса', () => {
  const patterns = allPatterns();
  ['2 уд., блок 32', '1 уд., блок 32', '3 уд. + тяжёлый, блок 28'].forEach(
    (name) => {
      const { steps } = patterns.find((p) => p.name === name);
      const won = winRate({ steps, level: 12, jitter: 5, fights: 240 });
      // запас на случайность замера
      assert.ok(won <= BOSS_LIMIT + 5, `${name}: ${won}%`);
    },
  );
});

test('лестница: долбёжка кончается к пятому уровню, люди идут по умению', () => {
  assert.ok(rate(PLAYERS.masher, 2, 60) >= 90);
  assert.ok(rate(PLAYERS.masher, 6, 60) <= 10);
  const mid = HUMANS.map((name) => rate(PLAYERS[name], 9, 120));
  assert.ok(mid[0] + 15 < mid[1] && mid[1] + 8 < mid[2], `уровень 9: ${mid}`);
  const boss = HUMANS.map((name) => rate(PLAYERS[name], 12, 120));
  assert.ok(boss[0] <= 10, `casual против босса: ${boss[0]}`);
  assert.ok(boss[1] >= 15 && boss[1] <= 42, `good против босса: ${boss[1]}`);
  assert.ok(boss[2] >= 45 && boss[2] <= 76, `expert против босса: ${boss[2]}`);
});
