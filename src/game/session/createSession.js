/**
 * Бой на экране: связывает ядро, рендер, ввод и звук. Зависимости приходят снаружи,
 * поэтому сессия проверяется в Node без браузера (см. session.test.js).
 */
/* eslint-disable import/extensions */
import { STEP_TICKS, needsSalt, step as coreStep } from '../core/index.js';
import { createLink, sliceLog } from './link.js';
import { createLoop, browserClock } from './loop.js';

const COUNTDOWN_MS = 1000; // на каждую из цифр 3-2-1
// бой ждёт соль сервера: когда сказать об этом, когда продолжать через отсчёт, когда уйти на паузу
const WAIT_SHOW_MS = 250;
const WAIT_LONG_MS = 1000;
const WAIT_MAX_MS = 15000;
const END_DELAY_TICKS = 90; // даём доиграть нокаут до экрана результата
const TICK_RATE = 60;

export function hudSnapshot(state, extra) {
  const side = (f) => ({
    slug: f.slug,
    hp: Math.max(0, f.hp),
    hpMax: f.hpMax,
    energy: f.energy,
    guard: f.guard,
    combo: f.combo,
    phase2: !!f.phase2,
  });
  return {
    phase: state.phase,
    round: state.round,
    wins: [state.wins[0], state.wins[1]],
    timer: Math.max(0, Math.ceil(state.timer / TICK_RATE)), // секунды
    player: side(state.fighters[0]),
    opponent: side(state.fighters[1]),
    ...extra,
  };
}

const hudKey = (state, extra) => {
  let key = `${state.phase}|${state.round}|${state.wins[0]}:${state.wins[1]}|${Math.ceil(state.timer / TICK_RATE)}|${Object.values(extra)}`;
  for (let i = 0; i < 2; i += 1) {
    const f = state.fighters[i];
    key += `|${f.hp},${f.energy},${f.guard},${f.combo},${f.phase2 ? 1 : 0}`;
  }
  return key;
};

/** Прерванный бой: принятая сервером запись проигрывается молча, экран и звук её не видят. */
function rewind(state, recorder, log) {
  const s = state; // ядро мутирует состояние
  for (let i = 0; i < log.length; i += 1) {
    const [ticks, mask] = log[i];
    for (let t = 0; t < ticks && !s.result; t += 1) {
      recorder.push(mask);
      coreStep(s, mask);
    }
  }
  s.events = [];
}

export function createSessionWith(
  deps,
  {
    canvas,
    fight,
    onStep,
    onHud,
    onEnd,
    onFail,
    onProgress,
    audio,
    quality = 'auto',
    input: givenInput,
    controls,
  },
) {
  const clock = deps.clock || browserClock();
  const win = 'window' in deps ? deps.window : globalThis.window;
  const doc = 'document' in deps ? deps.document : globalThis.document;

  const input = givenInput || deps.createInput();
  if (controls) input.bind(controls);
  input.setEnabled(false);
  // eslint-disable-next-line no-use-before-define
  const renderer = deps.createRenderer({ canvas, quality, onContext: (lost) => onContext(lost) });
  const recorder = deps.createRecorder();
  const state = deps.createFight({
    seed: fight.seed,
    player: fight.player,
    opponent: fight.opponent,
    level: fight.level,
    salts: fight.salts || null,
  });
  if (fight.log?.length) rewind(state, recorder, fight.log);

  // idle → loading → running ⇄ paused → countdown → running; из любого — closed (бой на экране
  // кончен, ждём destroy) и destroyed
  let status = 'idle';
  let pauseWanted = false;
  let blind = false; // видеокарта отобрала контекст: на холсте чёрный экран
  let resumeWanted = false;
  let countdownFrom = 0;
  let countdown = 0;
  let lastHud = '';
  let result = null; // итог боя, когда решён
  let endTicks = 0;
  let endSent = false;
  let holdFrom = null; // с какого момента бой ждёт соль
  let holdLong = false; // после этого ожидания нужен отсчёт
  let waiting = false;
  let offline = false; // на паузе из-за того, что сервер молчит
  let resizeObserver = null;
  let starting = null;
  const offs = [];
  let loop = null;
  let link = null; // null — бой без солей: проверки и инструменты

  const emitHud = () => {
    const extra = { paused: status === 'paused', countdown, blind, waiting, offline };
    const key = hudKey(state, extra);
    if (key === lastHud) return;
    lastHud = key;
    input.setSpecialReady?.(state.fighters[0].energy >= 100);
    onHud?.(hudSnapshot(state, extra));
  };

  const sendEnd = () => {
    if (!result || endSent) return;
    endSent = true;
    onEnd?.(result);
  };

  /** Итог для finish-fight: хвост записи после последнего подтверждённого тика. */
  const outcome = (isWin) => {
    link?.close();
    const log = recorder.toJSON();
    let from = link?.accepted || 0;
    // бой кончился ровно на принятом тике: пустой хвост сервер не берёт, повторяем последний кусок
    if (from && from === state.tick) from -= STEP_TICKS;
    return {
      win: isWin,
      ticks: state.tick,
      from,
      log: from ? sliceLog(log, from) : log,
    };
  };

  const finish = () => {
    result = outcome(!!state.result.win);
    input.setEnabled(false);
    input.setPageLock?.(false);
    audio?.result?.(!!state.result.win);
  };

  const startCountdown = () => {
    status = 'countdown';
    countdownFrom = clock.now();
    countdown = 3;
    audio?.setPaused?.(false);
    audio?.countdown?.(3);
  };

  /** true — тика сейчас не будет: нет соли или после долгого ожидания пошёл отсчёт. */
  const isHeld = () => {
    if (link && !result && needsSalt(state)) {
      if (holdFrom === null) holdFrom = clock.now();
      return true;
    }
    if (holdFrom === null) return false;
    const isLong = holdLong || clock.now() - holdFrom > WAIT_LONG_MS;
    holdFrom = null;
    holdLong = false;
    if (!isLong) return false;
    input.setEnabled(false);
    renderer.setPaused(true);
    startCountdown();
    return true;
  };

  const update = () => {
    if (status !== 'running' || isHeld()) return;
    let mask = 0;
    if (!result) {
      mask = input.getMask();
      recorder.push(mask);
    }
    deps.step(state, mask);
    if (state.events.length) {
      renderer.handleEvents(state.events);
      audio?.handleEvents?.(state.events, state);
    }
    if (result) {
      endTicks += 1;
      if (endTicks >= END_DELAY_TICKS) sendEnd();
    } else if (state.result) finish();
    else link?.advance(state.tick);
  };

  const setPausedState = () => {
    status = 'paused';
    countdown = 0;
    holdFrom = null;
    holdLong = false;
    waiting = false;
    input.setEnabled(false);
    input.setPageLock?.(false);
    renderer.setPaused(true);
    audio?.setPaused?.(true);
    loop.stop();
    renderer.frame(state, 0, 0);
    emitHud();
  };

  const pause = () => {
    if (status === 'loading') {
      pauseWanted = true;
      return;
    }
    if (status !== 'running' && status !== 'countdown') return;
    // исход уже известен: паузить нечего, отдаём результат сразу
    if (result) {
      sendEnd();
      return;
    }
    setPausedState();
  };

  const go = () => {
    status = 'running';
    countdown = 0;
    input.setEnabled(!result);
    input.setPageLock?.(!result);
    renderer.setPaused(false);
    audio?.setPaused?.(false);
  };

  const render = (alpha, dt) => {
    // keep-alive убрал экран из документа: бой не должен идти вслепую
    if (canvas.isConnected === false) {
      pause();
      return;
    }
    if (status === 'countdown') {
      const passed = clock.now() - countdownFrom;
      const left = 3 - Math.floor(passed / COUNTDOWN_MS);
      if (left <= 0) go();
      else if (left !== countdown) {
        countdown = left;
        audio?.countdown?.(left);
      }
    }
    const held = holdFrom === null ? 0 : clock.now() - holdFrom;
    if (held > WAIT_MAX_MS) {
      offline = true;
      setPausedState();
      return;
    }
    waiting = held > WAIT_SHOW_MS;
    // в ожидании бойцы стоят на последнем тике, между тиками их качать нечем
    const part = holdFrom === null ? alpha : 1;
    renderer.frame(state, status === 'running' ? part : 0, status === 'running' ? dt : 0);
    emitHud();
  };

  loop = createLoop({ update, render, clock });

  if (onStep && state.salts) {
    link = createLink({
      accepted: state.tick,
      readLog: () => recorder.toJSON(),
      send: onStep,
      clock,
      onSalts: (salts) => {
        state.salts.push(...salts.slice(state.salts.length));
        if (!offline) return;
        offline = false;
        emitHud();
      },
      // бой на сервере закрыт или идёт в другом месте: играть дальше незачем
      onFail: (error) => {
        status = 'closed';
        loop.stop();
        input.setEnabled(false);
        input.setPageLock?.(false);
        onFail?.(error);
      },
    });
  }

  const resume = () => {
    if (status === 'loading') {
      pauseWanted = false;
      return;
    }
    if (status !== 'paused' || doc?.visibilityState === 'hidden') return;
    if (blind) {
      resumeWanted = true;
      return;
    }
    offline = false;
    link?.kick();
    if (link && needsSalt(state)) {
      // сначала связь, потом отсчёт
      status = 'running';
      holdFrom = clock.now();
      holdLong = true;
      audio?.setPaused?.(false);
    } else startCountdown();
    loop.start();
    emitHud();
  };

  /** Вслепую бой не идёт: пауза до возврата картинки, потом обычный отсчёт. */
  function onContext(lost) {
    if (status === 'closed' || status === 'destroyed') return;
    blind = lost;
    if (lost) {
      resumeWanted = false;
      pause();
    } else if (status === 'paused') renderer.frame(state, 0, 0);
    if (status === 'paused') emitHud();
    if (!lost && resumeWanted) resume();
  }

  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.resize(w, h, win?.devicePixelRatio || 1);
    if (status === 'paused') renderer.frame(state, 0, 0);
  };

  const listen = (el, type, fn) => {
    if (!el?.addEventListener) return;
    el.addEventListener(type, fn);
    offs.push(() => el.removeEventListener(type, fn));
  };

  const watchPage = () => {
    listen(doc, 'visibilitychange', () => {
      if (doc.visibilityState === 'hidden') pause();
    });
    listen(win, 'pagehide', pause);
    listen(win, 'blur', pause);
    listen(win, 'orientationchange', pause);
    listen(win?.screen?.orientation, 'change', pause);
    listen(win, 'resize', resize);
    listen(win, 'online', () => link?.kick());
    const Observer = win?.ResizeObserver;
    if (Observer) {
      resizeObserver = new Observer(resize);
      resizeObserver.observe(canvas);
    }
  };

  /**
   * Сдаться. Бой кончается поражением на текущем тике; итог для сервера возвращается сразу, onEnd
   * не вызывается. null — исход уже решён, и его отдаст onEnd.
   */
  const surrender = () => {
    if (result || ['idle', 'closed', 'destroyed'].includes(status)) return null;
    // запись без единого тика сервер не примет
    if (!state.tick) {
      recorder.push(0);
      deps.step(state, 0);
    }
    result = outcome(false);
    endSent = true;
    status = 'closed';
    loop.stop();
    return result;
  };

  const destroy = () => {
    if (status === 'destroyed') return;
    // бой решён, но экран закрывают раньше задержки: результат не теряем
    sendEnd();
    link?.close();
    status = 'destroyed';
    loop.stop();
    offs.splice(0).forEach((off) => off());
    resizeObserver?.disconnect();
    resizeObserver = null;
    input.setEnabled(false);
    input.setPageLock?.(false);
    if (!givenInput) input.destroy();
    // какая музыка дальше, решает следующий экран: на главном её нет
    audio?.setPaused?.(false);
    renderer.dispose();
  };

  const load = async () => {
    status = 'loading';
    // принятая запись уже кончается итогом: отдаём его сразу, бойцы грузятся только для фона
    if (state.result) {
      finish();
      sendEnd();
      if (status === 'destroyed') return;
    }
    watchPage();
    await renderer.loadFight({
      player: fight.player,
      opponent: fight.opponent,
      onProgress,
    });
    if (status !== 'loading') return;
    resize();
    if (!result) audio?.setScene?.('fight');
    // вкладку могли скрыть, пока грузились модели
    if (pauseWanted || doc?.visibilityState === 'hidden') {
      setPausedState();
      return;
    }
    if (state.tick && !result) startCountdown();
    else go();
    renderer.frame(state, 0, 0);
    emitHud();
    loop.start();
  };

  return {
    input,
    start() {
      if (status === 'idle') starting = load();
      return starting || Promise.resolve();
    },
    pause,
    resume,
    surrender,
    destroy,
    get status() {
      return status;
    },
    stats: () => renderer.stats(),
  };
}
