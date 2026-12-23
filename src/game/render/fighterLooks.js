/**
 * Внешность бойцов: цвета, оружие, ткань, палитра эффектов.
 *
 * suit / armor / trim / glow — цвета запасной модели; core и body — цвета искр и спецприёма
 * (сердцевина и тело); juice — капли при попадании по бойцу.
 * cloth — полотна запасной модели:
 *   bone, at — точка крепления в метрах от кости (в осях модели в позе T),
 *   w × h — размер, cols × rows — сетка, back — насколько ткань откинута назад.
 *
 * Для модели из файла нужны только необязательные поля:
 *   clips — чьи движения брать, если не свои по style: { clips: 'mid' }. Удары сядут по events.json
 *     этого же стиля, правила боя не меняются;
 *   hue — цвет, по которому ищем похожих соперников, если это не accent;
 *   hold — доворот оружия в кисти по действиям, радианы: { win: { R: -0.5 } }. Плюс наклоняет остриё
 *     от своего лица вперёд по бою, минус назад;
 *   thigh — порог жёсткости вершин бедра для footing.js: у юбки из лепестков 0.95;
 *   lid — потолок для ткани упавшего, метры: выше него полы плаща ложатся (uLid в materials.js);
 *   trail — свои цвета следа оружия: [тело, сердцевина];
 *   tails — ткань из кода: [{ anchor: 'cloth_scarf', h: 0.8, w: 0.13, color: '#D9702A' }].
 *     anchor — пустышка из GLB, h — длина, w — ширина; ещё можно back, wind, taper, cols, rows.
 *     Хвосты уже в самой модели, на костях, — поля нет, и код ничего не добавит.
 */
const band = (bone, at, w, h, color, extra = {}) => ({
  bone,
  at,
  w,
  h,
  cols: 3,
  rows: 9,
  color,
  back: 0.5,
  taper: 0.55,
  ...extra,
});
const sash = (color, x = 0.12, h = 0.62) =>
  band('Hips', [x, 0.06, -0.12], 0.11, h, color, { back: 0.25 });
const cape = (color, h = 0.95, w = 0.44) =>
  band('Spine2', [0, 0.12, -0.13], w, h, color, { cols: 6, rows: 10, taper: 1.35, back: 0.2 });
const scarf = (color, h = 0.8, x = 0.03) =>
  band('Neck', [x, 0, -0.08], 0.13, h, color, { back: 1.2, wind: 1.7 });

export const LOOKS = {
  'grape-core': {
    style: 'heavy',
    grip: 'one',
    weapon: 'flail',
    hold: { win: { R: -0.35 } },
    build: 1.2,
    scale: 1.07,
    accent: '#7B3FE4',
    suit: '#2B1657',
    armor: '#7B3FE4',
    trim: '#C9B2FF',
    glow: '#A87BFF',
    core: '#E9DCFF',
    juice: '#8B45FF',
    decor: 'grape',
    cloth: [sash('#5A2BC0', 0.14, 0.7), sash('#3E1C8C', -0.12, 0.56)],
  },
  'darkgame-cola': {
    style: 'fast',
    grip: 'dual',
    weapon: 'blades',
    build: 0.92,
    scale: 1,
    accent: '#C8641E',
    suit: '#3A1508',
    armor: '#C8641E',
    trim: '#FFD9A8',
    glow: '#FFA24D',
    core: '#FFF1DC',
    juice: '#B4541A',
    decor: 'cola',
    cloth: [scarf('#D9702A', 0.85), scarf('#8E3D10', 0.7, -0.05)],
  },
  supernova: {
    style: 'mid',
    grip: 'one',
    weapon: 'saber',
    build: 1,
    scale: 1.02,
    accent: '#5CD6FF',
    suit: '#0D3354',
    armor: '#3FB4E6',
    trim: '#E6FAFF',
    glow: '#8AE6FF',
    core: '#F2FDFF',
    juice: '#6FDCFF',
    decor: 'nova',
    cloth: [cape('#1C6C99', 0.9, 0.36)],
  },
  'falling-star': {
    style: 'fast',
    // Копью тесно в боксёрских клипах: модель сделана под удары с оружием
    clips: 'mid',
    grip: 'pole',
    weapon: 'spear',
    build: 0.94,
    scale: 1.02,
    accent: '#FFB52E',
    suit: '#4A2608',
    armor: '#FFB52E',
    trim: '#FFF0C9',
    glow: '#FFD36B',
    core: '#FFF6DE',
    juice: '#FFC043',
    decor: 'star',
    cloth: [scarf('#FFB52E', 1.0), sash('#B8720F', 0.1, 0.7)],
  },
  needls: {
    style: 'fast',
    grip: 'dual',
    weapon: 'spikes',
    build: 0.9,
    scale: 0.99,
    accent: '#2FA36B',
    suit: '#0C3323',
    armor: '#2FA36B',
    trim: '#C5F2DA',
    glow: '#63E6A4',
    core: '#E6FFF2',
    juice: '#3BC783',
    decor: 'needle',
    cloth: [sash('#1E7A4E', 0.12, 0.66), sash('#155A39', -0.1, 0.6)],
    // шарф у модели без своих полотен: развевается кодом
    tails: [
      {
        anchor: 'cloth_scarf',
        h: 0.8,
        w: 0.12,
        taper: 0.7,
        color: '#D2F0DD',
        back: 1.2,
        wind: 1.7,
      },
    ],
  },
  'wild-forest': {
    style: 'heavy',
    grip: 'two',
    weapon: 'club',
    hold: { win: { R: -0.8 } },
    build: 1.22,
    scale: 1.08,
    accent: '#8C2F5B',
    accent2: '#5E7A3A',
    suit: '#3B1730',
    armor: '#5E7A3A',
    trim: '#C7D69E',
    glow: '#D95A95',
    core: '#FFE0EE',
    juice: '#B33D75',
    decor: 'forest',
    cloth: [cape('#4B632C', 0.72, 0.5)],
  },
  'yagoda-malina': {
    style: 'mid',
    grip: 'one',
    weapon: 'sabre',
    thigh: 0.95,
    build: 0.96,
    scale: 1.01,
    accent: '#FF2E63',
    suit: '#5A0F28',
    armor: '#FF2E63',
    trim: '#FFD3DE',
    glow: '#FF6E93',
    core: '#FFEDF2',
    juice: '#FF3B6E',
    decor: 'raspberry',
    cloth: [cape('#C81E4C', 0.85, 0.36), sash('#FF2E63', 0.13, 0.6)],
  },
  'ice-granny': {
    style: 'mid',
    grip: 'two',
    weapon: 'staff',
    build: 1,
    scale: 0.98,
    accent: '#9BE36B',
    accent2: '#D9F6FF',
    suit: '#2A5A4A',
    armor: '#9BE36B',
    trim: '#D9F6FF',
    glow: '#D9F6FF',
    core: '#F4FDFF',
    juice: '#B4F08A',
    decor: 'ice',
    cloth: [cape('#A9D8E0', 0.98, 0.42)],
  },
  'bloody-orange': {
    style: 'mid',
    grip: 'dual',
    weapon: 'discs',
    build: 1,
    scale: 1.02,
    accent: '#FF4A1C',
    suit: '#5C1607',
    armor: '#FF4A1C',
    trim: '#FFD2A6',
    glow: '#FF8A4A',
    core: '#FFF0E0',
    juice: '#FF4316',
    decor: 'orange',
    cloth: [scarf('#FF6A2A', 0.8), sash('#B32E0C', 0.12, 0.66)],
  },
  lemonblast: {
    style: 'fast',
    grip: 'fist',
    weapon: 'knuckles',
    build: 1.02,
    scale: 1,
    accent: '#FFE81A',
    suit: '#4F4707',
    armor: '#FFE81A',
    trim: '#FFFBD1',
    glow: '#FFF36B',
    core: '#FFFEEA',
    juice: '#FFEE3D',
    decor: 'lemon',
    cloth: [scarf('#FFE81A', 0.75), scarf('#B5A40C', 0.62, -0.05)],
  },
  'cherry-rocks': {
    style: 'heavy',
    grip: 'dual',
    weapon: 'maces',
    hold: { win: { R: -0.8, L: 0.9 } },
    build: 1.2,
    scale: 1.07,
    accent: '#E0102F',
    suit: '#4A0612',
    armor: '#E0102F',
    trim: '#FFC2CB',
    glow: '#FF4C66',
    core: '#FFE9EC',
    juice: '#E8183A',
    decor: 'cherry',
    cloth: [sash('#A00B22', 0.14, 0.62), sash('#2F7A3C', -0.13, 0.56)],
  },
  'mango-lassi': {
    style: 'mid',
    grip: 'one',
    weapon: 'whip',
    build: 0.98,
    scale: 1.01,
    accent: '#FF9A2B',
    accent2: '#FFF1D6',
    suit: '#6B3508',
    armor: '#FF9A2B',
    trim: '#FFF1D6',
    glow: '#FFC27A',
    core: '#FFF8EC',
    juice: '#FFB357',
    decor: 'mango',
    cloth: [sash('#FFF1D6', 0.13, 0.78), sash('#FF9A2B', -0.1, 0.7), scarf('#FFF1D6', 0.6)],
  },
  superpupernova: {
    style: 'heavy',
    grip: 'two',
    weapon: 'greatsword',
    hold: { win: { R: -0.35 } },
    lid: 0.74,
    build: 1.24,
    scale: 1.2,
    accent: '#F2F6FF',
    accent2: '#8A5BFF',
    hue: '#8A5BFF',
    // Белый акцент дал бы сплошной белый клин на полэкрана
    trail: ['#7A48F0', '#9D8BFF'],
    suit: '#2B1D58',
    armor: '#CDD6EE',
    trim: '#8A5BFF',
    glow: '#A98BFF',
    core: '#FFFFFF',
    juice: '#B79BFF',
    decor: 'galaxy',
    cloth: [cape('#4C31A8', 1.12, 0.56)],
  },
};

export const lookOf = (slug) => LOOKS[slug] || LOOKS.supernova;

/** Чьи клипы проигрывает боец. */
export const clipsOf = (look) => look.clips || look.style;

/** Полотна для модели из файла. */
export const tailsOf = (look) =>
  (look.tails || []).map((t) => ({ ...band(null, [0, 0, 0], t.w, t.h, t.color), ...t }));

/** Тон цвета 0..360 или null, если цвет почти серый. */
function hue(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d < max * 0.25) return null;
  const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return (h * 60 + 360) % 360;
}

/** Ближе этого тона сливаются, градусы. */
const NEAR_HUE = 12;

/** Похожи ли бойцы цветом настолько, что в свалке сольются. */
export function sameHue(a, b) {
  const [x, y] = [a, b].map((slug) => hue(lookOf(slug).hue || lookOf(slug).accent));
  if (x === null || y === null) return false;
  const d = Math.abs(x - y);
  return Math.min(d, 360 - d) < NEAR_HUE;
}
