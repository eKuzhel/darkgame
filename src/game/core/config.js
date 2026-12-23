/**
 * Все числа боя. Время в тиках (60 в секунду), расстояния в логических единицах,
 * скорости и ускорения в 1/256 единицы за тик, проценты целые.
 */
export const RULES = {
  baseHp: 1000,
  roundTicks: 3600,
  lowTimeTicks: 600,
  introTicks: 110,
  nextIntroTicks: 70,
  roundEndTicks: 120,
  finalEndTicks: 60, // нокаут доигрывает сессия, результат уже известен
  winPoseDelay: 20,

  bufferTicks: 8,
  holdForHeavy: 12,

  parryWindow: 10,
  parryWindowMash: 4,
  parryRepress: 30,
  parryTicks: 12,
  parryStagger: 34,
  parryEnergy: 15,
  blockMinTicks: 10, // короткий тап — тоже полноценная стойка

  guardMax: 100,
  guardBreakTicks: 40,
  guardAfterBreak: 60,
  guardRegenDelay: 40,
  guardRegenEvery: 3,

  energyMax: 100,
  energyOnHurt: 5,
  energyOnBlock: 3,
  specialCooldown: 60,

  comboScale: [100, 80, 60, 40],
  comboMax: 5,

  landTicks: 4,
  downTicks: 26,
  getupTicks: 20,

  phase2Percent: 40,
  phase2Speed: 108,
  phase2EnergyEvery: 18, // во второй фазе энергия копится сама
  phase2FarGap: 130, // дальше этого — звездопад, ближе — взрыв
  slowPercent: 60,
};

export const PHYSICS = {
  startGap: 230,
  minDist: 62,
  walkF: 820,
  walkB: 640,
  jumpV: 3840,
  gravity: 192,
  jumpVx: 900,
  friction: 90,
  bodyHeight: 180,
  bodyHalf: 30,
  stepEvery: 20,
};

/**
 * range — расстояние между центрами бойцов, reachY — до какой высоты достаёт удар,
 * lunge — подшаг вперёд за тик замаха, push — начальная скорость отброса.
 */
export const MOVES = {
  light1: {
    kind: 'light',
    startup: 5,
    active: 3,
    recovery: 9,
    damage: 45,
    hitstun: 14,
    blockstun: 10,
    stop: 5,
    range: 100,
    reachY: 80,
    lunge: 500,
    push: 700,
    guard: 4,
    energy: 6,
    next: 'light2',
  },
  light2: {
    kind: 'light',
    startup: 6,
    active: 3,
    recovery: 10,
    damage: 45,
    hitstun: 14,
    blockstun: 10,
    stop: 5,
    range: 100,
    reachY: 80,
    lunge: 600,
    push: 700,
    guard: 4,
    energy: 6,
    next: 'light3',
  },
  light3: {
    kind: 'light',
    startup: 8,
    active: 3,
    recovery: 14,
    damage: 60,
    hitstun: 14,
    blockstun: 10,
    stop: 5,
    range: 100,
    reachY: 100,
    lunge: 700,
    push: 1300,
    guard: 6,
    energy: 6,
    next: null,
  },
  heavy: {
    kind: 'heavy',
    startup: 14,
    flowTick: 4, // из лёгкого перетекает уже с этого тика: замах короче, получается комбо
    active: 4,
    recovery: 22,
    damage: 110,
    hitstun: 24,
    blockstun: 15,
    stop: 9,
    range: 125,
    reachY: 120,
    lunge: 640,
    push: 1500,
    guard: 22,
    energy: 12,
    next: null,
  },
  air: {
    kind: 'air',
    startup: 6,
    active: 0, // до касания земли
    recovery: 4,
    damage: 70,
    hitstun: 18,
    blockstun: 12,
    stop: 6,
    range: 95,
    reachY: 150,
    lunge: 0,
    push: 800,
    guard: 16,
    energy: 8,
    next: null,
  },
};

export const SPECIAL = {
  cost: 100,
  startup: 16,
  recovery: 22,
  hitstun: 26, // для промежуточных попаданий многоударных приёмов
  blockstun: 20,
  stop: 12,
  stopMulti: 5,
  push: 700,
  guard: 40,
  launchVx: 1100,
  launchVy: 1900,
  chase: 700, // подшаг между ударами двойного рывка
};

/** Падение после пятого попадания подряд и сбивание в воздухе. */
export const KNOCKDOWN = { vx: 900, vy: 1500 };
export const KO_LAUNCH = { vx: 1200, vy: 2000 };

/**
 * Сложность по уровням 1–12, последний столбец — босс. Проценты и тики.
 * reaction — задержка зрения, read — замечает ли, что соперник долбит одну кнопку,
 * rhythm — ловит ли серии, которые идут через равные промежутки,
 * patience — пережидает ли чужую атаку вместо того, чтобы лезть под неё с медленным замахом,
 * punish — наказывает ли промах и пробитую серию, hesitate — как часто теряется,
 * pause — передышка между действиями от и до, telegraph — заминка перед тяжёлым ударом
 * и спецприёмом, по которой его можно прочитать, windup — на сколько тиков замах бота
 * длиннее табличного: человек видит удар через 11–18 тиков и ещё 2–3 тратит на касание.
 */
export const AI_LEVELS = {
  hp: [106, 107, 108, 109, 110, 111, 113, 115, 117, 119, 121, 134],
  damage: [80, 88, 95, 97, 98, 100, 102, 102, 103, 104, 105, 109],
  reaction: [34, 32, 30, 28, 27, 26, 24, 22, 20, 18, 16, 13],
  block: [12, 18, 24, 30, 33, 36, 40, 45, 50, 55, 60, 68],
  parry: [0, 0, 0, 0, 6, 11, 18, 22, 26, 30, 35, 40], // отбивает с 5-го уровня
  read: [0, 10, 30, 50, 72, 82, 85, 82, 78, 74, 70, 56],
  punish: [16, 28, 40, 48, 52, 55, 58, 61, 64, 68, 72, 85],
  aggression: [44, 53, 62, 68, 71, 74, 76, 77, 78, 79, 80, 72],
  chain: [1, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
  special: [25, 32, 40, 48, 55, 60, 64, 68, 70, 73, 75, 85],
  adapt: [0, 0, 4, 8, 14, 18, 22, 25, 28, 30, 32, 34], // меняет план после неудач
  hesitate: [45, 36, 28, 22, 18, 16, 15, 14, 13, 13, 12, 14],
  pauseMin: [42, 32, 24, 18, 14, 12, 11, 11, 10, 10, 9, 9],
  pauseMax: [86, 68, 52, 40, 34, 31, 30, 29, 28, 27, 26, 32],
  telegraph: [26, 24, 22, 21, 20, 19, 18, 18, 17, 16, 15, 14],
  rhythm: [0, 10, 25, 45, 60, 70, 78, 84, 88, 92, 96, 100],
  patience: [0, 0, 10, 20, 28, 36, 46, 56, 66, 74, 82, 90],
  windup: [24, 22, 20, 18, 18, 17, 16, 16, 16, 16, 17, 19],
};
/**
 * Чтение ритма: серии считаются одинаковыми, если промежутки между началами разошлись не больше
 * чем на slack тиков и ещё восьмую часть; после need повторов бот ждёт следующую за wait тиков до неё.
 */
export const AI_RHYTHM = {
  slack: 9,
  need: 2,
  max: 4,
  longest: 160,
  wait: 40,
  release: 8,
  hold: 32,
  gap: 170,
};
/**
 * Показной замах: на тике at приём замирает на percent процентов от windup уровня.
 * Продолжение серии короче: его ждут по счёту.
 */
export const AI_WINDUP = {
  light1: { at: 2, percent: 100 },
  light2: { at: 2, percent: 50 },
  light3: { at: 3, percent: 60 },
  heavy: { at: 7, percent: 100 },
  special: { at: 6, percent: 100 },
  special2: { at: 6, percent: 100 },
};
/** Долбёжка: каждый увиденный удар +100, забывается по 3 за тик, порог — AI_MASH_LIMIT. */
export const AI_MASH_DECAY = 3;
export const AI_MASH_LIMIT = 230;

/**
 * Характер по стилю, веса выбора в ближнем бою и привычки.
 * heavy, jump, retreat, guard — веса; range — любимая дистанция; strafe — склонность кружить.
 */
export const AI_STYLES = {
  // налетел, ударил, отскочил
  fast: {
    light: 58,
    heavy: 5,
    jump: 16,
    retreat: 26,
    guard: 8,
    range: 150,
    strafe: 40,
    pause: 80,
    afterRetreat: 55,
  },
  // держит дистанцию и ловит на ошибке
  mid: {
    light: 45,
    heavy: 18,
    jump: 9,
    retreat: 14,
    guard: 18,
    range: 170,
    strafe: 30,
    pause: 100,
    afterRetreat: 20,
  },
  // идёт напролом, бьёт редко и больно
  heavy: {
    light: 28,
    heavy: 42,
    jump: 4,
    retreat: 5,
    guard: 22,
    range: 120,
    strafe: 10,
    pause: 115,
    afterRetreat: 5,
  },
  boss: {
    light: 42,
    heavy: 26,
    jump: 10,
    retreat: 9,
    guard: 14,
    range: 150,
    strafe: 20,
    pause: 100,
    afterRetreat: 15,
  },
};
