// Запуск: node --test src/game/session/session.test.js
/* eslint-disable import/extensions */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoop, STEP_MS } from './loop.js';
import { createSessionWith } from './createSession.js';
import { createFight, createRecorder, replay, step } from '../core/index.js';
import { countTicks, createServer, fakeClock, play } from './fakes.js';

const target = (extra = {}) => {
  const map = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn);
    },
    emit(type) {
      [...(map.get(type) || [])].forEach((fn) => fn({ type }));
    },
    count: () => [...map.values()].reduce((n, set) => n + set.size, 0),
  };
};

const fighter = () => ({
  slug: 'supernova',
  hp: 1000,
  hpMax: 1000,
  energy: 0,
  guard: 100,
  combo: 0,
});

function setup({ endAt = Infinity, rafEvery, loadFight, audio } = {}) {
  const clock = fakeClock({ rafEvery });
  const log = [];
  const calls = { frame: 0, dispose: 0, hud: [], end: [], steps: 0 };
  const doc = target({ visibilityState: 'visible' });
  const win = target({ devicePixelRatio: 2 });
  const canvas = { clientWidth: 390, clientHeight: 700, isConnected: true };
  const input = {
    enabled: true,
    mask: 8,
    getMask() {
      return this.enabled ? this.mask : 0;
    },
    setEnabled(v) {
      this.enabled = v;
    },
    destroy() {
      this.destroyed = true;
    },
  };
  const deps = {
    clock,
    window: win,
    document: doc,
    createInput: () => input,
    createRenderer: ({ onContext }) => {
      calls.context = onContext;
      return {
        loadFight: loadFight || (async () => {}),
        frame: () => {
          calls.frame += 1;
        },
        handleEvents() {},
        resize() {},
        setPaused() {},
        stats: () => ({}),
        dispose: () => {
          calls.dispose += 1;
        },
      };
    },
    createRecorder: () => ({
      push: (m) => log.push(m),
      toJSON: () => [...log],
    }),
    createFight: () => ({
      tick: 0,
      phase: 'fight',
      round: 1,
      wins: [0, 0],
      timer: 3600,
      fighters: [fighter(), fighter()],
      events: [],
      result: null,
    }),
    step: (state) => {
      const s = state; // ядро мутирует состояние
      calls.steps += 1;
      s.tick += 1;
      s.timer = Math.max(0, s.timer - 1);
      if (s.tick === endAt) s.result = { win: true, ticks: s.tick };
    },
  };
  const session = createSessionWith(deps, {
    canvas,
    fight: { seed: 1, player: 'supernova', opponent: 'needls', level: 1 },
    audio,
    onHud: (h) => calls.hud.push(h),
    onEnd: (r) => calls.end.push(r),
  });
  return { clock, calls, doc, win, canvas, input, session, log };
}

test('цикл: 60 шагов в секунду и не больше 5 за кадр', () => {
  const clock = fakeClock();
  let steps = 0;
  let perFrame = 0;
  let worst = 0;
  const loop = createLoop({
    clock,
    update: () => {
      steps += 1;
      perFrame += 1;
    },
    render: (alpha) => {
      assert.ok(alpha >= 0 && alpha <= 1);
      worst = Math.max(worst, perFrame);
      perFrame = 0;
    },
  });
  loop.start();
  clock.advance(10000);
  assert.ok(Math.abs(steps - 600) <= 1, `шагов ${steps}`);
  assert.ok(worst <= 5);
  loop.stop();
  assert.equal(clock.pending(), 0);
});

test('цикл: медленные кадры не копят долг', () => {
  const clock = fakeClock({ rafEvery: 90 });
  let steps = 0;
  const loop = createLoop({
    clock,
    update: () => {
      steps += 1;
    },
    render: () => {},
  });
  loop.start();
  clock.advance(900);
  assert.equal(steps, 50);
});

test('цикл: идёт по таймеру, когда rAF молчит, и возвращается к rAF', () => {
  const clock = fakeClock();
  clock.rafAlive = false;
  let steps = 0;
  const loop = createLoop({
    clock,
    update: () => {
      steps += 1;
    },
    render: () => {},
  });
  loop.start();
  clock.advance(1000);
  assert.ok(steps >= 55, `шагов ${steps}`);
  clock.rafAlive = true;
  const before = steps;
  clock.advance(1000);
  assert.ok(Math.abs(steps - before - 60) <= 6, `шагов ${steps - before}`);
});

test('сессия: лог равен ticks, onEnd один раз после задержки', async () => {
  const t = setup({ endAt: 300 });
  await t.session.start();
  t.clock.advance(5100);
  assert.equal(t.calls.end.length, 0, 'результат ждёт конца нокаута');
  t.clock.advance(3000);
  assert.equal(t.calls.end.length, 1);
  assert.equal(t.calls.end[0].ticks, 300);
  assert.equal(t.calls.end[0].log.length, 300);
  assert.equal(t.log.length, 300);
  t.session.destroy();
  assert.equal(t.calls.end.length, 1);
});

test('сессия: destroy до задержки всё равно отдаёт результат', async () => {
  const t = setup({ endAt: 60 });
  await t.session.start();
  t.clock.advance(1100);
  t.session.destroy();
  assert.equal(t.calls.end.length, 1);
});

test('сессия: скрытая вкладка ставит паузу, возврат через 3-2-1', async () => {
  const t = setup();
  await t.session.start();
  t.clock.advance(1000);
  t.doc.visibilityState = 'hidden';
  t.doc.emit('visibilitychange');
  assert.equal(t.session.status, 'paused');
  assert.equal(t.calls.hud.at(-1).paused, true);
  const { steps } = t.calls;
  t.clock.advance(5000);
  assert.equal(t.calls.steps, steps);
  t.session.resume();
  assert.equal(t.session.status, 'paused', 'в скрытой вкладке не стартуем');
  t.doc.visibilityState = 'visible';
  t.session.resume();
  t.clock.advance(2900);
  assert.equal(t.calls.steps, steps, 'во время отсчёта тики не идут');
  const seen = [...new Set(t.calls.hud.map((h) => h.countdown))];
  assert.deepEqual(seen, [0, 3, 2, 1]);
  t.clock.advance(1100);
  assert.equal(t.session.status, 'running');
  assert.ok(t.calls.steps > steps && t.calls.steps - steps < 70);
  t.session.destroy();
});

test('сессия: blur, pagehide, поворот и отключённый canvas', async () => {
  const t = setup();
  await t.session.start();
  await ['blur', 'pagehide', 'orientationchange'].reduce(async (prev, type) => {
    await prev;
    t.win.emit(type);
    assert.equal(t.session.status, 'paused', type);
    t.session.resume();
    t.clock.advance(3200);
    assert.equal(t.session.status, 'running', type);
  }, Promise.resolve());
  t.canvas.isConnected = false;
  t.clock.advance(100);
  assert.equal(t.session.status, 'paused');
});

test('сессия: HUD только при изменениях', async () => {
  const t = setup();
  await t.session.start();
  t.clock.advance(3000);
  // меняется только секундный таймер
  assert.ok(t.calls.hud.length <= 5, `вызовов ${t.calls.hud.length}`);
  assert.ok(t.calls.frame > 150);
  t.session.destroy();
});

test('сессия: сдался — итог с записью сразу, onEnd молчит', async () => {
  const t = setup();
  await t.session.start();
  t.clock.advance(1000);
  t.win.emit('blur');
  const result = t.session.surrender();
  assert.equal(result.win, false);
  assert.ok(result.ticks > 0);
  assert.equal(result.log.length, result.ticks);
  assert.equal(result.from, 0);
  assert.equal(t.session.surrender(), null);
  t.session.destroy();
  assert.equal(t.calls.end.length, 0);
});

test('сессия: сдался до первого тика — запись не пустая', async () => {
  let done;
  const t = setup({
    loadFight: () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  });
  const start = t.session.start();
  t.win.emit('blur');
  done();
  await start;
  const result = t.session.surrender();
  assert.equal(result.ticks, 1);
  assert.equal(result.log.length, 1);
});

test('сессия: музыку после боя не выбирает', async () => {
  const scenes = [];
  const t = setup({ audio: { setScene: (name) => scenes.push(name) } });
  await t.session.start();
  t.session.destroy();
  assert.deepEqual(scenes, ['fight']);
});

test('сессия: видеокарта отобрала контекст — бой стоит, пока картинка не вернётся', async () => {
  const t = setup();
  const { context } = t.calls;
  await t.session.start();
  t.clock.advance(500);
  context(true);
  assert.equal(t.session.status, 'paused');
  assert.equal(t.calls.hud.at(-1).blind, true);
  const { steps } = t.calls;
  // «Продолжить» запоминается, но вслепую бой не идёт
  t.session.resume();
  t.clock.advance(5000);
  assert.equal(t.session.status, 'paused');
  assert.equal(t.calls.steps, steps);
  context(false);
  assert.equal(t.calls.hud.at(-1).blind, false);
  assert.equal(t.session.status, 'countdown');
  t.clock.advance(4000);
  assert.ok(t.calls.steps > steps);
  // без нажатия после возврата остаёмся на паузе
  context(true);
  context(false);
  assert.equal(t.session.status, 'paused');
  t.session.destroy();
  context(false);
  assert.equal(t.session.status, 'destroyed');
});

test('сессия: destroy снимает всё', async () => {
  const t = setup();
  await t.session.start();
  t.session.destroy();
  t.session.destroy();
  assert.equal(t.calls.dispose, 1);
  assert.equal(t.doc.count() + t.win.count(), 0);
  assert.equal(t.clock.pending(), 0);
  assert.equal(t.input.destroyed, true);
});

test('сессия: пауза и destroy во время загрузки', async () => {
  let done;
  const loadFight = () =>
    new Promise((resolve) => {
      done = resolve;
    });
  const a = setup({ loadFight });
  const startA = a.session.start();
  a.win.emit('blur');
  done();
  await startA;
  assert.equal(a.session.status, 'paused');
  a.clock.advance(1000);
  assert.equal(a.calls.steps, 0);

  const b = setup({ loadFight });
  const startB = b.session.start();
  b.session.destroy();
  done();
  await startB;
  assert.equal(b.clock.pending(), 0);
  assert.equal(b.calls.frame, 0);
});

// ------------------------------------------------------------ бой с сервером

/** Настоящее ядро, поддельные сервер, часы, экран и ввод. mask(tick) — что жмёт игрок. */
function online({ server: options, mask = () => 0, fight, loadFight } = {}) {
  const clock = fakeClock();
  const server = createServer({ clock, ...options });
  const calls = { hud: [], end: [], fail: [], events: 0, frames: 0, audio: [], states: [] };
  const doc = target({ visibilityState: 'visible' });
  const win = target({});
  let state = null;
  let enabled = false;
  const input = {
    reads: 0,
    getMask() {
      this.reads += 1;
      return enabled ? mask(state.tick) : 0;
    },
    setEnabled(v) {
      enabled = v;
    },
    destroy() {},
  };
  const session = createSessionWith(
    {
      clock,
      window: win,
      document: doc,
      step,
      createRecorder,
      createFight: (o) => {
        state = createFight(o);
        return state;
      },
      createInput: () => input,
      createRenderer: () => ({
        loadFight: loadFight || (async () => {}),
        frame: () => {
          calls.frames += 1;
        },
        handleEvents: (events) => {
          calls.events += events.length;
        },
        resize() {},
        setPaused() {},
        stats: () => ({}),
        dispose() {},
      }),
    },
    {
      canvas: { clientWidth: 390, clientHeight: 700, isConnected: true },
      fight: fight || server.fight(),
      audio: {
        setPaused: (v) => calls.audio.push(v),
        setScene: (v) => calls.audio.push(v),
        result: (v) => calls.audio.push(`result ${v}`),
      },
      onStep: server.send,
      onHud: (h) => calls.hud.push(h),
      onEnd: (r) => calls.end.push(r),
      onFail: (e) => calls.fail.push(e.message),
    },
  );
  const run = (ms, until) => play(clock, ms, until);
  return { clock, server, calls, doc, win, input, session, run, state: () => state };
}

// рисунок нажатий, который кончает бой первого уровня
const brawl = (tick) => [8, 0, 0, 2, 2, 8, 0, 16][Math.trunc(tick / 6) % 8];
const ended = (t) => () => t.calls.end.length > 0;

/** Бой с такими нажатиями, посчитанный отдельно; соли берём у сервера с полной записью. */
function forecast(seed) {
  const { salts } = createServer({ clock: fakeClock(), log: [[5400, 0]] }).fight();
  const log = Array.from({ length: 5400 }, (_, tick) => [1, brawl(tick)]);
  const result = replay({ seed, salts, log, player: 'supernova', opponent: 'needls', level: 1 });
  return { ...result, log: log.slice(0, result.ticks) };
}

test('сервер: бой до конца без ожиданий, сервер повторяет его тик в тик', async () => {
  const t = online({ mask: brawl });
  await t.session.start();
  await t.run(100000, ended(t));
  const [result] = t.calls.end;
  assert.equal(result.from + countTicks(result.log), result.ticks);
  assert.ok(result.from >= 90 && countTicks(result.log) <= 180);
  const { data, error } = t.server.finish(result);
  assert.equal(error, undefined);
  assert.equal(data.ticks, t.state().result.ticks);
  assert.equal(data.won, result.win);
  assert.deepEqual(data.result, t.state().result);
  assert.ok(t.calls.hud.every((h) => !h.waiting && !h.countdown && !h.offline));
  assert.equal(t.server.stats.maxInFlight, 1);
});

test('сервер: короткое ожидание — ни тиков, ни ввода, ни рывка после', async () => {
  const t = online({ mask: brawl });
  t.server.net.latency = 2100; // запас полторы секунды, стоим около 0,6 с
  await t.session.start();
  await t.run(3200);
  assert.equal(t.state().tick, 180);
  const { reads } = t.input;
  await t.run(200);
  assert.equal(t.state().tick, 180);
  assert.equal(t.input.reads, reads);
  assert.equal(t.calls.hud.at(-1).waiting, true);
  assert.equal(t.session.status, 'running');
  await t.run(3000, () => t.state().tick > 180);
  const from = t.clock.now();
  const { tick } = t.state();
  await t.run(500);
  const expected = (t.clock.now() - from) / STEP_MS;
  assert.ok(Math.abs(t.state().tick - tick - expected) <= 2, 'пропущенное не догоняем');
  assert.equal(t.calls.hud.at(-1).waiting, false);
  assert.ok(t.calls.hud.every((h) => !h.countdown));
  assert.deepEqual(t.calls.audio, ['fight', false], 'музыка не прерывалась');
});

test('сервер: ожидание короче 250 мс игроку не показываем', async () => {
  const t = online();
  t.server.net.latency = 1650;
  await t.session.start();
  await t.run(3600);
  assert.ok(t.state().tick > 180);
  assert.ok(t.calls.hud.every((h) => !h.waiting));
});

test('сервер: долгое ожидание продолжается через 3-2-1', async () => {
  const t = online({ mask: brawl });
  t.server.net.queue = ['offline', 'offline', 'offline', 'offline'];
  t.server.net.latency = 300;
  await t.session.start();
  await t.run(20000, () => t.session.status === 'countdown');
  assert.equal(t.session.status, 'countdown');
  assert.equal(t.state().tick, 180);
  await t.run(2900);
  assert.equal(t.state().tick, 180);
  await t.run(500);
  assert.equal(t.session.status, 'running');
  await t.run(100000, ended(t));
  assert.ok(t.server.finish(t.calls.end[0]).data);
});

test('сервер: 15 секунд тишины — пауза, «Продолжить» ждёт связь, потом отсчёт', async () => {
  const t = online({ mask: brawl });
  await t.session.start();
  await t.run(4000);
  t.server.net.mode = 'offline';
  await t.run(18500, () => t.session.status === 'paused');
  assert.equal(t.session.status, 'paused');
  assert.equal(t.calls.hud.at(-1).offline, true);
  assert.equal(t.calls.hud.at(-1).waiting, false);
  const { tick } = t.state();

  // связи всё ещё нет: снова ожидание и снова пауза
  t.session.resume();
  await t.run(1000);
  assert.equal(t.session.status, 'running');
  assert.equal(t.calls.hud.at(-1).waiting, true);
  assert.equal(t.calls.hud.at(-1).offline, false);
  await t.run(16000);
  assert.equal(t.session.status, 'paused');

  // «Продолжить» не ждёт следующей попытки
  t.server.net.mode = 'ok';
  t.session.resume();
  await t.run(150);
  assert.equal(t.session.status, 'countdown');
  assert.equal(t.state().tick, tick);
  await t.run(100000, ended(t));
  assert.ok(t.server.finish(t.calls.end[0]).data);
});

test('сервер: связь вернулась на паузе — надпись уходит, бой ждёт игрока', async () => {
  const t = online();
  t.server.net.mode = 'offline';
  await t.session.start();
  await t.run(20000);
  assert.equal(t.calls.hud.at(-1).offline, true);
  t.server.net.mode = 'ok';
  t.win.emit('online');
  await t.run(200);
  assert.equal(t.calls.hud.at(-1).offline, false);
  assert.equal(t.session.status, 'paused');
  t.session.resume();
  assert.equal(t.session.status, 'countdown');
});

test('сервер: скрытая вкладка в ожидании — обычная пауза, ответ приходит без неё', async () => {
  const t = online();
  t.server.net.latency = 2500;
  await t.session.start();
  await t.run(3300);
  assert.equal(t.calls.hud.at(-1).waiting, true);
  t.doc.visibilityState = 'hidden';
  t.doc.emit('visibilitychange');
  assert.equal(t.session.status, 'paused');
  assert.equal(t.calls.hud.at(-1).waiting, false);
  await t.run(20000);
  assert.equal(t.calls.hud.at(-1).offline, false);
  assert.equal(t.state().tick, 180);
  t.doc.visibilityState = 'visible';
  t.session.resume();
  await t.run(3500);
  assert.ok(t.state().tick > 180);
});

test('сервер: потерянные ответы и таймауты бой не портят', async () => {
  const t = online({ mask: brawl });
  t.server.net.queue = ['lost', 'ok', 'hang', 'lost', 'offline', 'ok', 'lost', 'lost'];
  await t.session.start();
  await t.run(200000, ended(t));
  const { data } = t.server.finish(t.calls.end[0]);
  assert.deepEqual(data.result, t.state().result);
  assert.deepEqual(t.calls.fail, []);
});

test('сервер: окончательный отказ кончает бой без итога', async () => {
  const t = online();
  await t.session.start();
  await t.run(2000);
  t.server.playElsewhere(63);
  await t.run(3000);
  assert.deepEqual(t.calls.fail, ['step_conflict']);
  const { tick } = t.state();
  t.session.resume();
  t.win.emit('blur');
  assert.equal(t.session.surrender(), null);
  await t.run(3000);
  assert.equal(t.state().tick, tick);
  t.session.destroy();
  assert.deepEqual(t.calls.end, []);
  assert.equal(t.clock.pending(), 0);
});

test('сервер: destroy при запросе в пути, ответ после него никого не трогает', async () => {
  const t = online();
  t.server.net.latency = 1000;
  await t.session.start();
  await t.run(1600);
  assert.equal(t.server.stats.inFlight, 1);
  t.session.destroy();
  const { length } = t.calls.hud;
  const salts = t.state().salts.length;
  await t.run(3000);
  assert.equal(t.calls.hud.length, length);
  assert.equal(t.state().salts.length, salts);
  assert.equal(t.clock.pending(), 0);
});

test('сервер: сдался в любой момент — хвост не пустой и сервер его берёт', async () => {
  const cases = {
    'на принятой границе': async (t) => {
      // запись стоит ровно на 90, ответ на неё уже пришёл
      await t.run(3000, () => t.state().tick === 90);
      t.session.pause();
      await t.run(500);
      assert.equal(t.server.ticks, 90);
    },
    'в ожидании соли': async (t) => {
      const { net } = t.server;
      net.mode = 'offline';
      await t.run(4000);
      assert.equal(t.state().tick, 180);
    },
    'запрос в пути': async (t) => {
      const { net } = t.server;
      net.latency = 1000;
      await t.run(2000);
      assert.equal(t.server.stats.inFlight, 1);
    },
    'ответ потерялся': async (t) => {
      const { net } = t.server;
      net.mode = 'lost';
      await t.run(1600);
      assert.equal(t.server.ticks, 90);
    },
  };
  await Promise.all(
    Object.entries(cases).map(async ([name, prepare]) => {
      const t = online();
      await t.session.start();
      await prepare(t);
      const { tick } = t.state();
      const result = t.session.surrender();
      assert.equal(t.state().tick, tick, name);
      assert.ok(countTicks(result.log) > 0, name);
      assert.equal(result.from + countTicks(result.log), tick, name);
      const { data, error } = t.server.finish(result);
      assert.equal(error, undefined, name);
      assert.equal(data.won, false, name);
      // цикл стоит: без соли следующий тик бросил бы исключение
      await t.run(2000);
      assert.equal(t.state().tick, tick, name);
    }),
  );
});

test('сервер: бой кончился ровно на границе куска', async () => {
  let seed = 1;
  while (forecast(seed).ticks % 90) seed += 1;
  const t = online({ server: { seed }, mask: brawl });
  t.server.net.latency = 10;
  await t.session.start();
  await t.run(100000, ended(t));
  const [result] = t.calls.end;
  assert.equal(result.ticks % 90, 0);
  assert.ok(countTicks(result.log) > 0);
  assert.deepEqual(t.server.finish(result).data.result, t.state().result);
});

test('возвращение: принятая запись проигрывается молча, бой идёт дальше через 3-2-1', async () => {
  const before = online({ mask: brawl });
  await before.session.start();
  await before.run(12000);
  before.session.destroy();
  const { fight } = before.server;
  const taken = countTicks(fight().log);
  assert.ok(taken >= 540);

  const t = online({ server: { log: fight().log }, mask: brawl });
  assert.equal(t.state().tick, taken);
  await t.session.start();
  assert.equal(t.calls.events, 0);
  assert.equal(t.calls.hud.length, 1);
  assert.equal(t.session.status, 'countdown');
  await t.run(2900);
  assert.equal(t.state().tick, taken);
  await t.run(100000, ended(t));
  const { data } = t.server.finish(t.calls.end[0]);
  assert.deepEqual(data.result, t.state().result);
  assert.deepEqual(t.calls.hud.at(-1).player.slug, 'supernova');
});

test('возвращение и сразу сдался: перекрытие вместо пустого хвоста', async () => {
  const t = online({ server: { log: [[270, 0]] } });
  await t.session.start();
  const result = t.session.surrender();
  assert.equal(result.from, 180);
  assert.equal(countTicks(result.log), 90);
  assert.equal(t.server.finish(result).data.won, false);
});

test('возвращение в бой, который запись уже кончила: итог сразу, до загрузки бойцов', async () => {
  let seed = 1;
  while (forecast(seed).ticks % 90) seed += 1;
  const { log, win } = forecast(seed);
  const t = online({ server: { seed, log }, loadFight: () => new Promise(() => {}) });
  t.session.start();
  assert.equal(t.calls.end.length, 1);
  assert.equal(t.calls.end[0].win, win);
  assert.ok(t.server.finish(t.calls.end[0]).data);
  t.session.destroy();
  assert.equal(t.calls.end.length, 1);
});

test('без солей бой идёт сам, сервер не нужен', async () => {
  const fight = { seed: 7, player: 'supernova', opponent: 'needls', level: 1, salts: null };
  const t = online({ fight, mask: brawl });
  await t.session.start();
  await t.run(100000, ended(t));
  const [result] = t.calls.end;
  assert.equal(result.from, 0);
  assert.equal(countTicks(result.log), result.ticks);
  assert.deepEqual(replay({ ...fight, log: result.log }), t.state().result);
  assert.equal(t.server.stats.steps.length, 0);
});
