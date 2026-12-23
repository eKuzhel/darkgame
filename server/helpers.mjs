/** Общее для тестов сервера: свой экземпляр на временной базе, клиент и честный игрок. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  TICK_RATE,
  createFight,
  createRecorder,
  needsSalt,
  step,
} from '../src/game/core/index.js';
import { createApp } from './app.mjs';
import { openDb } from './db.mjs';
import { cutLog, logTicks } from './rules.mjs';

export const REGEN_SEC = 1800;
const START = Date.parse('2026-12-23T09:00:00Z');

let keys = 0;
export const newKey = () => {
  keys += 1;
  return `test-key-${keys}`;
};

function createClient(world, { token, player }, ip) {
  const headers = { 'X-Auth-Token': token, 'X-Forwarded-For': ip };
  const send = async (method, action, params) => {
    const { body } = await world.request(
      method,
      `/api/game/${action}`,
      params,
      headers,
    );

    return body.result ? body.data : { code: body.code };
  };

  return {
    ...player,
    token,
    headers,
    state: () => send('GET', 'state'),
    table: (query = '') => send('GET', `leaderboard${query}`),
    startRun: (fighter = 'cherry-rocks', restart = 0) =>
      send('POST', 'start-run', { fighter, restart }),
    startFight: (key = newKey()) =>
      send('POST', 'start-fight', { idempotency_key: key }),
    step: (fight, from, log) =>
      send('POST', 'step-fight', {
        fight_id: fight.id,
        from,
        log: JSON.stringify(log),
      }),
    finish: (fight, from, log, result) =>
      send('POST', 'finish-fight', {
        fight_id: fight.id,
        from,
        log: JSON.stringify(log),
        result,
      }),
  };
}

/** Сервер с часами, которые переводит тест: world.sleep(секунды). */
export async function createWorld(t, options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'darkgame-'));
  const world = { dir, file: path.join(dir, 'game.sqlite'), time: START };
  world.sleep = (sec) => {
    world.time += sec * 1000;
  };
  world.now = () => Math.floor(world.time / 1000);

  world.up = async () => {
    world.db = openDb(world.file);
    world.server = createApp({
      db: world.db,
      dist: path.join(dir, 'dist'),
      livesMax: 5,
      lifeRegenMin: REGEN_SEC / 60,
      playersPerHour: 10,
      clock: () => world.time,
      ...options,
    });
    world.server.listen(0, '127.0.0.1');
    await once(world.server, 'listening');
    world.url = `http://127.0.0.1:${world.server.address().port}`;
  };
  world.down = async () => {
    world.server.close();
    world.server.closeAllConnections();
    await once(world.server, 'close');
    world.db.close();
  };
  /** Прямая правка базы, когда честным путём состояния не добиться. */
  world.sql = (sql, ...params) => world.db.run(sql, ...params);

  world.raw = (url, init) => fetch(`${world.url}${url}`, init);
  world.request = async (method, url, params, headers = {}) => {
    const res = await world.raw(url, {
      method,
      headers,
      body: params && new URLSearchParams(params),
    });

    return { status: res.status, headers: res.headers, body: await res.json() };
  };

  let count = 0;
  world.join = async (name) => {
    count += 1;
    // у каждого игрока свой адрес, чтобы не упереться в предел регистраций
    const ip = `10.0.${Math.trunc(count / 250)}.${(count % 250) + 1}`;
    const { body } = await world.request(
      'POST',
      '/api/player',
      { name: name || `Игрок ${count}` },
      { 'X-Forwarded-For': ip },
    );
    assert.equal(body.result, true, body.error);

    return createClient(world, body.data, ip);
  };

  await world.up();
  t.after(async () => {
    await world.down();
    rmSync(dir, { recursive: true, force: true });
  });

  return world;
}

/** Играет как браузер: не дальше известных солей и в темпе часов. Возвращает ответ и ход боя. */
export async function playFight(world, client, fight, pilot) {
  const state = createFight(fight);
  const recorder = createRecorder();
  const accepted = logTicks(fight.log);
  let from = accepted;
  // прерванный бой продолжается с принятого места
  fight.log.forEach(([ticks, mask]) => {
    for (let i = 0; i < ticks; i += 1) {
      recorder.push(mask);
      step(state, mask);
    }
  });
  while (!state.result) {
    if (needsSalt(state)) {
      const data = await client.step(
        fight,
        from,
        cutLog(recorder.toJSON(), from, Infinity),
      );
      assert.equal(data.ticks, state.tick, data.code);
      from = data.ticks;
      state.salts.push(...data.salts.slice(state.salts.length));
    }
    const mask = pilot(state);
    recorder.push(mask);
    step(state, mask);
    world.sleep(1 / TICK_RATE);
  }
  const log = recorder.toJSON();
  const tail = cutLog(log, from, Infinity);
  const claim = state.result.win ? 'win' : 'loss';
  const answer = await client.finish(fight, from, tail, claim);

  return { answer, state, log, tail, from, claim };
}
