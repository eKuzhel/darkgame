/**
 * Знаки бойцов: линейный рисунок в поле 64×64, цвет берётся из currentColor.
 * Нужны там, где нет 3D: карта турнира, рейтинг, полоски здоровья.
 */
const round = (value) => Math.round(value * 100) / 100;

const polar = (radius, degrees, cx = 32, cy = 32) => {
  const angle = ((degrees - 90) * Math.PI) / 180;

  return `${round(cx + radius * Math.cos(angle))} ${round(cy + radius * Math.sin(angle))}`;
};

const path = (d) => `<path d="${d}"/>`;
const circle = (cx, cy, r, extra = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" ${extra}/>`;
const FILL = 'fill="currentColor" stroke="none"';

const steps = (count, fn) =>
  Array.from({ length: count }, (_, index) => fn((360 / count) * index, index)).join('');

// звезда с тонкими вогнутыми лучами
const star = (outer, inner, points, turn = 0, cx = 32, cy = 32) =>
  `${steps(
    points,
    (angle, index) =>
      `${index ? 'L' : 'M'}${polar(outer, angle + turn, cx, cy)}L${polar(
        inner,
        angle + turn + 180 / points,
        cx,
        cy,
      )}`,
  )}Z`;

const EMBLEMS = {
  'grape-core':
    path('M32 5v10M32 9c5-5 12-5 16-2-3 5-10 7-16 2Z') +
    [
      [20, 22],
      [32, 22],
      [44, 22],
      [26, 32.5],
      [38, 32.5],
      [32, 43],
    ]
      .map(([x, y]) => circle(x, y, 6))
      .join('') +
    path('M32 49v4') +
    path('M32 53l3 3-3 4-3-4Z'),

  'darkgame-cola':
    path('M27 6h10v5h-1v9c0 5 7 7 7 14v20c0 3-2 5-5 5H26c-3 0-5-2-5-5V34c0-7 7-9 7-14v-9h-1Z') +
    path('M28 11h8M21 38c6-4 13 4 22 0') +
    circle(29, 50, 2.4) +
    circle(36, 46, 1.6, FILL) +
    circle(35, 54, 1.4, FILL) +
    path('M9 14l6 6M55 14l-6 6M7 50l7-4M57 50l-7-4'),

  supernova:
    path(star(28, 5, 4)) +
    path(star(15, 5, 4, 45)) +
    circle(32, 32, 3, FILL) +
    circle(32, 32, 21, 'stroke-dasharray="3 5"'),

  'falling-star':
    path(star(15, 5.5, 5, 28, 22, 42)) +
    path('M33 30L56 7M37 37l16-13M26 26l13-16') +
    path('M44 40l8-5'),

  needls:
    steps(9, (angle, index) => {
      const turn = -60 + index * 15;
      const length = [30, 26, 40, 32, 48, 32, 40, 26, 30][index];

      return path(
        `M${polar(length, turn, 32, 56)}L${polar(9, turn - 7, 32, 56)}L${polar(9, turn + 7, 32, 56)}Z`,
      );
    }) + path('M22 58h20'),

  'wild-forest':
    path('M32 60V30M32 46L18 34V20M32 40l15-10V15M18 28l-8-7M47 24l8-8M32 30l-6-10V6M32 30l7-12') +
    path('M32 60l-9-3M32 60l9-3') +
    circle(18, 16, 2, FILL) +
    circle(39, 13, 2, FILL) +
    circle(47, 10, 2, FILL),

  'yagoda-malina':
    path('M32 58C20 54 12 42 14 30c1-6 7-9 18-9s17 3 18 9c2 12-6 24-18 28Z') +
    path('M32 21c-3-7-10-9-15-8 1 6 7 9 15 8Zm0 0c3-7 10-9 15-8-1 6-7 9-15 8Zm0-1V7') +
    [
      [24, 31],
      [32, 31],
      [40, 31],
      [28, 39],
      [36, 39],
      [32, 47],
    ]
      .map(([x, y]) => circle(x, y, 2.6))
      .join(''),

  'ice-granny':
    path(
      'M32 18c-4-4-20-5-21 13-1 14 9 27 15 27 3 0 4-1 6-1s3 1 6 1c6 0 16-13 15-27-1-18-17-17-21-13Z',
    ) +
    path('M32 18c0-6 2-10 7-13') +
    steps(6, (angle) =>
      path(
        `M32 37L${polar(12, angle, 32, 37)}M${polar(7, angle, 32, 37)}L${polar(11, angle + 24, 32, 37)}M${polar(7, angle, 32, 37)}L${polar(11, angle - 24, 32, 37)}`,
      ),
    ),

  'bloody-orange':
    path(
      `${steps(16, (angle, index) => `${index ? 'L' : 'M'}${polar(28, angle)}L${polar(22.5, angle + 4)}`)}Z`,
    ) +
    circle(32, 32, 18) +
    steps(8, (angle) =>
      path(`M${polar(4, angle + 22.5)}L${polar(15, angle + 8)}L${polar(15, angle + 37)}Z`),
    ),

  lemonblast:
    path('M12 44c-4-10 2-24 14-28 7-2 11 1 15-1l6-3-2 7c-1 4 2 8 0 15-4 12-18 18-28 14l-7 3Z') +
    path('M22 38c0-7 4-12 10-14') +
    path('M52 26h8M50 36l7 4M42 46l4 8M30 51v8M36 9V3'),

  'cherry-rocks':
    circle(20, 44, 9) +
    circle(45, 41, 9) +
    path('M20 35C22 22 30 12 42 7M45 32c-1-10-2-18-3-25 6-1 11 1 14 5-5 3-10 1-14-5') +
    [
      [20, 44],
      [45, 41],
    ]
      .map(([x, y]) =>
        steps(8, (angle) =>
          path(
            `M${polar(9, angle - 12, x, y)}L${polar(14.5, angle, x, y)}L${polar(9, angle + 12, x, y)}`,
          ),
        ),
      )
      .join(''),

  'mango-lassi':
    path(
      'M32 32c2-3 7-1 7 3 0 6-7 9-13 6-8-4-8-16 0-21 10-6 24 0 26 13 2 12-8 23-21 23C16 56 7 44 9 30',
    ) +
    path('M9 30C11 17 21 8 34 8') +
    path('M40 9c4-5 10-6 15-3-2 6-9 8-15 3Z') +
    circle(32, 34, 1.6, FILL),

  superpupernova: [
    circle(32, 32, 11),
    '<ellipse cx="32" cy="32" rx="29" ry="8" transform="rotate(-24 32 32)"/>',
    '<ellipse cx="32" cy="32" rx="22" ry="5" transform="rotate(-24 32 32)" stroke-dasharray="4 4"/>',
    path('M32 3v12M32 49v12M12 8l8 9M52 56l-8-9'),
    circle(32, 32, 4, FILL),
  ].join(''),
};

export default EMBLEMS;
