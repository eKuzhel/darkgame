// Запуск: node --test src/game/session/link.test.js
/* eslint-disable import/extensions */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLink, sliceLog } from './link.js';
import { countTicks, createServer, fakeClock, play } from './fakes.js';

function setup({ accepted = 0, log = [] } = {}) {
  const clock = fakeClock();
  const server = createServer({ clock, log });
  const record = log.map((row) => [...row]);
  const got = { salts: [], fails: [] };
  const link = createLink({
    accepted,
    readLog: () => record,
    send: server.send,
    clock,
    onSalts: (salts) => {
      got.salts = salts;
    },
    onFail: (error) => got.fails.push(error.message),
  });
  let tick = countTicks(record);
  /** Записывает n тиков, маска своя у каждых семи. */
  const push = (n) => {
    for (let i = 0; i < n; i += 1) {
      record.push([1, Math.trunc(tick / 7) % 64]);
      tick += 1;
      link.advance(tick);
    }
  };
  return { clock, server, link, got, push };
}

test('кусок записи: границы, перекрытие, пустой хвост', () => {
  const log = [
    [50, 1],
    [100, 2],
    [30, 3],
  ];
  assert.deepEqual(sliceLog(log, 0, 90), [
    [50, 1],
    [40, 2],
  ]);
  assert.deepEqual(sliceLog(log, 90), [
    [60, 2],
    [30, 3],
  ]);
  assert.deepEqual(sliceLog(log, 0), log);
  assert.deepEqual(sliceLog(log, 180), []);
});

test('связь: шлёт только целые куски, каждый один раз', async () => {
  const t = setup();
  t.push(89);
  await play(t.clock, 1500);
  assert.equal(t.server.stats.steps.length, 0);
  t.push(1);
  await play(t.clock, 100);
  assert.equal(t.link.accepted, 90);
  assert.equal(t.got.salts.length, 2);
  t.push(90);
  await play(t.clock, 100);
  assert.equal(t.link.accepted, 180);
  assert.deepEqual(
    t.server.stats.steps.map(({ from, ticks }) => [from, ticks]),
    [
      [0, 90],
      [90, 90],
    ],
  );
});

test('связь: один запрос за раз, накопленное уходит вместе', async () => {
  const t = setup();
  t.server.net.latency = 800;
  t.server.net.queue = ['offline'];
  t.push(90);
  await play(t.clock, 20);
  t.push(90);
  await play(t.clock, 3000);
  assert.equal(t.link.accepted, 180);
  assert.equal(t.server.stats.maxInFlight, 1);
  assert.deepEqual(
    t.server.stats.steps.map(({ from, ticks }) => [from, ticks]),
    [
      [0, 90],
      [0, 180],
    ],
  );
});

test('связь: потерянный ответ — повтор с перекрытием', async () => {
  const t = setup();
  t.server.net.queue = ['lost'];
  t.push(90);
  await play(t.clock, 80);
  assert.equal(t.server.ticks, 90);
  assert.equal(t.link.accepted, 0);
  t.push(90);
  await play(t.clock, 1000);
  assert.equal(t.link.accepted, 180);
  assert.equal(t.server.ticks, 180);
  assert.deepEqual(t.got.fails, []);
});

test('связь: без сети повторяет всё реже, но не бросает; kick не ждёт', async () => {
  const t = setup();
  t.server.net.mode = 'offline';
  t.push(90);
  await play(t.clock, 60000);
  const { steps } = t.server.stats;
  assert.ok(steps.length > 15 && steps.length < 30, `попыток ${steps.length}`);
  assert.ok(steps.at(-1).at - steps.at(-2).at >= 3000);
  t.server.net.mode = 'ok';
  await play(t.clock, 100);
  const before = steps.length;
  t.link.kick();
  t.link.kick();
  assert.equal(steps.length, before + 1);
  await play(t.clock, 100);
  assert.equal(t.link.accepted, 90);
});

test('связь: too_fast ждёт и повторяет', async () => {
  const t = setup();
  t.push(90);
  await play(t.clock, 100);
  t.push(180);
  await play(t.clock, 100);
  assert.equal(t.link.accepted, 180, 'на 0,2 с сервер верит только 192 тикам');
  await play(t.clock, 3000);
  assert.equal(t.link.accepted, 270);
  assert.deepEqual(t.got.fails, []);
});

test('связь: окончательные отказы закрывают её один раз', async () => {
  const codes = [
    'fight_expired',
    'fight_finished',
    'config_outdated',
    'fight_not_found',
    'unauthorized',
  ];
  await Promise.all(
    codes.map(async (code) => {
      const t = setup();
      t.server.close(code);
      t.push(180);
      await play(t.clock, 5000);
      assert.deepEqual(t.got.fails, [code]);
      assert.equal(t.server.stats.steps.length, 1);
      assert.equal(t.clock.pending(), 0);
    }),
  );
});

test('связь: другая вкладка — step_conflict', async () => {
  const t = setup();
  t.server.playElsewhere(63);
  t.push(90);
  await play(t.clock, 200);
  assert.deepEqual(t.got.fails, ['step_conflict']);
});

test('связь: ответ после закрытия ничего не меняет, повторов нет', async () => {
  const t = setup();
  t.push(90);
  t.link.close();
  await play(t.clock, 1000);
  assert.equal(t.link.accepted, 0);
  assert.deepEqual(t.got.salts, []);

  const lost = setup();
  lost.server.net.mode = 'offline';
  lost.push(90);
  await play(lost.clock, 20);
  lost.link.close();
  lost.link.kick();
  await play(lost.clock, 10000);
  assert.equal(lost.server.stats.steps.length, 1);
  assert.equal(lost.clock.pending(), 0);
});

test('связь: кривой ответ и исключение отправки — это обрыв, а не принятый кусок', async () => {
  const clock = fakeClock();
  const answers = [
    () => {
      throw new Error('boom');
    },
    async () => undefined,
    async () => ({ data: {} }),
    async () => ({ data: { ticks: 0, salts: [1] } }),
    async () => ({ data: { ticks: 90, salts: [1] } }),
    async () => ({ data: { ticks: 90, salts: [1, 2] } }),
  ];
  let sent = 0;
  let salts = null;
  const link = createLink({
    readLog: () => [[90, 0]],
    send: () => {
      sent += 1;
      return answers[sent - 1]();
    },
    clock,
    onSalts: (list) => {
      salts = list;
    },
  });
  link.advance(90);
  await play(clock, 20000);
  assert.equal(sent, answers.length);
  assert.equal(link.accepted, 90);
  assert.deepEqual(salts, [1, 2]);
});
