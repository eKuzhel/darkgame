/**
 * Микшер и кирпичики синтеза (по мотивам src/audio/mix.ts и synth.ts из Shinobi Duel,
 * (c) 2026 Prasenjit Nayak, MIT).
 *
 *   sfx ───────────────┐
 *   music ─ duck ──────┼─ master ─ срез инфраниза ─ glue ─ limiter ─ мягкий клиппер ─ mute ─ выход
 *   reverb ────────────┘
 *
 * Работает на любом контексте, в том числе OfflineAudioContext.
 */
/* eslint-disable no-bitwise */ // ГСЧ шума

/** Детерминированный шум, чтобы офлайн-рендер сравнивался от запуска к запуску. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise(ctx, secs, seed) {
  const r = rng(seed);
  const len = Math.floor(ctx.sampleRate * secs);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = r() * 2 - 1;
  return buf;
}

/** Темнеющий хвост пустого зала: стерео, каналы независимы. */
function makeImpulse(ctx, secs) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * secs);
  const ir = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c += 1) {
    const r = rng(11 + c * 7);
    const data = ir.getChannelData(c);
    let lp = 0;
    let energy = 0;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const k = Math.min(0.93, 0.2 + t * 0.4);
      lp = lp * k + (r() * 2 - 1) * (1 - k);
      data[i] = lp * Math.min(1, t / 0.04) * Math.exp(-t * 3.6);
      energy += data[i] * data[i];
    }
    const norm = 0.9 / Math.sqrt(energy + 1e-9);
    for (let i = 0; i < len; i += 1) data[i] *= norm;
  }
  return ir;
}

/** Линейно до 0.85, дальше мягкое колено: выход не выше 0.98. */
function safetyCurve(n = 4096) {
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = ((i / (n - 1)) * 2 - 1) * 1.6;
    const ax = Math.abs(x);
    const y = ax <= 0.85 ? ax : 0.85 + 0.13 * Math.tanh((ax - 0.85) / 0.13);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export const LEVELS = { master: 0.8, sfx: 0.85, music: 0.34, verb: 0.4 };

export function createMix(ctx, dest = ctx.destination) {
  const gain = (value) => {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  };
  const filter = (type, frequency, q) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    if (q) node.Q.value = q;
    return node;
  };
  const compressor = (threshold, knee, ratio, attack, release) => {
    const node = ctx.createDynamicsCompressor();
    node.threshold.value = threshold;
    node.knee.value = knee;
    node.ratio.value = ratio;
    node.attack.value = attack;
    node.release.value = release;
    return node;
  };

  const noise = makeNoise(ctx, 3, 1);
  const noiseRandom = rng(77);
  const mute = gain(1);
  const master = gain(LEVELS.master);
  const clip = ctx.createWaveShaper();
  clip.curve = safetyCurve();
  clip.oversample = 'none'; // передискретизация сама даёт выбросы выше потолка
  master
    .connect(filter('highpass', 28))
    .connect(compressor(-16, 10, 3, 0.006, 0.2))
    .connect(compressor(-4, 0, 20, 0.001, 0.08))
    .connect(gain(1 / 1.6))
    .connect(clip)
    .connect(mute)
    .connect(dest);

  const sfx = gain(LEVELS.sfx);
  const music = gain(LEVELS.music);
  const duckGain = gain(1);
  sfx.connect(master);
  music.connect(duckGain).connect(master);

  const reverb = gain(1);
  const conv = ctx.createConvolver();
  conv.normalize = false;
  conv.buffer = makeImpulse(ctx, 1.8);
  reverb.connect(filter('highpass', 220)).connect(conv).connect(gain(LEVELS.verb)).connect(master);

  const cleanup = (src, nodes) => {
    // eslint-disable-next-line no-param-reassign
    src.onended = () => {
      src.disconnect();
      nodes.forEach((node) => node.disconnect());
    };
  };
  const send = (from, amount, nodes) => {
    if (!amount) return;
    const node = gain(amount);
    from.connect(node).connect(reverb);
    nodes.push(node);
  };
  const envelope = (t, dur, level, attack) => {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0003, t + dur);
    return env;
  };

  /** Тон с глиссандо f0 → f1. */
  const tone = (
    t,
    {
      f0,
      f1 = f0,
      dur,
      level,
      type = 'sine',
      attack = 0.002,
      glide = dur,
      verb = 0,
      lowpass = 0,
      out = sfx,
    },
  ) => {
    const src = ctx.createOscillator();
    src.type = type;
    src.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) src.frequency.exponentialRampToValueAtTime(f1, t + glide);
    const env = envelope(t, dur, level, Math.min(attack, dur * 0.8));
    const nodes = [env];
    if (lowpass) {
      const lp = filter('lowpass', lowpass);
      src.connect(lp).connect(env);
      nodes.push(lp);
    } else src.connect(env);
    env.connect(out);
    send(env, verb, nodes);
    cleanup(src, nodes);
    src.start(t);
    src.stop(t + dur + 0.02);
  };

  /** Фильтрованный шумовой всплеск; attack близко к dur даёт нарастающий взмах. */
  const hiss = (
    t,
    { dur, level, type = 'bandpass', f0, f1 = 0, q = 1, attack = 0.002, verb = 0, out = sfx },
  ) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = filter(type, f0, q);
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const env = envelope(t, dur, level, Math.min(attack, dur * 0.8));
    src.connect(f).connect(env).connect(out);
    const nodes = [f, env];
    send(env, verb, nodes);
    cleanup(src, nodes);
    src.start(t, noiseRandom() * 2);
    src.stop(t + dur + 0.02);
  };

  /** Приглушить музыку под удар и плавно вернуть. */
  const duck = (depth, t = ctx.currentTime, hold = 0.1, release = 0.6) => {
    const p = duckGain.gain;
    p.cancelScheduledValues(t);
    p.setTargetAtTime(depth, t, 0.008);
    p.setTargetAtTime(1, t + hold + 0.03, release / 3);
  };

  return {
    ctx,
    sfx,
    music,
    reverb,
    master,
    tone,
    hiss,
    duck,
    /** На паузе и после боя убираем музыку вместе с уже запланированным хвостом. */
    fadeMusic(on) {
      music.gain.setTargetAtTime(on ? LEVELS.music : 0, ctx.currentTime, 0.08);
    },
    setMuted(muted, immediate) {
      const value = muted ? 0 : 1;
      if (immediate) mute.gain.value = value;
      else mute.gain.setTargetAtTime(value, ctx.currentTime, 0.02);
    },
  };
}
