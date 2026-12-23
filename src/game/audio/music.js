/**
 * Тёмный минималистичный бит для меню и боя. Шаг — шестнадцатая, планируется вперёд.
 * danger (0..1) добавляет слои и чуть ускоряет темп.
 */
const ROOT = 55; // ля контроктавы
const semi = (n) => ROOT * 2 ** (n / 12);

// ступени баса по шестнадцатым (null — пауза), два такта
// prettier-ignore
const BASS = [
  0, null, null, 0, null, null, 0, null, null, null, 1, null, null, null, null, null,
  0, null, null, 0, null, null, 0, null, -2, null, null, null, 1, null, null, null,
];

export const bpm = (scene, danger) => (scene === 'menu' ? 72 : 92 + Math.round(danger * 16));

export function playStep(mix, t, i, scene, danger) {
  const out = mix.music;
  const s = i % 16;
  const bar = Math.floor(i / 16);
  const note = BASS[i % 32];
  const len = 60 / bpm(scene, danger) / 4;

  // подложка на два такта
  if (i % 32 === 0) {
    [0, 7, scene === 'menu' ? 15 : 13].forEach((n) => {
      mix.tone(t, {
        f0: semi(n + 12),
        dur: len * 32,
        level: 0.09,
        type: 'sawtooth',
        attack: len * 8,
        lowpass: 380 + danger * 500,
        out,
      });
    });
  }

  if (scene === 'menu') {
    if (s === 0 || s === 3) mix.tone(t, { f0: 90, f1: 38, dur: 0.3, level: s ? 0.3 : 0.55, out });
    if (s === 8) mix.hiss(t, { f0: 2200, q: 8, dur: 0.14, level: 0.2, verb: 0.6, out });
    if (bar % 4 === 3 && s === 12)
      mix.tone(t, { f0: semi(36), dur: 1.4, level: 0.08, verb: 0.7, out });
    return;
  }

  if (s === 0 || s === 10 || (danger > 0.55 && s === 6))
    mix.tone(t, { f0: 130, f1: 40, dur: 0.24, level: 0.8, out });
  if (s === 8) mix.hiss(t, { f0: 1500, q: 0.8, dur: 0.14, level: 0.4, verb: 0.35, out });
  if (s % 2 === 0 || danger > 0.4)
    mix.hiss(t, {
      type: 'highpass',
      f0: 7000,
      dur: 0.035,
      level: s % 4 === 2 ? 0.14 : 0.07,
      out,
    });
  if (note !== null)
    mix.tone(t, {
      f0: semi(note),
      dur: len * 2.4,
      level: 0.42,
      type: 'triangle',
      attack: 0.008,
      out,
    });
  if (danger > 0.7 && s % 4 === 0)
    mix.tone(t, {
      f0: semi(s === 12 ? 25 : 24),
      dur: len * 2,
      level: 0.07,
      type: 'square',
      lowpass: 1600,
      verb: 0.4,
      out,
    });
}
