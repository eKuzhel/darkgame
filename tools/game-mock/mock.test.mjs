/** Протокол шагов на заглушке: node --test tools/game-mock/mock.test.mjs */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STEP_TICKS,
  createFight,
  createRecorder,
  needsSalt,
  step,
} from '../../src/game/core/index.js';
import { PLAYERS } from '../game-verify/players.mjs';
import { verifyAll } from '../game-verify/verify.mjs';
import { cutLog, logTicks, saltAt } from '../../server/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.MOCK_TEST_PORT || 5639);
const HOST = `http://127.0.0.1:${PORT}`;
let server;

before(async () => {
  // время в тестах не ждём: часы боя ускорены
  server = spawn(process.execPath, [
    path.join(here, 'server.mjs'),
    `--port=${PORT}`,
    '--speed=100000',
  ]);
  await once(server.stdout, 'data');
});
after(() => server.kill());

let count = 0;
const player = (scenario = 'run') => {
  count += 1;
  return `mock-${scenario}.t${count}`;
};
const set = (query) =>
  fetch(`${HOST}/__mock/set?${query}`).then((res) => res.json());
const call = (token, action, params) =>
  fetch(`${HOST}/api/${/^player/.test(action) ? '' : 'game/'}${action}`, {
    method: params ? 'POST' : 'GET',
    headers: token ? { 'X-Auth-Token': token } : {},
    body: params && new URLSearchParams(params),
  }).then((res) => res.json());
const start = async (token) => {
  const { data } = await call(token, 'start-fight', {
    idempotency_key: `mock-test-${token.replace(/\W/g, '-')}`,
  });
  return data.fight;
};
const send = (token, fight, from, log, result) =>
  call(token, result ? 'finish-fight' : 'step-fight', {
    fight_id: fight.id,
    from,
    log: JSON.stringify(log),
    ...(result && { result }),
  });
const idle = (ticks) => [[ticks, 0]];

/** Играет бой честным клиентом: дальше известных солей не ходит. */
async function play(token, fight, pilot) {
  const state = createFight(fight);
  const recorder = createRecorder();
  let accepted = 0;
  while (!state.result) {
    if (needsSalt(state)) {
      const log = cutLog(recorder.toJSON(), accepted, Infinity);
      // eslint-disable-next-line no-await-in-loop
      const { data } = await send(token, fight, accepted, log);
      assert.equal(data.ticks, state.tick);
      accepted = data.ticks;
      state.salts.push(...data.salts.slice(state.salts.length));
    }
    const mask = pilot(state);
    recorder.push(mask);
    step(state, mask);
  }
  return { state, accepted, log: recorder.toJSON() };
}

test('соль считается как в контракте', () => {
  const key = '0123456789abcdef0123456789abcdef';
  // первые 4 байта HMAC-SHA256 от номера куска без знакового бита
  assert.deepEqual(
    [0, 1, 59].map((index) => saltAt(key, index)),
    [766610730, 1118136473, 924925874],
  );
});

async function wholeFight(pilot) {
  const token = player();
  await call(token, 'state');
  const fight = await start(token);
  assert.deepEqual(fight.log, []);
  assert.equal(fight.salts.length, 1);
  assert.equal(fight.saltKey, undefined);
  const { state, accepted, log } = await play(token, fight, pilot);
  const { win, hp, hpMax } = state.result;
  const tail = cutLog(log, accepted, Infinity);
  const longer = [...tail, [1, 0]];
  assert.equal(
    (await send(token, fight, accepted, longer, 'loss')).code,
    'bad_result',
    'после конца боя в записи ничего нет',
  );
  if (!win)
    assert.equal(
      (await send(token, fight, accepted, tail, 'win')).code,
      'bad_result',
    );
  const { data } = await send(
    token,
    fight,
    accepted,
    tail,
    win ? 'win' : 'loss',
  );
  assert.equal(data.fight.status, win ? 'won' : 'lost');
  if (win)
    assert.equal(data.fight.breakdown.hp, Math.round((500 * hp) / hpMax));
  // повтор результата — тот же ответ, шаг закрытому бою не нужен
  const again = await send(token, fight, accepted, tail, 'win');
  assert.deepEqual(again.data, data);
  assert.equal((await send(token, fight, 0, idle(90))).code, 'fight_finished');
  const dump = await fetch(`${HOST}/__mock/fights?token=${token}`);
  const { fights } = await dump.json();
  assert.equal(fights.length, 1);
  assert.equal(JSON.stringify(fights).includes('saltKey'), false);
  assert.deepEqual(
    verifyAll(fights).map((row) => row.problem),
    [null],
  );
}

test('бой по шагам: итог считает сервер, повтор сходится, ключ наружу не ушёл', async () => {
  await wholeFight(() => 0);
  for (let n = 1; n <= 4; n += 1) await wholeFight(PLAYERS.expert(n)); // eslint-disable-line no-await-in-loop
});

test('куски: повтор, перекрытие, забегание вперёд, чужая вкладка', async () => {
  const token = player();
  await call(token, 'state');
  const fight = await start(token);
  const go = async (from, log) => {
    const { data, code } = await send(token, fight, from, log);
    return code || [data.ticks, data.salts.length];
  };
  assert.equal(await go(0, idle(89)), 'bad_result');
  assert.equal(await go(0, idle(270)), 'bad_result');
  assert.equal(await go(90, idle(90)), 'bad_result');
  assert.deepEqual(await go(0, idle(90)), [90, 2]);
  assert.deepEqual(await go(0, idle(90)), [90, 2]);
  assert.deepEqual(
    await go(0, [
      [100, 0],
      [80, 1],
    ]),
    [180, 3],
  );
  assert.deepEqual(
    await go(90, [
      [10, 0],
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
  // два куска сразу
  assert.deepEqual(await go(180, idle(2 * STEP_TICKS)), [360, 5]);
  assert.equal(await go(45, idle(90)), 'bad_result');

  const { data } = await call(token, 'state');
  assert.equal(logTicks(data.activeFight.log), 360);
  assert.equal(data.activeFight.salts.length, 5);
  assert.deepEqual(data.activeFight.log, [
    [100, 0],
    [80, 1],
    [180, 0],
  ]);
});

test('сдаться можно на любом тике, победу до конца боя не объявить', async () => {
  const token = player();
  await call(token, 'state');
  const fight = await start(token);
  await send(token, fight, 0, idle(90));
  assert.equal(
    (await send(token, fight, 90, idle(33), 'win')).code,
    'bad_result',
  );
  assert.equal((await send(token, fight, 90, [], 'loss')).code, 'bad_result');
  const { data } = await send(token, fight, 90, idle(33), 'loss');
  assert.equal(data.fight.status, 'lost');
});

test('слишком быстро', async () => {
  const token = player();
  await call(token, 'state');
  await set('speed=0');
  const fight = await start(token);
  const first = await send(token, fight, 0, idle(180));
  const second = await send(token, fight, 180, idle(90));
  await set('speed=100000');
  assert.equal(first.data.ticks, 180);
  assert.equal(second.code, 'too_fast');
});

test('неполадки: ответ пропал, обрыв, чужая вкладка, срок', async () => {
  const lost = player('loststep');
  await call(lost, 'state');
  let fight = await start(lost);
  await send(lost, fight, 0, idle(90));
  await assert.rejects(send(lost, fight, 90, idle(90)));
  // запись сервер принял, пропал только ответ
  const { data } = await send(lost, fight, 90, idle(90));
  assert.equal(data.ticks, 180);

  const cut = player('outage');
  await call(cut, 'state');
  fight = await start(cut);
  await send(cut, fight, 0, idle(90));
  await send(cut, fight, 90, idle(90));
  await assert.rejects(send(cut, fight, 180, idle(90)));
  await assert.rejects(call(cut, 'state'));
  await set(`token=${cut}&outage=0`);
  const { data: back } = await call(cut, 'state');
  assert.equal(logTicks(back.activeFight.log), 180, 'обрыв ничего не принял');

  const twin = player('conflict');
  await call(twin, 'state');
  fight = await start(twin);
  await send(twin, fight, 0, idle(90));
  await send(twin, fight, 90, idle(90));
  assert.equal((await send(twin, fight, 180, idle(90))).code, 'step_conflict');

  const late = player('expiredstep');
  await call(late, 'state');
  fight = await start(late);
  await send(late, fight, 0, idle(90));
  await send(late, fight, 90, idle(90));
  assert.equal((await send(late, fight, 180, idle(90))).code, 'fight_expired');
  const { data: after3 } = await call(late, 'state');
  assert.equal(after3.activeFight, null);
});

test('игрок: ник, занятый ник, чужой токен, смена ника', async () => {
  const { data } = await call('', 'player', { name: '  Новый   боец ' });
  assert.equal(data.player.name, 'Новый боец');
  const { token } = data;
  assert.deepEqual((await call(token, 'player')).data.player, data.player);
  assert.deepEqual((await call(token, 'state')).data.run, null);

  const refusal = async (name) => (await call('', 'player', { name })).code;
  assert.equal(await refusal('НОВЫЙ БОЕЦ'), 'name_taken');
  assert.equal(await refusal('Марина'), 'name_taken');
  assert.equal(await refusal(' я '), 'bad_name');
  assert.equal(await refusal('а'.repeat(21)), 'bad_name');
  assert.equal(await refusal('<b>'), 'bad_name');

  const rename = (name) => call(token, 'player/name', { name });
  assert.equal((await rename('новый БОЕЦ')).data.player.name, 'новый БОЕЦ');
  assert.equal((await rename('Марина')).code, 'name_taken');

  const status = (headers) =>
    fetch(`${HOST}/api/player`, { headers }).then((res) => res.status);
  assert.equal(await status({}), 401);
  assert.equal(await status({ 'X-Auth-Token': 'f00d' }), 401);
});
