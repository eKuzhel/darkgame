import { saturate } from './util.js';

/**
 * Ступени качества. Меняются на лету: сцена не пересобирается, включаются и выключаются
 * только дорогие части.
 */
export const TIERS = {
  low: {
    name: 'low',
    maxPixels: 900000,
    dpr: 1,
    post: false,
    msaa: 0,
    bloomLevels: 0,
    ao: false,
    aberration: false,
    shadow: 0,
    reflection: 0,
    cloth: false,
    particles: 0.4,
    dust: 120,
    smoke: 2,
    lights: 1,
  },
  mid: {
    name: 'mid',
    maxPixels: 1700000,
    dpr: 1.5,
    post: true,
    msaa: 2,
    bloomLevels: 4,
    ao: false,
    aberration: false,
    shadow: 1024,
    reflection: 0.35,
    cloth: true,
    clothIterations: 2,
    particles: 0.7,
    dust: 260,
    smoke: 4,
    lights: 2,
  },
  high: {
    name: 'high',
    maxPixels: 3200000,
    dpr: 2,
    post: true,
    msaa: 4,
    bloomLevels: 6,
    ao: true,
    aberration: true,
    shadow: 2048,
    reflection: 0.5,
    cloth: true,
    clothIterations: 4,
    particles: 1,
    dust: 520,
    smoke: 6,
    lights: 2,
  },
};

const ORDER = ['low', 'mid', 'high'];
export const nextTierDown = (name) => ORDER[Math.max(0, ORDER.indexOf(name) - 1)];

function gpuName(gl) {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).toLowerCase();
  } catch (e) {
    return '';
  }
}

/** Стартовая ступень по устройству. Ошибиться не страшно: дальше решает счётчик кадров. */
function detectTier(gl) {
  const gpu = gpuName(gl);
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 8;
  const hasHalfFloat = !!(
    gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
  );
  if (!hasHalfFloat || /swiftshader|llvmpipe|software|basic render/.test(gpu)) return 'low';
  if (memory <= 3 || cores <= 3) return 'low';
  const adreno = gpu.match(/adreno[^0-9]*(\d)(\d+)/);
  if (adreno) {
    if (+adreno[1] < 6) return 'low';
    return +adreno[1] >= 7 && adreno[2] >= '30' ? 'high' : 'mid';
  }
  const mali = gpu.match(/mali-(g|t)(\d+)/);
  if (mali) return mali[1] === 't' || +mali[2] < 57 ? 'low' : 'mid';
  if (/powervr|sgx|videocore/.test(gpu)) return 'low';
  // iPhone и iPad называют себя просто Apple GPU
  if (/apple/.test(gpu)) return coarse && cores < 6 ? 'mid' : 'high';
  if (coarse) return 'mid';
  return /intel/.test(gpu) ? 'mid' : 'high';
}

/** Ниже этой частоты просим пощады, если держится две секунды. */
const SLOW_FPS = 45;
/** Доля кадров, которая должна лечь в один такт, чтобы считать частоту ровной. */
const STEADY = 0.85;

/** Следит за кадрами: средняя частота и насколько ровно они идут. */
export class FrameWatch {
  constructor(limit = SLOW_FPS) {
    this.fps = 60;
    this.limit = limit;
    this.reset();
  }

  reset() {
    this.slow = 0;
    this.even = 0;
    // После загрузки и смены ступени компилируются шейдеры: этим кадрам не верим
    this.grace = 1.5;
  }

  /** @returns {boolean} пора ли снизить качество */
  push(dt) {
    // Длинный провал — это свёрнутая вкладка, а не слабая видеокарта
    if (dt <= 0 || dt > 0.25) return false;
    this.even += ((Math.abs(dt * this.fps - 1) < 0.14 ? 1 : 0) - this.even) * saturate(dt * 2.5);
    this.fps += (1 / dt - this.fps) * saturate(dt * 2.5);
    if (this.grace > 0) {
      this.grace -= dt;
      return false;
    }
    this.slow = this.fps < this.limit ? this.slow + dt : Math.max(0, this.slow - dt * 2);
    return this.slow > 2;
  }

  /** Кадры медленные, но идут как по метроному: похоже на ограничение, а не на перегрузку. */
  get steady() {
    return this.even > STEADY;
  }
}

/** Проба: сколько ждать после смены разрешения и сколько мерить, секунды. */
const PROBE_SETTLE = 0.3;
const PROBE_TIME = 0.8;

/**
 * Решает, что делать с медленными кадрами. Энергосбережение на телефоне режет кадры до 30 даже
 * у пустой видеокарты, и снижать из-за него качество бесполезно. Поэтому при ровной низкой
 * частоте сначала проба: секунда вчетверо меньшего разрешения. Кадров не прибавилось — виновата
 * не картинка, качество возвращаем и дальше считаем нормой эту частоту.
 */
export class QualityGovernor {
  /** @param limit порог частоты, если прошлый рендер его уже выяснил */
  constructor(limit) {
    this.watch = new FrameWatch(limit);
    this.probe = null;
  }

  get fps() {
    return this.watch.fps;
  }

  get limit() {
    return this.watch.limit;
  }

  /** Пауза, загрузка, новая ступень: начинаем мерить заново. */
  reset() {
    this.watch.reset();
  }

  /** @returns {'probe'|'restore'|'down'|null} что сделать рендеру */
  push(dt) {
    if (this.probe) return this.pushProbe(dt);
    if (!this.watch.push(dt)) return null;
    if (this.watch.steady) {
      this.probe = { before: this.watch.fps, time: 0, frames: 0, span: 0 };
      return 'probe';
    }
    this.watch.reset();
    return 'down';
  }

  pushProbe(dt) {
    if (dt <= 0 || dt > 0.25) return null;
    const { probe } = this;
    probe.time += dt;
    if (probe.time < PROBE_SETTLE) return null;
    probe.frames += 1;
    probe.span += dt;
    if (probe.span < PROBE_TIME) return null;
    const after = probe.frames / probe.span;
    this.probe = null;
    this.watch.reset();
    this.watch.fps = after;
    if (after > probe.before * 1.15) return 'down';
    this.watch.limit = Math.min(SLOW_FPS, probe.before * 0.8);
    return 'restore';
  }
}

/** Что выяснил прошлый рендер на этой странице: витрина и каждый бой создают свой. */
const known = { tier: '', limit: SLOW_FPS };

export function recallQuality() {
  if (!known.tier) {
    // Спрашиваем у отдельного холста: сглаживание своего надо решить до его создания
    const gl = document.createElement('canvas').getContext('webgl2');
    known.tier = gl ? detectTier(gl) : 'low';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return known;
}

export function rememberQuality(tier, limit) {
  known.tier = tier;
  known.limit = limit;
}
