/**
 * Все звуки боя: только синтез. Каждая функция планирует звук на время t микшера.
 * Приёмы (лязг отбива, глухой блок, взмах) перенесены по мотивам src/audio/Audio.ts
 * из Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT.
 */

/** Вес удара по урону: 0 лёгкий, 1 тяжёлый, 2 спецприём. */
export const hitWeight = (dmg = 0) => {
  if (dmg >= 150) return 2;
  return dmg >= 70 ? 1 : 0;
};

export function hit(m, t, weight = 0, pitch = 1) {
  const k = [0.75, 1, 1.2][weight];
  m.tone(t, {
    f0: (weight ? 140 : 190) * pitch,
    f1: weight ? 42 : 66,
    dur: 0.13 + weight * 0.09,
    level: 0.85 * k,
  });
  m.hiss(t, {
    f0: (2800 - weight * 600) * pitch,
    f1: 900,
    dur: 0.07 + weight * 0.04,
    level: 0.6 * k,
    q: 0.9,
  });
  m.hiss(t, {
    type: 'lowpass',
    f0: 900,
    f1: 200,
    dur: 0.09 + weight * 0.08,
    level: 0.7 * k,
  });
  if (weight) {
    m.tone(t, {
      f0: 420 * pitch,
      f1: 120,
      dur: 0.11,
      level: 0.22,
      type: 'square',
      lowpass: 1400,
    });
    m.duck(weight === 2 ? 0.35 : 0.6, t, 0.08, 0.5);
  }
  if (weight === 2) m.tone(t, { f0: 70, f1: 34, dur: 0.6, level: 0.7, verb: 0.3 });
}

/** Отбив: сухой щелчок и набор негармоничных стальных призвуков с долгим хвостом. */
export function parry(m, t, pitch = 1) {
  m.hiss(t, {
    type: 'highpass',
    f0: 1800,
    q: 0.7,
    dur: 0.02,
    level: 0.45,
    attack: 0.0005,
  });
  m.hiss(t, {
    f0: 4200 * pitch,
    f1: 2600,
    q: 1.1,
    dur: 0.16,
    level: 0.28,
    verb: 0.3,
  });
  m.tone(t, { f0: 190, f1: 70, dur: 0.15, level: 0.5 });
  [
    [1, 0.16, 1.1],
    [1.506, 0.1, 0.8],
    [2.756, 0.08, 0.9],
    [3.98, 0.045, 0.6],
    [5.404, 0.025, 0.45],
  ].forEach(([ratio, level, dur]) => {
    const f = 660 * pitch * ratio;
    m.tone(t, { f0: f, dur, level, attack: 0.001, verb: 0.35 });
    m.tone(t, {
      f0: f * 1.005,
      f1: f,
      dur: dur * 0.8,
      level: level * 0.6,
      verb: 0.2,
    });
  });
  m.duck(0.4, t, 0.14, 0.7);
}

export function block(m, t, pitch = 1) {
  m.tone(t, { f0: 160, f1: 58, dur: 0.18, level: 0.7 });
  m.hiss(t, { f0: 800 * pitch, q: 0.9, dur: 0.09, level: 0.8 });
  [
    [1, 0.14, 0.22],
    [2.41, 0.07, 0.14],
  ].forEach(([ratio, level, dur]) => {
    const f = 430 * pitch * ratio;
    m.tone(t, { f0: f, f1: f * 0.985, dur, level, verb: 0.15 });
  });
}

export function guardBreak(m, t) {
  m.tone(t, { f0: 110, f1: 40, dur: 0.7, level: 0.9, verb: 0.25 });
  m.hiss(t, {
    f0: 2400,
    f1: 260,
    q: 1.2,
    dur: 0.55,
    level: 0.45,
    verb: 0.3,
  });
  [1320, 1870, 2510, 3190].forEach((f, i) => {
    m.tone(t + i * 0.018, {
      f0: f,
      f1: f * 0.98,
      dur: 0.25,
      level: 0.07,
      verb: 0.4,
    });
  });
  m.duck(0.35, t, 0.25, 0.9);
}

export function whoosh(m, t, heavy = false, pitch = 1) {
  const dur = heavy ? 0.3 : 0.17;
  const f = (heavy ? 1100 : 1900) * pitch;
  m.hiss(t, {
    f0: f * 0.45,
    f1: f,
    q: 3.5,
    dur,
    level: heavy ? 1.3 : 0.95,
    attack: dur * 0.55,
  });
  m.hiss(t, {
    type: 'lowpass',
    f0: 700,
    q: 0.7,
    dur: dur * 0.9,
    level: heavy ? 0.5 : 0.3,
    attack: dur * 0.35,
  });
}

export function jump(m, t) {
  m.hiss(t, {
    f0: 400,
    f1: 1400,
    q: 1.5,
    dur: 0.18,
    level: 0.55,
    attack: 0.08,
  });
  m.tone(t, { f0: 130, f1: 220, dur: 0.1, level: 0.28 });
}

export function land(m, t) {
  m.tone(t, { f0: 95, f1: 45, dur: 0.14, level: 0.55 });
  m.hiss(t, { type: 'lowpass', f0: 700, f1: 200, dur: 0.12, level: 0.35 });
}

export function step(m, t, pitch = 1) {
  m.hiss(t, { type: 'lowpass', f0: 500 * pitch, dur: 0.06, level: 0.13 });
  m.tone(t, { f0: 80, f1: 55, dur: 0.06, level: 0.12 });
}

export function launch(m, t) {
  m.hiss(t, {
    f0: 300,
    f1: 2400,
    q: 2,
    dur: 0.32,
    level: 0.9,
    attack: 0.18,
  });
}

/** Глухой взрыв на нокауте, музыка проваливается. */
export function ko(m, t) {
  m.tone(t, {
    f0: 90,
    f1: 28,
    dur: 1.6,
    level: 1,
    glide: 0.9,
    verb: 0.35,
  });
  m.tone(t, { f0: 180, f1: 50, dur: 0.5, level: 0.45, glide: 0.2 });
  m.hiss(t, {
    type: 'lowpass',
    f0: 1600,
    f1: 90,
    dur: 1,
    level: 0.75,
    verb: 0.4,
  });
  m.hiss(t, { type: 'highpass', f0: 2500, dur: 0.03, level: 0.4 });
  m.duck(0.08, t, 0.9, 1.6);
}

/** Гонг раунда. */
export function gong(m, t, level = 1) {
  [
    [1, 0.3, 2.4],
    [1.48, 0.14, 1.9],
    [2.09, 0.11, 1.5],
    [2.56, 0.08, 1.2],
    [3.91, 0.04, 0.8],
  ].forEach(([ratio, gain, dur]) => {
    const f = 98 * ratio;
    m.tone(t, {
      f0: f * 1.02,
      f1: f,
      glide: 0.2,
      dur,
      level: gain * level,
      attack: 0.008,
      verb: 0.45,
    });
  });
  m.hiss(t, {
    f0: 1500,
    f1: 500,
    q: 0.6,
    dur: 0.25,
    level: 0.22 * level,
    verb: 0.4,
  });
}

export function timeUp(m, t) {
  [0, 0.16].forEach((dt) => {
    m.tone(t + dt, {
      f0: 330,
      dur: 0.13,
      level: 0.3,
      type: 'square',
      lowpass: 1500,
    });
  });
}

export function lowTime(m, t) {
  m.tone(t, { f0: 880, f1: 860, dur: 0.11, level: 0.16, verb: 0.2 });
  m.tone(t, { f0: 70, f1: 45, dur: 0.2, level: 0.45 });
}

/** Вторая фаза босса: низкий рёв и подъём. */
export function phase2(m, t) {
  [55, 58.3, 82.4].forEach((f) => {
    m.tone(t, {
      f0: f,
      f1: f * 1.5,
      dur: 1.6,
      level: 0.2,
      type: 'sawtooth',
      attack: 0.5,
      lowpass: 900,
      verb: 0.4,
    });
  });
  m.hiss(t, {
    f0: 200,
    f1: 3200,
    q: 1.4,
    dur: 1.4,
    level: 0.3,
    attack: 1.2,
    verb: 0.4,
  });
  m.duck(0.2, t, 1.2, 1);
}

/** Спецприёмы по видам из контракта. */
export const specials = {
  projectile(m, t, pitch) {
    [0, 0.07, 0.14].forEach((dt, i) => {
      const f = (520 + i * 90) * pitch;
      m.tone(t + dt, { f0: f, f1: f * 2.2, dur: 0.12, level: 0.22 });
      m.hiss(t + dt, { f0: 3000 * pitch, q: 3, dur: 0.09, level: 0.22 });
    });
  },
  dash(m, t, pitch) {
    m.hiss(t, {
      f0: 500 * pitch,
      f1: 3600,
      q: 1.6,
      dur: 0.35,
      level: 0.55,
      attack: 0.2,
    });
    // пена: россыпь мелких пузырей
    for (let i = 0; i < 12; i += 1) {
      const f = (900 + ((i * 373) % 1100)) * pitch;
      m.tone(t + i * 0.022, { f0: f, f1: f * 1.6, dur: 0.035, level: 0.07 });
    }
  },
  burst(m, t, pitch) {
    m.tone(t, { f0: 200 * pitch, f1: 45, dur: 0.6, level: 0.75, verb: 0.3 });
    m.hiss(t, {
      f0: 800 * pitch,
      f1: 5200,
      q: 0.8,
      dur: 0.45,
      level: 0.4,
      verb: 0.4,
    });
    [1, 1.5, 2].forEach((r) => {
      m.tone(t, {
        f0: 440 * pitch * r,
        dur: 0.8,
        level: 0.07,
        verb: 0.6,
      });
    });
  },
  strike(m, t, pitch) {
    m.tone(t, { f0: 2400 * pitch, f1: 160, dur: 0.45, level: 0.2 });
    m.hiss(t, {
      f0: 3000,
      f1: 300,
      q: 1.5,
      dur: 0.45,
      level: 0.35,
      attack: 0.3,
    });
    m.tone(t + 0.42, { f0: 120, f1: 34, dur: 0.55, level: 0.85, verb: 0.3 });
    m.hiss(t + 0.42, { type: 'lowpass', f0: 1400, dur: 0.35, level: 0.5 });
  },
  trap(m, t, pitch) {
    // треск корней
    for (let i = 0; i < 7; i += 1) {
      m.hiss(t + i * 0.045, {
        f0: (600 + ((i * 431) % 900)) * pitch,
        q: 6,
        dur: 0.04,
        level: 0.6,
      });
    }
    m.tone(t, {
      f0: 60 * pitch,
      f1: 90,
      dur: 0.45,
      level: 0.45,
      attack: 0.15,
    });
  },
  pull(m, t, pitch) {
    m.tone(t, {
      f0: 110 * pitch,
      f1: 660 * pitch,
      dur: 0.4,
      level: 0.22,
      type: 'sawtooth',
      attack: 0.3,
      lowpass: 2000,
    });
    m.hiss(t, {
      f0: 2600,
      f1: 500,
      q: 2,
      dur: 0.4,
      level: 0.3,
      attack: 0.32,
    });
  },
  wave(m, t, pitch) {
    m.hiss(t, {
      type: 'lowpass',
      f0: 300,
      f1: 2400 * pitch,
      dur: 0.7,
      level: 0.45,
      attack: 0.25,
      verb: 0.3,
    });
    [2093, 2637, 3136, 3951].forEach((f, i) => {
      m.tone(t + 0.08 + i * 0.07, {
        f0: f * pitch,
        dur: 0.35,
        level: 0.06,
        verb: 0.6,
      });
    });
  },
  saw(m, t, pitch) {
    // диск туда и обратно: две волны визга
    [0, 0.34].forEach((dt, i) => {
      m.tone(t + dt, {
        f0: (i ? 620 : 380) * pitch,
        f1: (i ? 380 : 620) * pitch,
        dur: 0.32,
        level: 0.14,
        type: 'sawtooth',
        attack: 0.08,
        lowpass: 2600,
      });
      m.hiss(t + dt, { f0: 4500, q: 5, dur: 0.3, level: 0.18, attack: 0.1 });
    });
  },
};

export function special(m, t, kind, pitch = 1) {
  (specials[kind] || specials.burst)(m, t, pitch);
  m.duck(0.5, t, 0.2, 0.6);
}

export function projectileEnd(m, t) {
  m.hiss(t, { f0: 1800, f1: 600, q: 1.5, dur: 0.09, level: 0.6 });
}

export function win(m, t) {
  [220, 277.18, 329.63, 440, 554.37].forEach((f, i) => {
    m.tone(t + i * 0.11, {
      f0: f,
      dur: 1.6 - i * 0.12,
      level: 0.14,
      type: 'triangle',
      attack: 0.01,
      verb: 0.5,
    });
  });
  gong(m, t + 0.55, 0.6);
}

export function lose(m, t) {
  [220, 207.65, 174.61, 146.83].forEach((f, i) => {
    m.tone(t + i * 0.26, {
      f0: f,
      f1: f * 0.97,
      dur: i === 3 ? 1.6 : 0.5,
      level: 0.17,
      type: 'sawtooth',
      attack: 0.02,
      lowpass: 900,
      verb: 0.45,
    });
  });
  m.tone(t + 0.78, { f0: 55, f1: 36, dur: 1.4, level: 0.5 });
}

/** Отсчёт 3-2-1 после паузы. */
export function countdown(m, t, n) {
  m.tone(t, { f0: n === 1 ? 660 : 440, dur: 0.14, level: 0.22 });
}

export function ui(m, t, name = 'tap') {
  if (name === 'confirm') {
    m.tone(t, { f0: 110, f1: 55, dur: 0.25, level: 0.5 });
    m.tone(t, { f0: 660, dur: 0.25, level: 0.1, verb: 0.4 });
  } else if (name === 'select') {
    m.tone(t, { f0: 330, f1: 300, dur: 0.09, level: 0.18 });
    m.hiss(t, { f0: 2400, q: 2, dur: 0.035, level: 0.18 });
  } else m.hiss(t, { f0: 1500, q: 1.5, dur: 0.03, level: 0.2 });
}
