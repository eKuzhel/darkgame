/**
 * Ввод боя: касания и клавиатура сводятся в битовую маску из core/constants.js.
 *
 *   const input = createInput();
 *   input.bind({ stick, base, knob, attack, block, special });  // свои DOM-элементы
 *   input.mount(root);                                          // или готовая раскладка
 *   input.getMask();  // раз в тик: удерживаемое плюс всё, что успели тапнуть с прошлого вызова
 */
/* eslint-disable no-bitwise, import/extensions */ // ввод - это битовая маска
import { INPUT } from '../core/constants.js';
import mountControls from './layout.js';

const KEYS = {
  KeyA: INPUT.LEFT,
  ArrowLeft: INPUT.LEFT,
  KeyD: INPUT.RIGHT,
  ArrowRight: INPUT.RIGHT,
  KeyW: INPUT.UP,
  ArrowUp: INPUT.UP,
  Space: INPUT.UP,
  KeyJ: INPUT.ATTACK,
  KeyK: INPUT.BLOCK,
  KeyL: INPUT.SPECIAL,
};

export const STICK = { dead: 14, up: 34, radius: 56 };

const BUTTONS = [
  ['attack', INPUT.ATTACK],
  ['block', INPUT.BLOCK],
  ['special', INPUT.SPECIAL],
];

const typing = (el) =>
  !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ''));

/** Направления стика по смещению пальца; ось y экрана смотрит вниз. */
export function stickMask(dx, dy) {
  let mask = 0;
  if (dx <= -STICK.dead) mask |= INPUT.LEFT;
  if (dx >= STICK.dead) mask |= INPUT.RIGHT;
  if (dy <= -STICK.up) mask |= INPUT.UP;
  return mask;
}

export function createInput({
  target = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  const keys = new Set(); // коды нажатых клавиш
  const pointers = new Map(); // pointerId → { bit, el }
  let stick = null; // { id, x, y, mask, els }
  let tapped = 0;
  let enabled = true;
  let destroyed = false;
  let locked = null;
  let mounted = null;
  const unbind = [];
  const buttons = {};

  const listen = (el, type, fn, opts) => {
    if (!el?.addEventListener) return () => {};
    el.addEventListener(type, fn, opts);
    return () => el.removeEventListener(type, fn, opts);
  };

  const held = () => {
    let mask = stick ? stick.mask : 0;
    keys.forEach((code) => {
      mask |= KEYS[code];
    });
    pointers.forEach((p) => {
      mask |= p.bit;
    });
    return mask;
  };

  const showPressed = (el) => {
    const on = [...pointers.values()].some((p) => p.el === el);
    if (on) el.setAttribute('data-pressed', '');
    else el.removeAttribute('data-pressed');
  };

  const drawStick = (els, state) => {
    const { zone, base, knob } = els;
    if (!state) {
      zone.removeAttribute('data-active');
      if (knob) knob.style.transform = '';
      if (base) {
        base.style.left = '';
        base.style.top = '';
      }
      return;
    }
    const rect = zone.getBoundingClientRect();
    zone.setAttribute('data-active', '');
    if (base) {
      base.style.left = `${state.x - rect.left}px`;
      base.style.top = `${state.y - rect.top}px`;
    }
    if (knob) knob.style.transform = `translate(${state.dx}px, ${state.dy}px)`;
  };

  const releaseStick = () => {
    if (!stick) return;
    const { els } = stick;
    stick = null;
    drawStick(els, null);
  };

  const releaseAll = () => {
    keys.clear();
    tapped = 0;
    const els = [...pointers.values()].map((p) => p.el);
    pointers.clear();
    els.forEach(showPressed);
    releaseStick();
  };

  const capture = (el, e) => {
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      // указатель уже отпущен
    }
  };

  /** Запрещает прокрутку, зум, меню по долгому тапу и выделение на элементе управления. */
  const harden = (el) => {
    const { style } = el;
    style.touchAction = 'none';
    style.userSelect = 'none';
    style.webkitUserSelect = 'none';
    style.webkitTouchCallout = 'none';
    style.webkitTapHighlightColor = 'transparent';
    const stop = (e) => e.preventDefault();
    ['touchstart', 'touchmove', 'touchend', 'contextmenu', 'selectstart', 'dblclick'].forEach(
      (type) => {
        unbind.push(listen(el, type, stop, { passive: false }));
      },
    );
  };

  const bindButton = (el, bit) => {
    harden(el);
    unbind.push(
      listen(el, 'pointerdown', (e) => {
        e.preventDefault();
        if (!enabled) return;
        capture(el, e);
        pointers.set(e.pointerId, { bit, el });
        tapped |= bit;
        showPressed(el);
      }),
    );
    const up = (e) => {
      if (pointers.get(e.pointerId)?.el !== el) return;
      pointers.delete(e.pointerId);
      // отменённое системой касание не должно превратиться в удар
      if (e.type === 'pointercancel') tapped &= ~bit;
      showPressed(el);
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
      unbind.push(listen(el, type, up));
    });
  };

  const bindStick = (els) => {
    const { zone } = els;
    harden(zone);
    const move = (e) => {
      if (!stick || stick.id !== e.pointerId) return;
      let dx = e.clientX - stick.x;
      let dy = e.clientY - stick.y;
      const len = Math.hypot(dx, dy);
      // палец ушёл за радиус: центр тянется следом, чтобы разворот был коротким
      if (len > STICK.radius) {
        const extra = (len - STICK.radius) / len;
        stick.x += dx * extra;
        stick.y += dy * extra;
        dx -= dx * extra;
        dy -= dy * extra;
      }
      stick.dx = dx;
      stick.dy = dy;
      stick.mask = stickMask(dx, dy);
      tapped |= stick.mask & INPUT.UP;
      drawStick(els, stick);
    };
    unbind.push(
      listen(zone, 'pointerdown', (e) => {
        e.preventDefault();
        if (!enabled || stick) return;
        capture(zone, e);
        stick = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          dx: 0,
          dy: 0,
          mask: 0,
          els,
        };
        drawStick(els, stick);
      }),
    );
    unbind.push(listen(zone, 'pointermove', move));
    const up = (e) => {
      if (stick?.id !== e.pointerId) return;
      if (e.type === 'pointercancel') tapped &= ~INPUT.UP;
      releaseStick();
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
      unbind.push(listen(zone, type, up));
    });
  };

  unbind.push(
    listen(target, 'keydown', (e) => {
      if (!enabled || !KEYS[e.code]) return;
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      e.preventDefault(); // пробел и стрелки не должны крутить страницу
      if (e.repeat) return;
      keys.add(e.code);
      tapped |= KEYS[e.code];
    }),
  );
  unbind.push(
    listen(target, 'keyup', (e) => {
      keys.delete(e.code);
    }),
  );
  unbind.push(listen(target, 'blur', releaseAll));

  /** Пока идёт бой, страница под игрой не прокручивается, не зумится и не выделяется. */
  const setPageLock = (on) => {
    if (on === !!locked || !doc?.documentElement) return;
    if (!on) {
      locked();
      locked = null;
      return;
    }
    const nodes = [doc.documentElement, doc.body].filter(Boolean);
    const props = ['overscrollBehavior', 'userSelect', 'webkitUserSelect', 'webkitTouchCallout'];
    const saved = nodes.map((n) => props.map((p) => n.style[p]));
    nodes.forEach((n) => {
      const { style } = n;
      style.overscrollBehavior = 'none';
      style.userSelect = 'none';
      style.webkitUserSelect = 'none';
      style.webkitTouchCallout = 'none';
    });
    const stop = (e) => {
      if (e.cancelable && !typing(e.target)) e.preventDefault();
    };
    const offs = ['touchmove', 'gesturestart', 'contextmenu'].map((type) =>
      listen(doc, type, stop, { passive: false }),
    );
    // в Telegram свайп вниз иначе сворачивает приложение посреди боя
    const tg = target?.Telegram?.WebApp;
    tg?.disableVerticalSwipes?.();
    locked = () => {
      offs.forEach((off) => off());
      nodes.forEach((n, i) => {
        props.forEach((p, j) => {
          const { style } = n;
          style[p] = saved[i][j];
        });
      });
      tg?.enableVerticalSwipes?.();
    };
  };

  const api = {
    getMask() {
      const mask = enabled ? held() | tapped : 0;
      tapped = 0;
      return mask;
    },
    releaseAll,
    setEnabled(value) {
      enabled = !!value && !destroyed;
      if (!enabled) releaseAll();
    },
    setPageLock,
    bind({ stick: zone, base, knob, ...els } = {}) {
      if (destroyed) return api;
      if (zone) bindStick({ zone, base, knob });
      BUTTONS.forEach(([name, bit]) => {
        if (!els[name]) return;
        buttons[name] = els[name];
        bindButton(els[name], bit);
      });
      return api;
    },
    /** Строит готовую раскладку под большой палец внутри root. */
    mount(root, labels) {
      if (destroyed || mounted) return api;
      mounted = mountControls(root, labels);
      return api.bind(mounted.elements);
    },
    setSpecialReady(ready) {
      const el = buttons.special;
      if (!el) return;
      if (ready) el.setAttribute('data-ready', '');
      else el.removeAttribute('data-ready');
    },
    destroy() {
      if (destroyed) return;
      releaseAll();
      setPageLock(false);
      destroyed = true;
      enabled = false;
      unbind.splice(0).forEach((off) => off());
      mounted?.remove();
      mounted = null;
    },
  };
  return api;
}

export default createInput;
