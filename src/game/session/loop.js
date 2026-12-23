/**
 * Цикл с фиксированным шагом (по мотивам src/core/Loop.ts из Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT).
 * Симуляция идёт ровно 60 раз в секунду, не больше 5 шагов за кадр. Если requestAnimationFrame
 * молчит (скрытая панель, часть вебвью), кадры крутит таймер.
 */
export const STEP_MS = 1000 / 60;
export const MAX_STEPS = 5;
const STALL_MS = 100;

export function browserClock() {
  return {
    now: () => performance.now(),
    raf: (fn) => window.requestAnimationFrame(fn),
    caf: (id) => window.cancelAnimationFrame(id),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  };
}

export function createLoop({ update, render, clock = browserClock() }) {
  let running = false;
  let stalled = false; // rAF не приходит, ведём по таймеру
  let last = 0;
  let acc = 0;
  let rafId = null;
  let timerId = null;

  const cancel = () => {
    if (rafId !== null) clock.caf(rafId);
    if (timerId !== null) clock.clearTimeout(timerId);
    rafId = null;
    timerId = null;
  };

  const frame = () => {
    const now = clock.now();
    const elapsed = Math.max(0, now - last);
    last = now;
    acc += elapsed;
    let steps = 0;
    while (running && acc >= STEP_MS - 1e-6 && steps < MAX_STEPS) {
      update();
      acc -= STEP_MS;
      steps += 1;
    }
    // отставание сверх пяти шагов отбрасываем, а не догоняем
    if (acc >= STEP_MS) acc = 0;
    if (running)
      render(
        Math.min(1, Math.max(0, acc / STEP_MS)),
        Math.min(elapsed, STEP_MS * MAX_STEPS) / 1000,
      );
  };

  const schedule = () => {
    const tick = (fromRaf) => () => {
      cancel();
      if (!running) return;
      stalled = !fromRaf;
      frame();
      // update или render могли остановить и снова запустить цикл
      if (running && rafId === null && timerId === null) schedule();
    };
    rafId = clock.raf(tick(true));
    timerId = clock.setTimeout(tick(false), stalled ? STEP_MS : STALL_MS);
  };

  return {
    get running() {
      return running;
    },
    start() {
      if (running) return;
      running = true;
      last = clock.now();
      acc = 0;
      schedule();
    },
    stop() {
      running = false;
      cancel();
    },
  };
}
