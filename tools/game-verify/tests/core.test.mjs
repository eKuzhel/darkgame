/* eslint-disable no-param-reassign */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFight,
  step,
  createRecorder,
  needsSalt,
  replay,
  getFighter,
  FIGHTERS,
  PLAYABLE,
  BOSS,
  UNIT,
  WORLD,
  MOVES,
  RULES,
  CONFIG_VERSION,
  STEP_TICKS,
} from '../../../src/game/core/index.js';
import { PLAYERS } from '../players.mjs';
import { verifyAll } from '../verify.mjs';
import { arena, noise, A, B, L, S, U } from './helpers.mjs';

const slugs = PLAYABLE.map((f) => f.slug);

test('одно зерно и одна запись дают побайтово одинаковый бой', () => {
  for (let n = 0; n < 40; n += 1) {
    const level = (n % 12) + 1;
    const setup = {
      seed: 1000 + n * 7919,
      player: slugs[n % 12],
      opponent: level === 12 ? BOSS.slug : slugs[(n + 5) % 12],
      level,
    };
    const input = n % 2 ? noise(n + 1) : PLAYERS.expert(n);
    const rec = createRecorder();
    const a = createFight(setup);
    const b = createFight(setup);
    while (!a.result) {
      const mask = input(a);
      rec.push(mask);
      step(a, mask);
      step(b, mask);
      assert.equal(JSON.stringify(a), JSON.stringify(b));
    }
    const log = JSON.parse(JSON.stringify(rec));
    assert.deepEqual(replay({ ...setup, log }), a.result);
    assert.equal(
      log.reduce((s, r) => s + r[0], 0),
      a.result.ticks,
    );
  }
});

/** Бой со своими солями: каждая приходит, только когда без неё уже нельзя. */
function salted(setup, saltOf, pilot) {
  const state = createFight({ ...setup, salts: [] });
  const recorder = createRecorder();
  const asked = [];
  while (!state.result) {
    if (needsSalt(state)) {
      asked.push(state.tick);
      state.salts.push(saltOf(state.salts.length));
    }
    const mask = pilot(state);
    recorder.push(mask);
    step(state, mask);
  }
  return { state, asked, salts: [...state.salts], log: recorder.toJSON() };
}
const saltOf = (n) => (i) => (Math.imul(n * 31 + i + 1, 0x45d9f3b) >>> 1) >>> 0; // eslint-disable-line no-bitwise

test('соль нужна перед каждым 90-м тиком, без неё бой стоит', () => {
  const setup = {
    seed: 12,
    player: slugs[0],
    opponent: slugs[3],
    level: 5,
  };
  const { state, asked } = salted(setup, saltOf(1), () => 0);
  assert.ok(asked.length > 5);
  assert.deepEqual(
    asked,
    asked.map((_, i) => (i + 1) * STEP_TICKS),
  );
  assert.equal(needsSalt(state), false, 'после конца боя соль не нужна');

  const early = createFight({ ...setup, salts: [7] });
  for (let i = 0; i < 2 * STEP_TICKS; i += 1) {
    assert.equal(needsSalt(early), false);
    step(early, 0);
  }
  assert.equal(needsSalt(early), true);
  const before = JSON.stringify(early);
  assert.throws(() => step(early, 0), /Нет соли для тика 180/);
  assert.equal(JSON.stringify(early), before, 'состояние не тронуто');
  early.salts.push(8);
  step(early, 0);
  assert.equal(early.tick, 2 * STEP_TICKS + 1);

  // без солей вовсе (проверка баланса) бой идёт на одном зерне
  const plain = createFight(setup);
  for (let i = 0; i < 300; i += 1) step(plain, 0);
  assert.equal(needsSalt(plain), false);
});

test('соль меняет бой только с того тика, где её подмешали', () => {
  let changed = 0;
  for (let n = 1; n <= 20; n += 1) {
    const setup = {
      seed: n * 101,
      player: slugs[n % 12],
      opponent: slugs[(n + 4) % 12],
      level: 7,
    };
    const a = createFight({ ...setup, salts: [5, 5, 5, 5, 5, 5, 5, 5, 5] });
    const b = createFight({ ...setup, salts: [5, 5, 5, 6, 5, 5, 5, 5, 5] });
    const view = (s) => JSON.stringify({ ...s, salts: 0 });
    for (let i = 0; i < 4 * STEP_TICKS; i += 1) {
      step(a, 0);
      step(b, 0);
      assert.equal(view(a), view(b), `тик ${a.tick}`);
    }
    step(a, 0);
    step(b, 0);
    assert.notEqual(a.rng, b.rng);
    for (let i = 0; i < 400; i += 1) {
      step(a, 0);
      step(b, 0);
    }
    if (JSON.stringify(a.fighters) !== JSON.stringify(b.fighters)) changed += 1;
  }
  assert.ok(changed >= 18, `разошлись ${changed} боёв из 20`);
});

test('повтор с солями сходится, с чужими — нет, без последней — исключение', () => {
  let other = 0;
  for (let n = 1; n <= 24; n += 1) {
    const level = ((n - 1) % 12) + 1;
    const setup = {
      seed: n * 7919,
      player: slugs[n % 12],
      opponent: level === 12 ? BOSS.slug : slugs[(n + 5) % 12],
      level,
    };
    const { state, salts, log } = salted(setup, saltOf(n), PLAYERS.expert(n));
    const saved = JSON.parse(JSON.stringify({ ...setup, salts, log }));
    assert.deepEqual(replay(saved), state.result);
    // лишние соли сервер отдаёт заранее, бою они не мешают
    assert.deepEqual(replay({ ...saved, salts: [...salts, 1] }), state.result);
    assert.deepEqual(saved.salts, salts, 'replay не меняет присланные соли');
    assert.throws(
      () => replay({ ...saved, salts: salts.slice(0, -1) }),
      /Нет соли/,
    );
    const wrong = replay({
      ...saved,
      salts: [salts[0] + 1, ...salts.slice(1), 1],
    });
    if (JSON.stringify(wrong) !== JSON.stringify(state.result)) other += 1;
  }
  assert.ok(other >= 20, `с чужой солью разошлись ${other} боёв из 24`);
});

test('другое зерно даёт другой бой', () => {
  const run = (seed) => {
    const s = createFight({
      seed,
      player: slugs[0],
      opponent: slugs[1],
      level: 6,
    });
    for (let i = 0; i < 600; i += 1) step(s, 0);
    return JSON.stringify(s.fighters);
  };
  assert.notEqual(run(1), run(2));
});

test('в состоянии только целые числа, бойцы в границах, лицом друг к другу и не проходят насквозь', () => {
  const check = (value, path) => {
    if (typeof value === 'number')
      assert.ok(Number.isSafeInteger(value), `${path} = ${value}`);
    else if (value && typeof value === 'object')
      Object.keys(value).forEach((k) => check(value[k], `${path}.${k}`));
  };
  for (let n = 0; n < 48; n += 1) {
    const s = createFight({
      seed: n,
      player: slugs[n % 12],
      opponent: n % 4 ? slugs[(n + 1 + (n % 11)) % 12] : BOSS.slug,
      level: n % 4 ? 9 : 12,
    });
    const input = noise(n * 31 + 5);
    while (!s.result) {
      step(s, input());
      const [p, o] = s.fighters;
      if (s.tick % 16 === 0) check(s, 'state');
      [p, o].forEach((f) => {
        assert.ok(f.x >= WORLD.minX * UNIT && f.x <= WORLD.maxX * UNIT);
        assert.ok(f.y >= 0 && f.y < 400 * UNIT);
        assert.ok(f.hp >= 0 && f.hp <= f.hpMax);
        assert.ok(f.energy >= 0 && f.energy <= 100);
        assert.ok(f.guard > 0 && f.guard <= 100);
      });
      assert.ok(o.x - p.x >= 60 * UNIT, 'сошлись слишком близко');
      assert.ok(o.x - p.x <= WORLD.maxGap * UNIT, 'разошлись дальше maxGap');
      assert.equal(p.facing, 1);
      assert.equal(o.facing, -1);
    }
  }
});

test('прыжок один: в воздухе и с зажатой кнопкой новый не начинается', () => {
  const t = arena();
  t.gap(400);
  t.run(200, U);
  assert.equal(t.count('jump', 0), 1);
  // дробь по кнопке: прыжков не больше, чем приземлений плюс один
  for (let i = 0; i < 300; i += 1) t.drive(i % 2 ? U : 0);
  const jumps = t.count('jump', 0);
  assert.ok(jumps >= 5 && jumps <= 9, `прыжков ${jumps}`);
  assert.ok(
    jumps - t.seen.filter((e) => e.t === 'land' && e.who === 0).length <= 1,
  );
});

test('удар выходит сразу и попадает на пятом тике', () => {
  const t = arena();
  t.gap(90);
  t.drive(A);
  assert.equal(t.me.action, 'light1');
  t.run(4, 0);
  assert.equal(t.count('hit'), 0);
  t.drive(0);
  assert.equal(t.count('hit', 1), 1);
  assert.equal(t.me.actionTick, MOVES.light1.startup);
});

test('повторы дают серию, урон слабеет: 100, 80, 60, 40', () => {
  const t = arena();
  t.gap(80);
  for (let i = 0; i < 60; i += 1) t.drive(i % 8 < 3 ? A : 0);
  const hits = t.seen.filter((e) => e.t === 'hit').slice(0, 3);
  assert.deepEqual(
    hits.map((h) => h.move),
    ['light1', 'light2', 'light3'],
  );
  const pct = getFighter('supernova').pct.power;
  const want = [MOVES.light1, MOVES.light2, MOVES.light3].map((m, i) =>
    Math.trunc((Math.trunc((m.damage * pct) / 100) * [100, 80, 60][i]) / 100),
  );
  assert.deepEqual(
    hits.map((h) => h.dmg),
    want,
  );
});

test('удержание перетекает в тяжёлый, короткое нажатие — нет', () => {
  const hold = arena();
  hold.gap(300);
  hold.run(40, A);
  assert.ok(hold.seen.some((e) => e.t === 'whoosh' && e.move === 'heavy'));
  assert.ok(!hold.seen.some((e) => e.t === 'whoosh' && e.move === 'light2'));
  const tap = arena();
  tap.gap(300);
  tap.run(8, A);
  tap.run(40, 0);
  assert.ok(!tap.seen.some((e) => e.move === 'heavy'));
});

test('нажатие за 8 тиков до конца действия запоминается, раньше — теряется', () => {
  const press = (early) => {
    const t = arena();
    t.gap(400);
    t.drive(A);
    // третий удар серии нельзя продолжить, поэтому он и проверяет буфер
    t.run(8, 0);
    t.drive(A);
    t.run(9, 0);
    t.drive(A);
    while (t.me.action !== 'light3') t.drive(0);
    while (t.me.actionLen - t.me.actionTick > early) t.drive(0);
    t.drive(A);
    t.run(early + 2, 0);
    return t.me.action;
  };
  assert.equal(press(7), 'light1');
  assert.notEqual(press(12), 'light1');
});

test('отбив: окно 10 тиков, потом обычный блок', () => {
  const defend = (age) => {
    const t = arena();
    t.gap(85);
    // удар соперника коснётся через 5 тиков после его нажатия
    for (let i = 0; i <= 30; i += 1)
      t.drive(i >= 20 - age ? B : 0, i >= 15 ? A : 0);
    return t;
  };
  const parry = defend(10);
  assert.equal(parry.count('parry', 0), 1);
  assert.equal(parry.me.energy, RULES.parryEnergy);
  assert.equal(parry.me.hp, parry.me.hpMax);
  assert.equal(parry.him.action, 'stagger');
  assert.equal(parry.him.actionLen, RULES.parryStagger);
  const block = defend(11);
  assert.equal(block.count('parry'), 0);
  assert.equal(block.count('block', 0), 1);
  assert.equal(block.me.energy, RULES.energyOnBlock);
});

test('долбёжка блока сужает окно отбива до 4 тиков', () => {
  const mash = (last) => {
    const t = arena();
    t.gap(85);
    for (let i = 0; i <= 26; i += 1) {
      const taps = i === 2 || i === 20 - last;
      const held = i > 20 - last;
      t.drive(taps || held ? B : 0, i >= 15 ? A : 0);
    }
    return t.count('parry', 0);
  };
  assert.equal(mash(4), 1);
  assert.equal(mash(5), 0);
});

test('шкала блока кончается — блок пробит на 40 тиков', () => {
  const t = arena();
  t.gap(85);
  t.run(40, B, 0);
  t.me.guard = 3;
  while (!t.count('guardBreak')) t.drive(B, A);
  assert.equal(t.me.action, 'stagger');
  assert.equal(t.me.actionLen, RULES.guardBreakTicks);
});

test('пятое попадание подряд роняет, лежачего и встающего не бьют', () => {
  const t = arena();
  t.gap(70);
  t.me.combo = 4;
  t.him.action = 'hit';
  t.him.actionLen = 40;
  t.him.actionTick = 0;
  t.drive(A);
  t.run(12, 0);
  assert.equal(t.count('launch', 1), 1);
  const { hp } = t.him;
  let invulnerable = 0;
  let ticks = 0;
  while (t.him.action !== 'idle') {
    t.gap(75);
    t.drive(ticks % 9 < 3 ? A : 0);
    ticks += 1;
    if (t.him.action === 'getup') invulnerable += 1;
    if (t.him.action === 'getup' || t.him.action === 'down')
      assert.equal(t.him.hp, hp);
  }
  assert.equal(invulnerable, 20);
});

test('энергия: удары копят, приём стоит 100 и без запаса не выходит', () => {
  const t = arena();
  t.gap(85);
  t.drive(S);
  t.run(5, 0);
  assert.notEqual(t.me.action, 'special');
  t.run(10, 0);
  t.drive(A);
  t.run(12, 0);
  assert.equal(t.me.energy, MOVES.light1.energy);
  assert.equal(t.him.energy, RULES.energyOnHurt);
  t.run(20, 0);
  t.me.energy = 100;
  t.gap(100);
  t.drive(S);
  assert.equal(t.me.action, 'special');
  assert.equal(t.me.energy, 0);
});

test('спецприём каждого бойца достаёт стоящего и отнимает 120–260', () => {
  FIGHTERS.forEach((f) => {
    const t = arena({
      player: f.slug,
      opponent: f.slug === 'supernova' ? 'mango-lassi' : 'supernova',
    });
    t.gap(Math.trunc((f.special.reach[0] + f.special.reach[1]) / 2));
    t.me.energy = 100;
    t.drive(S);
    t.run(140, 0);
    const lost = t.him.hpMax - t.him.hp;
    assert.ok(lost >= 120 && lost <= 260, `${f.slug}: ${lost}`);
  });
});

test('здоровье бойцов: меняешь числа — поднимай CONFIG_VERSION', () => {
  assert.deepEqual(
    FIGHTERS.map((f) => f.hp),
    [1100, 950, 1000, 950, 900, 1100, 1000, 1050, 970, 920, 1050, 1000, 1000],
  );
});

test('спецприёмы различаются видом или параметрами', () => {
  const prints = FIGHTERS.map((f) =>
    JSON.stringify({ ...f.special, name: '', type: '' }),
  );
  assert.equal(new Set(prints).size, FIGHTERS.length);
  FIGHTERS.forEach((f) =>
    Object.values(f.pct).forEach((v) => assert.ok(v >= 90 && v <= 110)),
  );
});

test('время вышло: побеждает больший процент, ничья — поражение', () => {
  const finish = (mine, his) => {
    const t = arena();
    t.gap(400);
    t.me.hp = mine;
    t.him.hp = his;
    t.state.timer = 5;
    while (!t.state.result) t.drive(0);
    assert.equal(t.count('timeUp'), 1);
    return t.state.result;
  };
  const same = getFighter('supernova').hp;
  assert.equal(finish(500, 499).win, true);
  assert.equal(finish(499, 500).win, false);
  const tie = finish(same, same);
  assert.equal(tie.win, false);
  assert.deepEqual(tie.wins, [0, 1]);
});

test('двойной нокаут — поражение', () => {
  const t = arena();
  t.gap(85);
  t.me.hp = 1;
  t.him.hp = 1;
  t.drive(A, A);
  while (!t.state.result) t.drive(0);
  assert.equal(t.count('ko'), 2);
  assert.equal(t.state.result.win, false);
});

test('бой 1–11 — один раунд, босс — до двух побед', () => {
  const t = arena({ opponent: BOSS.slug, level: 12 });
  const beat = () => {
    t.him.hp = 1;
    t.gap(85);
    t.drive(A);
    t.run(8, 0);
  };
  beat();
  assert.equal(t.state.phase, 'roundEnd');
  while (t.state.phase !== 'fight') t.drive(0);
  assert.equal(t.state.round, 2);
  assert.deepEqual(t.state.wins, [1, 0]);
  assert.equal(t.him.hp, t.him.hpMax);
  beat();
  while (!t.state.result) t.drive(0);
  assert.deepEqual(
    [t.state.result.win, t.state.result.rounds, t.state.result.wins],
    [true, 2, [2, 0]],
  );
});

test('вторая фаза босса ниже 40% здоровья даёт звездопад издалека', () => {
  const t = arena({ opponent: BOSS.slug, level: 12 });
  t.him.hp = Math.trunc((t.him.hpMax * 40) / 100) + 1;
  t.gap(85);
  t.drive(A);
  t.run(10, 0);
  assert.equal(t.count('phase2', 1), 1);
  assert.equal(t.him.phase2, true);
  t.run(30, 0);
  t.gap(300);
  t.him.energy = 100;
  t.drive(0, S);
  assert.equal(t.him.action, 'special2');
  t.run(60, 0);
  assert.equal(t.count('projectile', 1), 3);
});

test('волна замедляет, корни держат, притяжение подтягивает', () => {
  const cast = (slug, gap) => {
    const t = arena({ player: slug });
    t.gap(gap);
    t.me.energy = 100;
    t.drive(S);
    return t;
  };
  const wave = cast('ice-granny', 200);
  while (!wave.count('hit')) wave.drive(0);
  assert.ok(wave.him.slow > 0);
  const roots = cast('wild-forest', 300);
  while (!roots.count('hit')) roots.drive(0);
  assert.equal(roots.him.action, 'hitHeavy');
  const pull = cast('yagoda-malina', 250);
  while (!pull.count('launch')) pull.drive(0);
  assert.ok((pull.him.x - pull.me.x) / UNIT < 120);
});

test('ИИ не видит действия раньше своей реакции', () => {
  for (let level = 1; level <= 12; level += 1) {
    const setup = {
      seed: 77 + level,
      player: 'needls',
      opponent: level === 12 ? BOSS.slug : 'cherry-rocks',
      level,
    };
    const a = createFight(setup);
    const b = createFight(setup);
    const { reaction } = a.ai.params;
    while (a.phase !== 'fight') {
      step(a, 0);
      step(b, 0);
    }
    // далеко друг от друга, касаний нет: разница только в нажатой кнопке
    [a, b].forEach((s) => {
      s.fighters[0].x = 60 * UNIT;
      s.fighters[1].x = 470 * UNIT;
    });
    for (let i = 0; i < reaction; i += 1) {
      step(a, 0);
      step(b, L + A);
      assert.equal(
        a.fighters[1].input,
        b.fighters[1].input,
        `уровень ${level}, тик ${i}`,
      );
    }
  }
});

test('характеры различаются: быстрые прыгают и отходят, тяжёлые бьют сильно', () => {
  const profile = (slug) => {
    const c = { heavy: 0, attacks: 0, away: 0, jump: 0, ticks: 0 };
    for (let n = 0; n < 30; n += 1) {
      const s = createFight({
        seed: n * 13 + 1,
        player: 'supernova',
        opponent: slug,
        level: 7,
      });
      const p = PLAYERS.casual(n);
      while (!s.result) {
        step(s, p(s));
        const f = s.fighters[1];
        c.ticks += 1;
        if (f.action === 'walkB') c.away += 1;
        s.events.forEach((e) => {
          if (e.who !== 1) return;
          if (e.t === 'whoosh') {
            c.attacks += 1;
            if (e.move === 'heavy') c.heavy += 1;
          }
          if (e.t === 'jump') c.jump += 1;
        });
      }
    }
    return {
      heavy: c.heavy / c.attacks,
      away: c.away / c.ticks,
      jump: c.jump / c.ticks,
    };
  };
  const fast = profile('needls');
  const heavy = profile('grape-core');
  assert.ok(
    heavy.heavy > fast.heavy * 1.3,
    `тяжёлые ${heavy.heavy} и ${fast.heavy}`,
  );
  assert.ok(
    fast.away > heavy.away * 1.3,
    `отходы ${fast.away} и ${heavy.away}`,
  );
  assert.ok(
    fast.jump > heavy.jump * 1.3,
    `прыжки ${fast.jump} и ${heavy.jump}`,
  );
});

test('verify находит подделку и пропускает честный бой', () => {
  const setup = {
    seed: 4242,
    player: 'needls',
    opponent: 'mango-lassi',
    level: 2,
  };
  const { state, salts, log } = salted(setup, saltOf(3), PLAYERS.expert(9));
  assert.equal(state.result.win, true);
  const { wins, ...claimed } = state.result;
  const fight = {
    fightId: 1,
    userId: 1,
    configVersion: CONFIG_VERSION,
    ...setup,
    salts,
    log,
    claimed,
  };
  // сдался на сороковом тике: сервер записал то, что было в эту минуту
  const left = { win: false, ticks: 40, hp: claimed.hpMax, rounds: 1 };
  const gaveUp = {
    ...fight,
    log: [[40, 0]],
    claimed: { ...claimed, ...left },
  };
  const cases = [
    ['ok', fight],
    ['ok', { ...fight, salts: [...salts, 5] }],
    ['mismatch', { ...fight, claimed: { ...claimed, hp: claimed.hp + 1 } }],
    ['mismatch', { ...fight, seed: 4243 }],
    ['mismatch', { ...fight, salts: salts.map((salt) => salt + 1) }],
    ['mismatch', { ...fight, log: log.slice(0, 5) }],
    ['ok', gaveUp],
    ['mismatch', { ...gaveUp, claimed: { ...gaveUp.claimed, hp: 1 } }],
    ['bad', { ...fight, log: [[1.5, 0]] }],
    ['bad', { ...fight, salts: undefined }],
    ['bad', { ...fight, salts: salts.slice(0, -1) }],
    ['version', { ...fight, configVersion: 1, salts: undefined }],
  ];
  assert.deepEqual(
    verifyAll({ fights: cases.map(([, item]) => item) }).map(
      (row) => row.problem?.kind || 'ok',
    ),
    cases.map(([kind]) => kind),
  );
});

test('долгий бой укладывается в предел сервера', () => {
  const idle = createFight({
    seed: 5,
    player: slugs[0],
    opponent: BOSS.slug,
    level: 12,
  });
  while (!idle.result) step(idle, 0);
  assert.ok(idle.result.ticks <= 5400 * idle.result.rounds);
});
