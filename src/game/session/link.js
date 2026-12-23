/**
 * Связь боя с сервером: отдаёт записанный ввод кусками по STEP_TICKS тиков и получает за них соли.
 * Правила — SPEC.md, раздел 6 «Шаги боя». Как отправлять, решает вызывающий: send({ from, log })
 * возвращает { data: { ticks, salts } } или { error: { message: код } }.
 */
/* eslint-disable import/extensions */
import { STEP_TICKS } from '../core/constants.js';

const RETRY_MS = [300, 700, 1500, 3000];
const TOO_FAST_MS = 1000;

/** Часть записи [[тики, маска], ...] с тика from до тика to. */
export function sliceLog(log, from, to = Infinity) {
  const part = [];
  let at = 0;
  for (let i = 0; i < log.length && at < to; i += 1) {
    const [ticks, mask] = log[i];
    const count = Math.min(at + ticks, to) - Math.max(at, from);
    if (count > 0) part.push([count, mask]);
    at += ticks;
  }
  return part;
}

/**
 * accepted — сколько тиков сервер уже принял, readLog() — вся запись боя с нулевого тика.
 * onSalts(salts) — все известные соли, onFail(error) — окончательный отказ, после него связь закрыта.
 */
export function createLink({ accepted: start = 0, readLog, send, clock, onSalts, onFail }) {
  let accepted = start;
  let ready = start; // до этого тика куски записаны целиком
  let busy = false;
  let closed = false;
  let failures = 0;
  let timer = null;

  const stopTimer = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };

  const retry = (ms) => {
    timer = clock.setTimeout(() => {
      timer = null;
      // eslint-disable-next-line no-use-before-define
      pump();
    }, ms);
  };

  const request = async (chunk) => {
    try {
      return (await send(chunk)) || {};
    } catch {
      return {};
    }
  };

  /** Один запрос за раз: в него входит всё, что накопилось с последнего ответа. */
  async function pump() {
    if (closed || busy || timer !== null || ready <= accepted) return;
    busy = true;
    const from = accepted;
    const to = ready;
    const { data, error } = await request({ from, log: sliceLog(readLog(), from, to) });
    busy = false;
    if (closed) return;

    const code = error?.message;
    if (code === 'too_fast') {
      retry(TOO_FAST_MS);
      return;
    }
    if (code && code !== 'network') {
      closed = true;
      onFail?.(error);
      return;
    }

    // запись той же длины могла уйти дальше в другой вкладке: считаем только своё
    const ticks = Math.min(to, Number(data?.ticks) || 0);
    const isFull = ticks > from && data.salts?.length > ticks / STEP_TICKS;
    if (!isFull) {
      retry(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      failures += 1;
      return;
    }
    failures = 0;
    accepted = ticks;
    onSalts(data.salts);
    pump();
  }

  return {
    get accepted() {
      return accepted;
    },
    /** Записан ещё один тик, всего их tick. */
    advance(tick) {
      if (tick % STEP_TICKS) return;
      ready = tick;
      pump();
    },
    /** Не ждать следующей попытки: сеть вернулась или игрок нажал «Продолжить». */
    kick() {
      if (closed || timer === null) return;
      stopTimer();
      failures = 0;
      pump();
    },
    /** Дальше запись закрывает finish-fight, ответ на идущий запрос уже не нужен. */
    close() {
      closed = true;
      stopTimer();
    },
  };
}
