/**
 * Звук игры. Один экземпляр на все экраны:
 *
 *   const audio = createAudio();       // контекст оживает с первым жестом
 *   audio.setScene('menu');            // 'menu' | 'fight' | 'off'
 *   audio.ui('tap' | 'select' | 'confirm');
 *   audio.toggleMute(); audio.isMuted();
 *   audio.destroy();                   // при уходе из раздела игры
 *
 * В бою остальное делает session: handleEvents, result, countdown, setPaused.
 */
/* eslint-disable import/extensions */
import { createMix } from './mix.js';
import * as sfx from './sfx.js';
import { bpm, playStep } from './music.js';

export const MUTE_KEY = 'darkgame-muted';
const TICK_MS = 30;
const AHEAD = 0.14;
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];

// вид спецприёма по бойцу: на случай, если в событии его нет
const SPECIAL_KIND = {
  'grape-core': 'projectile',
  'darkgame-cola': 'dash',
  supernova: 'burst',
  'falling-star': 'strike',
  needls: 'projectile',
  'wild-forest': 'trap',
  'yagoda-malina': 'pull',
  'ice-granny': 'wave',
  'bloody-orange': 'saw',
  lemonblast: 'burst',
  'cherry-rocks': 'dash',
  'mango-lassi': 'burst',
  superpupernova: 'burst',
};
// у каждого бойца свой оттенок голоса оружия
const PITCH = {
  'grape-core': 0.84,
  'darkgame-cola': 1.08,
  supernova: 1.18,
  'falling-star': 1.12,
  needls: 1.3,
  'wild-forest': 0.76,
  'yagoda-malina': 1,
  'ice-granny': 1.06,
  'bloody-orange': 0.96,
  lemonblast: 1.22,
  'cherry-rocks': 0.8,
  'mango-lassi': 0.92,
  superpupernova: 0.72,
};

const readMuted = () => {
  try {
    return globalThis.localStorage?.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
};

export function createAudio({
  window: win = globalThis.window,
  document: doc = globalThis.document,
} = {}) {
  const Ctor = win?.AudioContext || win?.webkitAudioContext;
  let ctx = null;
  let mix = null;
  let muted = readMuted();
  let scene = 'off';
  let paused = false;
  let destroyed = false;
  let timer = null;
  let next = 0;
  let index = 0;
  let danger = 0;
  let lowTime = false;
  let nextPulse = 0;
  const offs = [];

  const running = () => !!ctx && ctx.state === 'running';
  const now = () => ctx.currentTime + 0.005;

  const syncMusic = () => mix?.fadeMusic(!paused && scene !== 'off');

  const pump = () => {
    if (!running() || paused || muted || scene === 'off') return;
    const time = ctx.currentTime;
    // после простоя не играем пропущенное пачкой
    if (next < time - 0.2) next = time + 0.02;
    while (next < time + AHEAD) {
      playStep(mix, next, index, scene, danger);
      next += 60 / bpm(scene, danger) / 4;
      index += 1;
    }
    if (lowTime && time >= nextPulse) {
      nextPulse = time + 1;
      sfx.lowTime(mix, time + 0.01);
    }
  };

  const wake = () => {
    if (destroyed || !Ctor || doc?.visibilityState === 'hidden') return;
    try {
      if (!ctx) {
        ctx = new Ctor({ latencyHint: 'interactive' });
        mix = createMix(ctx);
        mix.setMuted(muted, true);
        syncMusic();
        timer = win.setInterval(pump, TICK_MS);
      }
      if (ctx.state !== 'running') {
        ctx.resume()?.catch?.(() => {});
        // iOS открывает звук только после запуска источника внутри жеста
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        src.connect(ctx.destination);
        src.start(0);
      }
    } catch {
      // нет аудиоустройства или лимит контекстов: играем молча
      ctx = null;
      mix = null;
    }
  };

  const listen = (el, type, fn) => {
    if (!el?.addEventListener) return;
    el.addEventListener(type, fn, true);
    offs.push(() => el.removeEventListener(type, fn, true));
  };

  // слушаем всегда: iOS умеет снова усыпить контекст после звонка или блокировки
  GESTURES.forEach((type) => listen(win, type, wake));
  listen(doc, 'visibilitychange', () => {
    if (!ctx) return;
    if (doc.visibilityState === 'hidden') ctx.suspend()?.catch?.(() => {});
    else ctx.resume()?.catch?.(() => {});
  });

  const play = (fn, ...args) => {
    if (muted || !running()) return;
    fn(mix, now(), ...args);
  };

  const slugOf = (state, i) => state?.fighters?.[i]?.slug;

  const onEvent = (e, state) => {
    const actor = e.by ?? e.who;
    const slug = slugOf(state, actor);
    const pitch = PITCH[slug] || 1;
    switch (e.t) {
      case 'roundStart':
        lowTime = false;
        play(sfx.gong, 1);
        break;
      case 'fight':
        play(sfx.gong, 0.6);
        break;
      case 'whoosh':
        play(sfx.whoosh, /heavy|special|light3/.test(e.move || e.kind || ''), pitch);
        break;
      case 'hit':
        play(sfx.hit, sfx.hitWeight(e.dmg), pitch);
        break;
      case 'block':
        play(sfx.block, pitch);
        break;
      case 'parry':
        play(sfx.parry, pitch);
        break;
      case 'guardBreak':
        play(sfx.guardBreak);
        break;
      case 'special': {
        const kind = sfx.specials[e.kind] ? e.kind : SPECIAL_KIND[slug];
        // корни трещат, когда ловушка появляется; на замахе только нарастание
        if (kind === 'trap') play(sfx.launch);
        else play(sfx.special, kind, pitch);
        break;
      }
      case 'projectile':
        play(sfx.whoosh, false, pitch * 1.4);
        break;
      case 'projectileEnd':
        play(sfx.projectileEnd);
        break;
      case 'trap':
        play(sfx.special, 'trap', pitch);
        break;
      case 'launch':
        play(sfx.launch);
        break;
      case 'jump':
        play(sfx.jump);
        break;
      case 'land':
        // падение после подброса тяжелее обычного приземления
        if (e.kind === 'fall') play(sfx.hit, 1, 0.6);
        else play(sfx.land);
        break;
      case 'step':
        play(sfx.step, pitch);
        break;
      case 'ko':
        lowTime = false;
        play(sfx.ko);
        break;
      case 'timeUp':
        lowTime = false;
        play(sfx.timeUp);
        break;
      case 'roundEnd':
        lowTime = false;
        break;
      case 'phase2':
        play(sfx.phase2);
        break;
      case 'lowTime':
        lowTime = true;
        nextPulse = 0;
        break;
      default:
    }
  };

  return {
    get available() {
      return !!Ctor;
    },
    get context() {
      return ctx;
    },
    unlock: wake,
    isMuted: () => muted,
    setMuted(value) {
      muted = !!value;
      try {
        globalThis.localStorage?.setItem(MUTE_KEY, muted ? '1' : '0');
      } catch {
        // хранилище закрыто: выбор проживёт до перезагрузки
      }
      mix?.setMuted(muted);
    },
    toggleMute() {
      this.setMuted(!muted);
      return muted;
    },
    setScene(name) {
      if (name === scene) return;
      scene = name;
      index = 0;
      next = 0;
      danger = 0;
      lowTime = false;
      syncMusic();
    },
    setPaused(value) {
      paused = !!value;
      syncMusic();
    },
    handleEvents(events, state) {
      if (destroyed) return;
      if (state?.fighters) {
        // чем меньше здоровья у игрока и чем дальше босс, тем плотнее бит
        const [p, o] = state.fighters;
        const hurt = 1 - p.hp / (p.hpMax || 1);
        const close = 1 - o.hp / (o.hpMax || 1);
        danger = Math.min(1, Math.max(hurt, close * 0.7, o.phase2 ? 0.85 : 0, lowTime ? 0.75 : 0));
      }
      for (let i = 0; i < events.length; i += 1) onEvent(events[i], state);
    },
    result(won) {
      lowTime = false;
      this.setScene('off');
      if (!muted && running()) (won ? sfx.win : sfx.lose)(mix, ctx.currentTime + 0.9);
    },
    countdown(n) {
      play(sfx.countdown, n);
    },
    ui(name) {
      wake();
      play(sfx.ui, name);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      offs.splice(0).forEach((off) => off());
      if (timer !== null) win.clearInterval(timer);
      ctx?.close?.()?.catch?.(() => {});
      ctx = null;
      mix = null;
    },
  };
}

export default createAudio;
