/**
 * Бойцы для экранов: имена, цвета и характеристики из ядра плюс тексты.
 * specialText — что делает спецприём, lore — строка характера.
 */
import { BOSS as CORE_BOSS, PLAYABLE } from '@/game/core/fighters';

export { BOSS_LEVEL, CONFIG_VERSION } from '@/game/core/constants';

export const STYLE_LABELS = { fast: 'Быстрый', mid: 'Универсал', heavy: 'Тяжёлый' };

export const STAT_LABELS = [
  ['power', 'Сила'],
  ['speed', 'Скорость'],
  ['defense', 'Защита'],
  ['special', 'Спецприём'],
];

const TEXTS = {
  'grape-core': {
    specialText: 'Кидает три тяжёлые ягоды подряд. Держи соперника на расстоянии и не подпускай.',
    lore: 'Созревал в темноте и вышел оттуда с кистенем. Говорит редко, бьёт ещё реже, зато хватает.',
  },
  'darkgame-cola': {
    specialText:
      'Пролетает вперёд на струе пены и режет клинками. Лучшее наказание за чужой промах.',
    lore: 'Его слишком долго трясли. Теперь под давлением все остальные.',
  },
  supernova: {
    specialText: 'Взрывается холодным светом и достаёт всех вокруг. Подпусти поближе и жми.',
    lore: 'От её холода темнеет в глазах. Свет клинка летит от звезды, которой уже нет.',
  },
  'falling-star': {
    specialText: 'Роняет метеор туда, где стоит соперник. Расстояние от него не спасает.',
    lore: 'Когда она падает, загадывают желание. Соперник обычно просит, чтобы мимо.',
  },
  needls: {
    specialText: 'Выпускает три иглы веером. Чем ближе соперник, тем больше поймает.',
    lore: 'Вырос там, где деревья стоят плечом к плечу. Подойти можно, отойти целым сложнее.',
  },
  'wild-forest': {
    specialText: 'Поднимает корни прямо под соперником и держит его на месте. Подходи и бей.',
    lore: 'Лес, который однажды встал и пошёл. Дорогу уступают даже те, кто её не видит.',
  },
  'yagoda-malina': {
    specialText: 'Притягивает соперника и встречает саблей. Создана против любителей бегать.',
    lore: 'Обещала, что будет сладко. Про саблю предупредить забыла.',
  },
  'ice-granny': {
    specialText: 'Пускает по земле ледяную волну. Кого задела, тот какое-то время еле ходит.',
    lore: 'Бабушка в курсе, что ты без шапки. Кислые яблоки на морозе только злее.',
  },
  'bloody-orange': {
    specialText: 'Метает диск, который возвращается. Увернулся в первый раз, жди второй в спину.',
    lore: 'Сам режет себя на дольки и раздаёт бесплатно. Добавки никто не просит.',
  },
  lemonblast: {
    specialText: 'Бьёт ударной волной и отбрасывает далеко назад. Выручает, когда зажали.',
    lore: 'Одно его появление сводит скулы. Второе обычно решает бой.',
  },
  'cherry-rocks': {
    specialText: 'Разбегается и бьёт двумя булавами по очереди. Второй удар сильнее первого.',
    lore: 'Косточки внутри не для красоты. Шипы снаружи тоже.',
  },
  'mango-lassi': {
    specialText: 'Закручивает вихрь и подбрасывает соперника вверх. Работает вплотную.',
    lore: 'Первая версия была мягче. Во второй исправили всё, на что жаловались соперники.',
  },
  superpupernova: {
    specialText: 'Взрыв вокруг себя. Когда здоровья мало, начинает ронять звёзды с неба.',
    lore: 'Когда гаснет последняя звезда, остаётся она.',
  },
};

const withTexts = (fighter) => ({
  slug: fighter.slug,
  name: fighter.name,
  style: fighter.style,
  accent: fighter.accent,
  accentAlt: fighter.accent2 || fighter.accent,
  weapon: fighter.weapon,
  stats: fighter.stats,
  specialName: fighter.special.name,
  ...TEXTS[fighter.slug],
});

export const FIGHTERS = PLAYABLE.map(withTexts);
export const BOSS = withTexts(CORE_BOSS);

const BY_SLUG = Object.fromEntries([...FIGHTERS, BOSS].map((item) => [item.slug, item]));

export const getFighter = (slug) => BY_SLUG[slug] || BOSS;
