import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYERS } from '../tools/game-verify/players.mjs';
import { verifyAll } from '../tools/game-verify/verify.mjs';
import { createFight, step } from '../src/game/core/index.js';
import { REGEN_SEC, createWorld, newKey, playFight } from './helpers.mjs';
import { cutLog, logTicks, saltAt } from './rules.mjs';

const idle = (ticks) => [[ticks, 0]];
const TTL = 1200;

/** Играет, пока не победит, и возвращает ответ за победу. */
async function winNow(world, client) {
  for (let i = 0; i < 40; i += 1) {
    if (!(await client.state()).lives.count) world.sleep(REGEN_SEC * 5);
    const { fight } = await client.startFight();
    const { answer } = await playFight(
      world,
      client,
      fight,
      PLAYERS.expert(fight.seed % 1000),
    );
    if (answer.fight.status === 'won') return answer;
  }
  throw new Error('За столько боёв победа должна была случиться');
}

test('соль совпадает с эталоном', () => {
  const key = '0123456789abcdef0123456789abcdef';
  assert.deepEqual(
    [0, 1, 59].map((index) => saltAt(key, index)),
    [766610730, 1118136473, 924925874],
  );
});

test('честный забег до босса через HTTP', async (t) => {
  const world = await createWorld(t);
  const client = await world.join('Чемпион');
  const { run } = await client.startRun('supernova');
  assert.deepEqual(
    [run.level, run.score, run.losses, run.completed],
    [1, 0, 0, false],
  );
  const stored = JSON.parse(
    world.db.get('SELECT opponents FROM run').opponents,
  );
  assert.equal(new Set(stored).size, 12);
  assert.equal(stored[11], 'superpupernova');
  assert.ok(!stored.includes('supernova'));

  const played = [];
  let last = null;
  let score = 0;
  let losses = 0;
  while (!last?.run.completed) {
    assert.ok(played.length < 300, 'забег не должен идти вечно');
    const before = await client.state();
    if (!before.lives.count)
      world.sleep(before.lives.nextLifeAt - before.serverTime);
    const { fight, lives } = await client.startFight();
    assert.equal(fight.opponent, stored[fight.level - 1]);
    assert.equal(lives.count, Math.max(1, before.lives.count) - 1);
    const { answer, state, log, claim } = await playFight(
      world,
      client,
      fight,
      PLAYERS.expert(played.length + 1),
    );
    const won = claim === 'win';
    assert.equal(answer.fight.status, won ? 'won' : 'lost');
    if (won) {
      const { base, level, hp, time } = answer.fight.breakdown;
      assert.equal(base, fight.level === 12 ? 3000 : 500);
      assert.equal(level, fight.level * 100);
      assert.equal(
        hp,
        Math.round((500 * state.result.hp) / state.result.hpMax),
      );
      assert.equal(answer.fight.score, base + level + hp + time);
      score += answer.fight.score;
    } else losses += 1;
    assert.equal(answer.run.score, score);
    assert.equal(answer.run.losses, losses);
    played.push({
      ...fight,
      fightId: fight.id,
      log,
      salts: state.salts,
      claimed: { ...state.result, win: won },
    });
    last = answer;
  }

  assert.equal(last.run.level, 12);
  assert.equal(last.run.nextOpponent, null);
  assert.equal(last.run.results.length, 12);
  assert.deepEqual(
    { ...last.best },
    {
      score,
      rank: 1,
      level: 12,
      losses,
      completed: true,
      fighter: 'supernova',
    },
  );
  // те же бои проходят независимую проверку повторов
  assert.deepEqual(
    verifyAll(played).filter((row) => row.problem),
    [],
  );
  assert.equal((await client.startFight()).code, 'run_completed');
  assert.equal(
    (await client.startRun()).run.level,
    1,
    'новый забег без restart',
  );
});

test('повтор результата возвращает сохранённый ответ слово в слово', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  const { fight } = await client.startFight();
  const { from, tail, claim } = await playFight(
    world,
    client,
    fight,
    PLAYERS.expert(3),
  );
  const repeat = async () => {
    const res = await world.raw('/api/game/finish-fight', {
      method: 'POST',
      headers: client.headers,
      body: new URLSearchParams({
        fight_id: fight.id,
        from,
        log: JSON.stringify(tail),
        result: claim,
      }),
    });
    return res.text();
  };
  const first = await repeat();
  world.sleep(REGEN_SEC * 3);
  await world.down();
  await world.up();
  assert.equal(await repeat(), first);
  assert.equal(
    JSON.stringify(JSON.parse(first).data),
    world.db.get('SELECT response FROM fight').response,
  );
  assert.equal((await client.step(fight, 0, idle(90))).code, 'fight_finished');
});

test('после перезапуска бой продолжается с принятого места', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  const { fight } = await client.startFight();
  world.sleep(3);
  await client.step(fight, 0, [
    [100, 0],
    [80, 1],
  ]);
  await world.down();
  await world.up();

  const { activeFight, lives } = await client.state();
  assert.deepEqual(activeFight.log, [
    [100, 0],
    [80, 1],
  ]);
  assert.equal(activeFight.salts.length, 3);
  assert.equal(activeFight.seed, fight.seed);
  assert.equal(lives.count, 4);
  const { answer } = await playFight(world, client, activeFight, () => 0);
  assert.equal(answer.fight.status, 'lost');
});

test('старт с тем же ключом: тот же бой, жизнь списана один раз', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  const other = await world.join();
  await client.startRun();
  await other.startRun();
  const key = newKey();
  const first = await client.startFight(key);
  const second = await client.startFight(key);
  assert.deepEqual(second, first);
  assert.equal(second.lives.count, 4);
  // ключ у каждого игрока свой
  const foreign = await other.startFight(key);
  assert.notEqual(foreign.fight.id, first.fight.id);
  assert.equal(
    (await other.step(first.fight, 0, idle(90))).code,
    'fight_not_found',
  );

  await client.startFight();
  assert.equal((await client.startFight(key)).code, 'fight_finished');
});

test('два start-fight одновременно', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();

  const key = newKey();
  const same = await Promise.all(
    Array.from({ length: 8 }, () => client.startFight(key)),
  );
  assert.equal(new Set(same.map((item) => item.fight.id)).size, 1);
  assert.equal((await client.state()).lives.count, 4);

  const [a, b] = await Promise.all([client.startFight(), client.startFight()]);
  assert.notEqual(a.fight.id, b.fight.id);
  const { lives, run, activeFight } = await client.state();
  assert.equal(lives.count, 2);
  assert.equal(run.losses, 2, 'первый бой и младший из двух стали поражениями');
  assert.equal(activeFight.id, Math.max(a.fight.id, b.fight.id));

  // последнюю жизнь двое не поделят
  const rest = await Promise.all(
    Array.from({ length: 6 }, () => client.startFight()),
  );
  assert.equal(rest.filter((item) => item.fight).length, 2);
  assert.equal(rest.filter((item) => item.code === 'no_lives').length, 4);
  assert.equal((await client.state()).lives.count, 0);
});

test('без жизней старый бой не сгорает, жизни копятся по запросу', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  const start = world.now();
  let fight;
  for (let i = 0; i < 5; i += 1) ({ fight } = await client.startFight());
  assert.equal((await client.startFight()).code, 'no_lives');
  let state = await client.state();
  assert.equal(state.activeFight.id, fight.id);
  assert.equal(state.run.losses, 4);
  assert.deepEqual(
    { ...state.lives },
    { count: 0, max: 5, nextLifeAt: start + REGEN_SEC, regenSec: REGEN_SEC },
  );

  world.sleep(REGEN_SEC - 1);
  assert.equal((await client.state()).lives.count, 0);
  world.sleep(1);
  state = await client.state();
  assert.deepEqual(
    [state.lives.count, state.lives.nextLifeAt],
    [1, start + 2 * REGEN_SEC],
  );
  world.sleep(REGEN_SEC * 10);
  state = await client.state();
  assert.deepEqual([state.lives.count, state.lives.nextLifeAt], [5, null]);
});

test('победа возвращает жизнь и не сдвигает отсчёт', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  await client.startFight();
  const before = (await client.state()).lives;
  const { lives, run } = await winNow(world, client);
  assert.equal(lives.count + run.losses, 5);
  assert.equal(lives.nextLifeAt, before.nextLifeAt);
});

test('просроченный бой — поражение, жизнь не возвращается', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();

  let { fight } = await client.startFight();
  world.sleep(TTL);
  assert.equal((await client.state()).activeFight.id, fight.id);
  world.sleep(1);
  const state = await client.state();
  assert.equal(state.activeFight, null);
  assert.equal(state.run.losses, 1);
  assert.equal(state.lives.count, 4);
  assert.equal(
    (await client.finish(fight, 0, idle(9), 'loss')).code,
    'fight_expired',
  );

  const key = newKey();
  ({ fight } = await client.startFight(key));
  world.sleep(TTL + 1);
  assert.equal((await client.step(fight, 0, idle(90))).code, 'fight_expired');
  assert.equal((await client.startFight(key)).code, 'fight_expired');
  assert.equal((await client.state()).run.losses, 2, 'поражение одно');
});

test('бой со старой версией правил отменён, жизнь вернулась', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  const age = () =>
    world.sql(
      'UPDATE fight SET config_version = config_version - 1 WHERE closed IS NULL',
    );

  const { fight, lives } = await client.startFight();
  assert.equal(lives.count, 4);
  age();
  assert.equal((await client.step(fight, 0, idle(90))).code, 'config_outdated');
  // повтор второй жизни не даёт
  assert.equal(
    (await client.finish(fight, 0, idle(9), 'loss')).code,
    'config_outdated',
  );
  let state = await client.state();
  assert.deepEqual([state.lives.count, state.run.losses], [5, 0]);

  await client.startFight();
  age();
  state = await client.state();
  assert.deepEqual(
    [state.activeFight, state.lives.count, state.run.losses],
    [null, 5, 0],
  );

  await client.startFight();
  age();
  const next = await client.startFight();
  assert.equal(next.lives.count, 4);
  assert.equal((await client.state()).run.losses, 0);
});

test('забеги: боец, повторный старт, restart', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  assert.equal((await client.startFight()).code, 'run_not_found');
  assert.equal((await client.startRun('superpupernova')).code, 'bad_fighter');
  assert.equal((await client.startRun('нет такого')).code, 'bad_fighter');
  const { run } = await client.startRun();
  assert.equal((await client.startRun('supernova')).code, 'run_active');
  const { fight } = await client.startFight();
  const fresh = await client.startRun('supernova', 1);
  assert.notEqual(fresh.run.id, run.id);
  assert.deepEqual([fresh.run.losses, fresh.lives.count], [0, 4]);
  assert.equal(
    (await client.finish(fight, 0, idle(9), 'loss')).code,
    'fight_finished',
  );
  assert.equal(
    world.db.get('SELECT losses FROM run WHERE id = ?', run.id).losses,
    1,
    'поражение записано брошенному забегу',
  );
});

test('куски записи: повтор, перекрытие, забегание вперёд, чужая вкладка', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  const { fight } = await client.startFight();
  assert.equal(fight.salts.length, 1);
  world.sleep(60);
  const go = async (from, log) => {
    const { ticks, salts, code } = await client.step(fight, from, log);
    return code || [ticks, salts.length];
  };
  assert.equal(await go(0, idle(89)), 'bad_result');
  assert.equal(
    await go(0, idle(270)),
    'bad_result',
    'на третий кусок солей нет',
  );
  assert.equal(await go(90, idle(90)), 'bad_result');
  assert.equal(await go(0, [[90, 64]]), 'bad_result');
  assert.deepEqual(await go(0, idle(90)), [90, 2]);
  assert.deepEqual(await go(0, idle(90)), [90, 2]);
  assert.deepEqual(
    await go(0, [
      [100, 0],
      [80, 1],
    ]),
    [180, 3],
  );
  assert.equal(
    await go(90, [
      [11, 0],
      [79, 1],
    ]),
    'step_conflict',
  );
  assert.equal(
    await go(0, [
      [180, 0],
      [90, 1],
    ]),
    'step_conflict',
  );
  assert.deepEqual(await go(180, idle(180)), [360, 5]);
  assert.equal(
    (await client.finish(fight, 360, idle(5), 'draw')).code,
    'bad_result',
  );
  assert.equal(
    (await client.finish(fight, 360, idle(5), 'win')).code,
    'bad_result',
  );
  assert.equal(
    (await client.finish(fight, 360, idle(5), 'loss')).fight.status,
    'lost',
    'сдаться можно на любом тике',
  );
});

test('быстрее часов сервера бой не идёт', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  const { fight } = await client.startFight();
  assert.equal((await client.step(fight, 0, idle(180))).ticks, 180);
  assert.equal((await client.step(fight, 180, idle(90))).code, 'too_fast');
  world.sleep(2);
  assert.equal((await client.step(fight, 180, idle(90))).ticks, 270);
});

test('запись, найденная перебором без сервера, не принимается', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  // на первых уровнях 2–3 записи из ста побеждают при любых солях: соперник слаб
  world.sql('UPDATE run SET level = 12');
  const { fight } = await client.startFight();

  // seed и первая соль известны, остальные скрипт придумал и подобрал победу под них
  const salts = [
    ...fight.salts,
    ...Array.from({ length: 200 }, (_, i) => i + 1),
  ];
  const search = (n) => {
    const state = createFight({ ...fight, salts });
    const pilot = PLAYERS.expert(n);
    const log = [];
    while (!state.result) {
      const mask = pilot(state);
      log.push([1, mask]);
      step(state, mask);
    }
    return state.result.win ? cutLog(log, 0, Infinity) : search(n + 1);
  };
  const log = search(1);
  const ticks = logTicks(log);
  world.sleep(600);
  assert.equal((await client.finish(fight, 0, log, 'win')).code, 'bad_result');

  // честно разложил по шагам: настоящие соли другие, и победы в записи уже нет
  let from = 0;
  while (ticks - from > 90) {
    const data = await client.step(fight, from, cutLog(log, from, from + 90));
    from = data.ticks;
    assert.ok(from, data.code);
  }
  assert.equal(
    (await client.finish(fight, from, cutLog(log, from, ticks), 'win')).code,
    'bad_result',
  );
  // переписать принятое под узнанные соли тоже нельзя
  const other = [[90, log[0][1] === 0 ? 1 : 0]];
  assert.equal((await client.step(fight, 0, other)).code, 'step_conflict');
  assert.equal((await client.state()).run.score, 0);
});

test('ключ солей и хеш токена наружу не уходят', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  const texts = [];
  const { request } = world;
  world.request = async (...args) => {
    const answer = await request(...args);
    texts.push(JSON.stringify(answer.body));
    return answer;
  };
  await client.startRun();
  const { fight } = await client.startFight();
  await client.state();
  await playFight(world, client, fight, PLAYERS.expert(1));
  await client.state();
  await client.table();
  const all = texts.join('\n');
  const { salt_key: key } = world.db.get('SELECT salt_key FROM fight');
  const { token_hash: hash } = world.db.get('SELECT token_hash FROM player');
  assert.ok(texts.length > 5);
  [key, hash, client.token, 'salt_key', 'token'].forEach((secret) =>
    assert.ok(!all.includes(secret)),
  );
});

test('сбой посреди запроса откатывает всё', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun();
  await client.startFight();
  world.db.run(`CREATE TRIGGER broken BEFORE INSERT ON fight
    BEGIN SELECT RAISE(ABORT, 'тайная подробность'); END`);
  const { error: log } = console;
  console.error = () => {};
  const res = await world.request(
    'POST',
    '/api/game/start-fight',
    { idempotency_key: newKey() },
    client.headers,
  );
  console.error = log;
  assert.equal(res.status, 500);
  assert.equal(res.body.code, 'server_error');
  assert.ok(!JSON.stringify(res.body).includes('подробность'));
  world.db.run('DROP TRIGGER broken');
  const { lives, run, activeFight } = await client.state();
  assert.deepEqual(
    [lives.count, run.losses, Boolean(activeFight)],
    [4, 0, true],
  );
});

test('рейтинг: порядок, равенство, скрытые, страницы', async (t) => {
  const world = await createWorld(t);
  const clients = [];
  for (let i = 0; i < 6; i += 1) clients.push(await world.join(`Боец ${i}`));
  const rate = (index, score, losses, at) =>
    world.sql(
      `UPDATE player SET best_score = ?, best_losses = ?, best_at = ?, best_level = 3,
       best_completed = 0, best_fighter = 'supernova' WHERE id = ?`,
      score,
      losses,
      at,
      clients[index].id,
    );
  rate(0, 900, 2, 100);
  rate(1, 900, 1, 300);
  rate(2, 900, 1, 200);
  rate(3, 1500, 9, 400);
  rate(4, 5000, 0, 50);
  world.sql('UPDATE player SET hidden = 1 WHERE id = ?', clients[4].id);

  const names = (table) => table.items.map((row) => row.name);
  const table = await clients[1].table();
  assert.deepEqual(names(table), ['Боец 3', 'Боец 2', 'Боец 1', 'Боец 0']);
  assert.deepEqual(
    table.items.map((row) => [row.rank, row.isMe]),
    [
      [1, false],
      [2, false],
      [3, true],
      [4, false],
    ],
  );
  assert.deepEqual([table.total, table.me.rank], [4, 3]);
  const ranks = [];
  for (const client of clients) ranks.push((await client.state()).best?.rank);
  assert.deepEqual(ranks, [4, 3, 2, 1, null, undefined]);

  const page = await clients[0].table('?limit=2&offset=2');
  assert.deepEqual(names(page), ['Боец 1', 'Боец 0']);
  assert.equal(page.items[0].rank, 3);
  const guest = await world.request(
    'GET',
    '/api/game/leaderboard?limit=-5&offset=x',
  );
  assert.deepEqual(
    [guest.body.data.items.length, guest.body.data.me],
    [4, null],
  );
  assert.deepEqual(Object.keys(guest.body.data.items[0]).sort(), [
    'completed',
    'fighter',
    'isMe',
    'level',
    'losses',
    'name',
    'rank',
    'score',
  ]);
});

test('в рейтинге остаётся лучший забег, а не последний', async (t) => {
  const world = await createWorld(t);
  const client = await world.join();
  await client.startRun('supernova');
  await winNow(world, client);
  const { best } = await winNow(world, client);
  await client.startRun('cherry-rocks', 1);
  const { run } = await winNow(world, client);
  assert.ok(run.score < best.score);
  assert.deepEqual((await client.state()).best, best);
});
