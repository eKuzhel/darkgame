/**
 * createSession({ canvas, fight, onStep, onHud, onEnd, onFail, audio, quality })
 *   → { start, pause, resume, surrender, destroy }
 *
 * fight — объект боя из start-fight: { seed, salts, log, player, opponent, level }. С непустым log бой
 * продолжается с последнего принятого тика. Без salts (или null) бой идёт без сервера.
 * onStep({ from, log }) → Promise<{ data: { ticks, salts } } | { error }> — отправка step-fight.
 * onEnd({ win, ticks, from, log }) — итог, log — хвост записи с тика from; то же возвращает surrender().
 * onFail(error) — сервер отказался вести бой дальше, итога не будет.
 * Касания: controls: { stick, base, knob, attack, block, special }, либо session.input.mount(el).
 */
/* eslint-disable import/extensions */
import { createFight, step, createRecorder } from '../core/index.js';
import { createRenderer } from '../render/index.js';
import { createInput } from '../input/index.js';
import { createSessionWith } from './createSession.js';

export function createSession(options) {
  return createSessionWith(
    { createFight, step, createRecorder, createRenderer, createInput },
    options,
  );
}

export default createSession;
