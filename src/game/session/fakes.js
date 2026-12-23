/** Подделки для тестов сессии: часы и сервер, который держит правила раздела 6 SPEC.md. */
/* eslint-disable import/extensions */
import { createHmac } from 'node:crypto';
import { STEP_TICKS, replay } from '../core/index.js';
import { STEP_MS } from './loop.js';

export function fakeClock({ rafEvery = STEP_MS } = {}) {
  let time = 0;
  let id = 0;
  const jobs = new Map(); // id → { at, fn }
  const clock = {
    rafAlive: true,
    now: () => time,
    raf(fn) {
      id += 1;
      jobs.set(id, { at: time + rafEvery, fn, raf: true });
      return id;
    },
    caf: (n) => jobs.delete(n),
    setTimeout(fn, ms) {
      id += 1;
      jobs.set(id, { at: time + ms, fn });
      return id;
    },
    clearTimeout: (n) => jobs.delete(n),
    advance(ms) {
      const end = time + ms;
      for (;;) {
        let best = null;
        jobs.forEach((job, key) => {
          if (job.raf && !clock.rafAlive) return;
          if (job.at <= end && (!best || job.at < best.job.at)) best = { key, job };
        });
        if (!best) break;
        jobs.delete(best.key);
        time = Math.max(time, best.job.at);
        best.job.fn();
      }
      time = end;
    },
    pending: () => jobs.size,
  };
  return clock;
}

const flush = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Время идёт мелкими шагами, чтобы между ними успевали сработать промисы. */
export async function play(clock, ms, until = () => false) {
  for (let left = ms; left > 0 && !until(); left -= 10) {
    clock.advance(Math.min(10, left));
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }
}

export const countTicks = (log) => log.reduce((sum, [ticks]) => sum + ticks, 0);

const masksOf = (log) => log.flatMap(([ticks, mask]) => Array(ticks).fill(mask));

const logOf = (masks) => masks.map((mask) => [1, mask]);

const refuse = (code) => ({ error: { message: code, text: code } });

/**
 * net.mode: 'ok' | 'offline' (запрос не дошёл) | 'lost' (дошёл, ответ потерялся) | 'hang' (ответа нет
 * до таймаута). net.queue — режимы ближайших запросов, дальше действует mode.
 */
export function createServer({ clock, seed = 7, level = 1, salt = 'key', log = [] } = {}) {
  const base = { seed, level, player: 'supernova', opponent: 'needls' };
  let masks = masksOf(log);
  const played = masks.length; // сыграно до начала этих часов
  let closed = null;
  const net = { mode: 'ok', latency: 60, timeout: 6000, queue: [] };
  const stats = { steps: [], finishes: 0, inFlight: 0, maxInFlight: 0 };

  const saltAt = (i) =>
    // eslint-disable-next-line no-bitwise
    createHmac('sha256', salt).update(String(i)).digest().readUInt32BE(0) & 0x7fffffff;
  const saltsFor = (ticks) =>
    Array.from({ length: Math.trunc(ticks / STEP_TICKS) + 1 }, (_, i) => saltAt(i));

  /** Общие для шага и финиша правила: перекрытие, разрыв, предел в два куска, время. */
  const merge = (from, part) => {
    const added = masksOf(part);
    if (!added.length || !Number.isInteger(from) || from < 0 || from > masks.length)
      return refuse('bad_result');
    if (from + added.length > masks.length + 2 * STEP_TICKS) return refuse('bad_result');
    const same = added.every((mask, i) => from + i >= masks.length || masks[from + i] === mask);
    if (!same) return refuse('step_conflict');
    const next = [...masks, ...added.slice(masks.length - from)];
    if (next.length > (clock.now() / 1000 + 3) * 60 + played) return refuse('too_fast');
    return { next };
  };

  const step = ({ from, log: part }) => {
    if (closed) return refuse(closed === 'finished' ? 'fight_finished' : closed);
    if (countTicks(part) % STEP_TICKS) return refuse('bad_result');
    const { error, next } = merge(from, part);
    if (error) return { error };
    masks = next;
    return { data: { ticks: masks.length, salts: saltsFor(masks.length) } };
  };

  const finish = ({ win, from, log: part }) => {
    stats.finishes += 1;
    if (closed) return refuse(closed === 'finished' ? 'fight_finished' : closed);
    const { error, next } = merge(from, part);
    if (error) return { error };
    const result = replay({ ...base, salts: saltsFor(next.length), log: logOf(next) });
    if (win && !(result?.win && result.ticks === next.length)) return refuse('bad_result');
    masks = next;
    closed = 'finished';
    return { data: { won: Boolean(result?.win), result, ticks: next.length } };
  };

  return {
    net,
    stats,
    step,
    finish,
    fight: () => ({
      id: 1,
      ...base,
      salts: saltsFor(masks.length),
      log: logOf(masks),
    }),
    close: (code) => {
      closed = code;
    },
    /** Вторая вкладка сыграла ещё кусок по-своему. */
    playElsewhere: (mask) => {
      masks = [...masks, ...Array(STEP_TICKS).fill(mask)];
    },
    get ticks() {
      return masks.length;
    },
    send(chunk) {
      const mode = net.queue.shift() || net.mode;
      stats.steps.push({ at: clock.now(), from: chunk.from, ticks: countTicks(chunk.log), mode });
      stats.inFlight += 1;
      stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
      return new Promise((resolve) => {
        const done = (answer, ms) =>
          clock.setTimeout(() => {
            stats.inFlight -= 1;
            resolve(typeof answer === 'function' ? answer() : answer);
          }, ms);
        if (mode === 'offline') done(refuse('network'), 5);
        else if (mode === 'hang') done(refuse('network'), net.timeout);
        else if (mode === 'lost') {
          step(chunk);
          done(refuse('network'), net.latency);
        } else done(() => step(chunk), net.latency);
      });
    },
  };
}
