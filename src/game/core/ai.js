/* eslint-disable no-param-reassign, no-bitwise */
/**
 * ИИ нажимает те же кнопки, что и игрок. Соперника он видит только через журнал наблюдений
 * с задержкой reaction и никогда не читает текущий ввод. Случайность — только из ГСЧ боя.
 *
 * Мозг: очередь шагов [маска, тики] плюс передышка wait. Новое решение принимается,
 * когда очередь пуста; увиденная атака может перебить очередь блоком.
 */
import { UNIT, INPUT } from './constants.js';
import {
  AI_LEVELS,
  AI_MASH_DECAY,
  AI_MASH_LIMIT,
  AI_RHYTHM,
  AI_STYLES,
  AI_WINDUP,
  MOVES,
  SPECIAL,
} from './config.js';
import { chance, randInt } from './rng.js';

const MEMORY = 40; // больше самой долгой реакции
const FREE = { idle: 1, walkF: 1, walkB: 1, block: 1 };
const HURT = { hit: 1, hitHeavy: 1, stagger: 1, launch: 1, down: 1, getup: 1 };
const GUARD_LOOKS = { block: 1, blockHit: 1 };
const WAKE_EARLY = 3;
const TAP = 3;
const LATE_STRINGS = 35;
/** Меньше этого в шкале блока — бот бережёт её и отходит. */
const GUARD_LOW = 34;
/** Сколько держать блок в ответ на увиденное, остальное — 20. */
const HOLD = { heavy: 24, jump: 28 };
/** После этих ударов соперник не успевает продолжить: можно отвечать. */
const SAFE_AFTER = { light3: 1, heavy: 1, air: 1, special: 1, special2: 1 };

export function aiParams(level) {
  const res = {};
  Object.keys(AI_LEVELS).forEach((key) => {
    res[key] = AI_LEVELS[key][level - 1];
  });
  return res;
}

export function createBrain(level, def) {
  return {
    level,
    style: def.boss ? 'boss' : def.style,
    params: aiParams(level),
    memory: [],
    clock: 0,
    seen: 0, // последняя атака соперника, на которую уже есть ответ
    queue: [],
    wait: 0,
    guarded: 0, // передышка за блоком
    waited: 0, // уже пережидал долбёжку, теперь надо действовать
    wary: 0, // знает, что из третьего удара перетекает тяжёлый
    phase2: 0,
    hurt: 0, // был ли под ударом на прошлом тике
    blocked: 0, // принято в блок: 1 — удар из серии, 2 — её последний удар
    commit: 0, // уже решился бить, на новые удары не отвлекается
    lights: 0, // недавние удары соперника, со временем забываются
    counted: 0, // последнее действие, учтённое в lights
    guardRoll: 0, // выпал ли отбив для текущего нажатия блока
    lastMask: 0,
    punished: 0, // последний наказанный промах
    tried: 0, // ответный удар в пути, итог ещё не известен
    burned: 0, // сколько ответов подряд провалилось
    answer: 0, // решил ответить: 1 — после блока, 2 — после отбива
    swing: 0, // последний свой удар, для которого уже выбрана длина замаха
    windup: 0, // сколько ещё тиков стоять в замахе
    beatAt: 0, // когда увидел последнее начало серии соперника
    beat: 0, // сколько прошло между двумя последними
    steady: 0, // сколько раз подряд промежуток повторился
    broken: 0, // между сериями он попал под удар
    known: 0, // начало серии, на которое уже решил, ловить ли следующее
    trap: 0, // тик, на котором встречает следующую серию блоком
    sure: 0, // этот блок — отбив без броска: рисунок соперника разгадан
    quick: 0, // ответный удар бьёт без лишнего замаха: соперник сам раскрылся
    fwd: 0,
    back: 0,
  };
}

/** Запоминает, как соперник выглядит сейчас. Прочитано это будет через reaction тиков. */
export function observe(brain, state, me) {
  const f = state.fighters[1 - me];
  brain.memory[brain.clock % MEMORY] = [f.serial, f.action, f.actionTick, f.x, f.y, f.connected];
  brain.clock += 1;
}

function recall(brain) {
  const at = brain.clock - 1 - brain.params.reaction;
  const [serial, action, tick, x, y, connected] = brain.memory[Math.max(0, at) % MEMORY];
  return { serial, action, tick, x, y, connected };
}

const readsMash = (brain) => brain.params.read > 0 && brain.lights >= AI_MASH_LIMIT;

const isAttack = (action) =>
  MOVES[action] !== undefined || action === 'special' || action === 'special2';

const pause = (brain, rng, scale = 100) => {
  const { pauseMin, pauseMax, hesitate } = brain.params;
  let n = randInt(rng, pauseMin, pauseMax);
  // иногда теряется, как живой игрок
  if (chance(rng, hesitate)) n += randInt(rng, 15, 45);
  // отдыхает либо раскрытым, либо за блоком
  brain.guarded = chance(rng, brain.params.block) ? 1 : 0;
  brain.wait = Math.trunc((n * scale * AI_STYLES[brain.style].pause) / 10000);
};

const say = (brain, ...steps) => {
  brain.queue = steps;
};

/** Серия лёгких, heavyEnd — последнее нажатие удержать до тяжёлого. */
function chain(rng, hits, heavyEnd) {
  const steps = [];
  // рваный ритм: иначе серию отбивают по счёту, не глядя
  const late = hits > 1 && chance(rng, LATE_STRINGS) ? randInt(rng, 0, hits - 2) : -1;
  for (let i = 0; i < hits; i += 1) {
    if (i === hits - 1 && heavyEnd) steps.push([INPUT.ATTACK, 30]);
    else steps.push([INPUT.ATTACK, TAP], [0, i === late ? randInt(rng, 9, 17) : 6]);
  }
  return steps;
}

const specialReady = (me) => me.energy >= SPECIAL.cost && me.cooldown === 0;

/**
 * Показной замах. Удар за 5–8 тиков человек увидеть не успевает, поэтому бот задерживается
 * в замахе: рука уже занесена, и по ней можно закрыться, отбить или ударить первым.
 * Без задержки идут только ответ на раскрытие и продолжение серии, которая уже попала:
 * первое заслужено ошибкой, второе всё равно не заблокировать.
 * true — тик приёма стоит на месте, мозг тоже ждёт.
 */
function holdSwing(brain, state, me) {
  const show = AI_WINDUP[me.action];
  if (!show || state.hitstop > 0) return false;
  if (brain.swing !== me.serial) {
    brain.swing = me.serial;
    brain.windup =
      brain.quick || me.combo > 0 ? 0 : Math.trunc((brain.params.windup * show.percent) / 100);
    brain.quick = 0;
  }
  if (brain.windup === 0 || me.actionTick !== show.at) return false;
  brain.windup -= 1;
  me.actionTick -= 1;
  return true;
}

/**
 * Однообразие наказуемо: если серии соперника начинаются через равные промежутки, бот перестаёт
 * лезть вперёд и встречает следующую отбивом. Живой неровный бой под это почти не попадает.
 */
function hearBeat(brain) {
  const passed = brain.clock - brain.beatAt;
  brain.beatAt = brain.clock;
  if (brain.broken) {
    // промежуток растянуло попадание по нему: о ритме он ничего не говорит
    brain.broken = 0;
    return;
  }
  if (Math.abs(passed - brain.beat) <= AI_RHYTHM.slack + (brain.beat >> 3)) {
    brain.steady = Math.min(AI_RHYTHM.max, brain.steady + 1);
    brain.beat = Math.trunc((brain.beat + passed) / 2);
  } else {
    brain.steady = Math.max(0, brain.steady - 1);
    // один сбой не отменяет уже разгаданного ритма
    if (brain.steady === 0) brain.beat = passed;
  }
}

/** true — ждёт разгаданную серию, ничего другого не делает. */
function catchBeat(brain, rng, gap) {
  const { params } = brain;
  if (brain.known !== brain.beatAt) {
    brain.known = brain.beatAt;
    brain.trap =
      brain.steady >= AI_RHYTHM.need &&
      brain.beat <= AI_RHYTHM.longest &&
      chance(rng, params.rhythm)
        ? brain.beatAt + brain.beat - params.reaction
        : 0;
  }
  if (!brain.trap || gap > AI_RHYTHM.gap) return false;
  const left = brain.trap - brain.clock;
  if (left > AI_RHYTHM.wait) return false;
  if (left > 0) {
    // пока текущая серия не кончилась, ждёт закрытым; отпускает заранее, чтобы нажать в срок
    say(brain, [left > AI_RHYTHM.release ? INPUT.BLOCK : 0, 1]);
    return true;
  }
  brain.trap = 0;
  if (left < 0) return false;
  brain.sure = 1;
  say(brain, [INPUT.BLOCK, AI_RHYTHM.hold]);
  return true;
}

/** Наказание: opened — соперник надолго раскрыт (отбив или пробитый блок). */
function punish(brain, rng, me, gap, opened) {
  const { params } = brain;
  const [spec] = me.specials;
  const ready = specialReady(me) && chance(rng, params.special);
  brain.quick = 1;
  if (opened && ready && gap >= spec.reach[0] - 30 && gap <= spec.reach[1]) {
    say(brain, [INPUT.SPECIAL, TAP]);
    return;
  }
  const hits = Math.max(params.chain - 1, randInt(rng, 1, params.chain));
  const habit = 22 + (AI_STYLES[brain.style].heavy >> 1);
  const heavy = chance(rng, opened || readsMash(brain) ? 80 : habit);
  say(brain, ...chain(rng, hits, heavy));
  if (gap > 106) brain.queue.unshift([brain.fwd, gap > 114 ? 6 : 3]);
  // тяжёлый переходит в спецприём, пока соперник оглушён
  if (heavy && ready && hits > 1) brain.queue.push([INPUT.SPECIAL, TAP]);
  else if (chance(rng, params.block)) brain.queue.push([INPUT.BLOCK, randInt(rng, 14, 30)]);
}

/** Прошлый ответ не прошёл — меняет план, чтобы один и тот же рисунок не работал вечно. */
function changePlan(brain, rng) {
  const roll = randInt(rng, 0, 99);
  if (roll < 40) say(brain, [INPUT.BLOCK, randInt(rng, 16, 44)]);
  else if (roll < 65) say(brain, [brain.back, randInt(rng, 12, 26)], ...chain(rng, 1, true));
  else if (roll < 85) say(brain, [0, randInt(rng, 4, 26)], ...chain(rng, 1, true));
  else say(brain, [INPUT.UP | brain.fwd, 3], [0, 19], [INPUT.ATTACK, TAP]);
}

/** Ответ на увиденную атаку. true — очередь заменена. */
function defend(brain, rng, me, obs, gap) {
  if ((!isAttack(obs.action) && obs.action !== 'jump') || obs.serial <= brain.seen) return false;
  const special = obs.action === 'special' || obs.action === 'special2';
  if (!special && gap > 190) return false;
  brain.seen = obs.serial;
  const style = AI_STYLES[brain.style];
  if (me.guard < GUARD_LOW && chance(rng, brain.params.punish)) {
    // шкала на исходе: ещё пара ударов в блок — и он пробит, лучше уйти
    say(brain, [brain.back, 20]);
    return true;
  }
  // соперник долбит одну кнопку — опытный бот это замечает
  const odds = readsMash(brain)
    ? Math.max(brain.params.block, brain.params.read)
    : brain.params.block;
  if (!chance(rng, odds + (style.guard >> 2))) {
    // не закрылся, но хотя бы не идёт под удары
    if (gap > 100 && brain.queue[0]?.[0] === brain.fwd && chance(rng, brain.params.punish))
      say(brain, [0, 14]);
    return false;
  }
  if (special) {
    // от приёмов по площади можно и отойти
    if (chance(rng, 25)) say(brain, [brain.back, 34]);
    else say(brain, [INPUT.BLOCK, 46]);
  } else say(brain, [INPUT.BLOCK, HOLD[obs.action] || 20]);
  return true;
}

function wantsSpecial(brain, rng, me, gap) {
  if (!specialReady(me)) return false;
  const [spec, second] = me.specials;
  const inReach =
    (gap >= spec.reach[0] && gap <= spec.reach[1]) ||
    (me.phase2 && second && gap >= second.reach[0]);
  return inReach && chance(rng, brain.params.special);
}

function approach(brain, rng, me, gap) {
  const style = AI_STYLES[brain.style];
  if (chance(rng, style.jump) && gap < 240) {
    say(brain, [INPUT.UP | brain.fwd, 3], [0, 17], [INPUT.ATTACK, TAP]);
    pause(brain, rng);
    return;
  }
  const need = Math.max(4, Math.trunc((gap - 85) / 3));
  say(brain, [brain.fwd, Math.min(need, randInt(rng, 14, 34))]);
  brain.wait = chance(rng, brain.params.hesitate) ? randInt(rng, 8, 30) : 0;
}

function fightClose(brain, rng, obs) {
  const style = AI_STYLES[brain.style];
  const { params } = brain;
  if (GUARD_LOOKS[obs.action] === 1 && chance(rng, params.punish)) {
    // соперник сидит в блоке — тяжёлые быстро выедают его шкалу
    say(brain, ...chain(rng, 1, true));
    pause(brain, rng, 60);
    return;
  }
  const total = style.light + style.heavy + style.jump + style.retreat + style.guard;
  let roll = randInt(rng, 0, total - 1);

  roll -= style.light;
  if (roll < 0) {
    const least = Math.max(1, params.chain - 1);
    say(
      brain,
      ...chain(
        rng,
        randInt(rng, least, params.chain),
        chance(rng, Math.trunc((params.punish * style.heavy) / 40)),
      ),
    );
    if (chance(rng, style.afterRetreat)) brain.queue.push([0, 6], [brain.back, 22]);
    else if (chance(rng, params.block)) brain.queue.push([INPUT.BLOCK, randInt(rng, 14, 26)]);
    pause(brain, rng);
    return;
  }
  roll -= style.heavy;
  if (roll < 0) {
    // замирает перед тяжёлым — это и есть подсказка игроку
    say(
      brain,
      [0, params.telegraph],
      ...chain(rng, randInt(rng, 1, Math.max(1, params.chain - 1)), true),
    );
    pause(brain, rng, 120);
    return;
  }
  roll -= style.jump;
  if (roll < 0) {
    say(brain, [INPUT.UP | brain.fwd, 3], [0, 19], [INPUT.ATTACK, TAP]);
    pause(brain, rng);
    return;
  }
  roll -= style.retreat;
  if (roll < 0) {
    say(brain, [brain.back, randInt(rng, 14, 30)]);
    pause(brain, rng, 50);
    return;
  }
  say(brain, [INPUT.BLOCK, randInt(rng, 16, 34)]);
}

function decide(brain, rng, me, obs, gap) {
  const style = AI_STYLES[brain.style];
  const { params } = brain;
  brain.quick = 0; // ответ не состоялся — следующий удар снова с замахом
  if (wantsSpecial(brain, rng, me, gap)) {
    say(brain, [0, params.telegraph], [INPUT.SPECIAL, TAP]);
    pause(brain, rng);
    return;
  }
  if (gap < 150 && !brain.waited && readsMash(brain) && chance(rng, params.read)) {
    // лезть под град ударов незачем: ждёт за блоком конца серии, но только раз
    brain.waited = 1;
    say(brain, [INPUT.BLOCK, randInt(rng, 16, 30)]);
    return;
  }
  brain.waited = 0;
  if (gap < 170 && me.guard >= GUARD_LOW && brain.lights > 0 && chance(rng, params.patience)) {
    // соперник только что бил: медленным замахом его не перебить, ждёт за блоком и отвечает
    say(brain, [INPUT.BLOCK, randInt(rng, 12, 24)]);
    return;
  }
  if (gap > 112) {
    if (chance(rng, params.aggression)) approach(brain, rng, me, gap);
    else if (gap < style.range + 40 && chance(rng, style.strafe))
      say(brain, [chance(rng, 60) ? brain.back : brain.fwd, randInt(rng, 8, 20)]);
    else say(brain, [0, randInt(rng, 8, 24)]);
    return;
  }
  if (chance(rng, params.aggression)) fightClose(brain, rng, obs);
  else if (chance(rng, params.block)) say(brain, [INPUT.BLOCK, randInt(rng, 14, 30)]);
  else say(brain, [0, randInt(rng, 8, 20)]);
}

/**
 * Маска ввода на этот тик. rng — объект с полем rng: в бою это сам state,
 * в проверке баланса — отдельный поток второго бота.
 */
export function think(brain, rng, state, who) {
  const me = state.fighters[who];
  if (holdSwing(brain, state, me)) return brain.lastMask;
  brain.fwd = me.facing > 0 ? INPUT.RIGHT : INPUT.LEFT;
  brain.back = me.facing > 0 ? INPUT.LEFT : INPUT.RIGHT;
  const obs = recall(brain);
  const gap = Math.trunc(Math.abs(me.x - obs.x) / UNIT);
  const { params } = brain;

  brain.lights = Math.max(0, brain.lights - AI_MASH_DECAY);
  if (obs.serial !== brain.counted) {
    brain.counted = obs.serial;
    if (MOVES[obs.action] && obs.action !== 'air')
      brain.lights = Math.min(500, brain.lights + (obs.action === 'heavy' ? 180 : 100));
    if (obs.action === 'light1') hearBeat(brain);
    else if (HURT[obs.action] === 1) brain.broken = 1;
  }

  // решает чуть раньше, чем отпустит: люди тоже зажимают блок, ещё поднимаясь
  const waking =
    me.action !== 'launch' && me.action !== 'down' && me.actionLen - me.actionTick <= WAKE_EARLY;
  if (HURT[me.action] === 1 && !waking) {
    // ответил после третьего удара и поймал перетёкший тяжёлый: больше не спешит
    if (brain.commit > 0 && state.fighters[1 - who].move === 'heavy') brain.wary = 1;
    if (brain.tried) brain.burned = Math.min(3, brain.burned + 1);
    brain.tried = 0;
    brain.commit = 0;
    brain.hurt = 1;
    brain.blocked = 0;
    brain.quick = 0;
    brain.wait = 0;
    say(brain);
    return 0;
  }
  if (brain.hurt) {
    // приходит в себя: закрыться, огрызнуться или растеряться
    brain.hurt = 0;
    brain.seen = obs.serial;
    const odds = readsMash(brain) ? Math.max(params.block, params.read) : params.block;
    if (chance(rng, odds)) say(brain, [INPUT.BLOCK, randInt(rng, 14, 30)]);
    else if (chance(rng, 45)) say(brain, [brain.back, randInt(rng, 14, 30)]);
    else if (chance(rng, params.aggression)) say(brain, ...chain(rng, 1, false));
    else pause(brain, rng, 60);
  }

  if (me.combo > 0) {
    brain.burned = 0;
    brain.tried = 0;
  }
  const busy = FREE[me.action] !== 1;
  if (me.phase2 && !brain.phase2) {
    // вторая фаза начинается с показательного звездопада издалека
    brain.phase2 = 1;
    brain.wait = 0;
    say(brain, [brain.back, 30], [0, params.telegraph], [INPUT.SPECIAL, TAP]);
  } else if (!me.phase2) brain.phase2 = 0;
  if (me.action === 'blockHit' && me.actionTick === 0 && state.hitstop === 0) {
    // какой удар пришёл в блок, чувствуется руками, без задержки зрения: держим до конца серии
    const foe = state.fighters[1 - who];
    brain.blocked = SAFE_AFTER[foe.move] === 1 && !(brain.wary && foe.move === 'light3') ? 2 : 1;
    brain.seen = foe.serial;
    if (brain.sure && brain.blocked === 2) {
      // разгаданную серию приняли в блок: ответ уже решён
      brain.blocked = 0;
      brain.answer = 1;
      say(brain);
    } else say(brain, [INPUT.BLOCK, brain.blocked === 2 ? 14 : randInt(rng, 14, 23)]);
  }
  if (me.action === 'parry') {
    brain.blocked = 0;
    brain.wait = 0;
    say(brain);
    if (me.actionTick === 1 && (brain.sure || chance(rng, params.punish))) brain.answer = 2;
  }
  if (
    !busy &&
    !brain.answer &&
    (brain.blocked === 2 || (brain.blocked === 1 && !brain.queue.length))
  ) {
    // серия соперника кончилась или оборвалась — теперь ход бота
    brain.blocked = 0;
    brain.seen = obs.serial;
    if (brain.burned && chance(rng, brain.burned * params.adapt)) {
      brain.burned -= 1;
      brain.commit = 14;
      changePlan(brain, rng);
    } else if (chance(rng, readsMash(brain) ? params.read : params.punish)) brain.answer = 1;
  }
  if (!busy && brain.answer) {
    const opened = brain.answer === 2;
    brain.commit = 14;
    brain.tried = 1;
    brain.answer = 0;
    brain.wait = 0;
    brain.seen = obs.serial;
    punish(brain, rng, me, gap, opened);
  }
  if (brain.commit > 0) brain.commit -= 1;
  const open = !busy && !brain.commit;
  if (open && !brain.blocked && catchBeat(brain, rng, gap)) brain.wait = 0;
  else if (open && defend(brain, rng, me, obs, gap)) brain.wait = 0;
  else if (
    !busy &&
    !brain.queue.length &&
    gap < 135 &&
    (obs.action === 'stagger' ||
      (obs.action === 'heavy' && obs.tick >= MOVES.heavy.startup) ||
      (obs.action === 'light3' && obs.tick >= MOVES.light3.startup)) &&
    brain.punished !== obs.serial
  ) {
    brain.punished = obs.serial;
    if (chance(rng, params.punish)) {
      brain.wait = 0;
      punish(brain, rng, me, gap, obs.action === 'stagger');
    }
  }

  let mask = 0;
  if (!brain.queue.length) {
    if (brain.wait > 0) {
      brain.wait -= 1;
      if (brain.guarded && gap < 150) mask = INPUT.BLOCK;
    } else if (!busy) decide(brain, rng, me, obs, gap);
  }

  const head = brain.queue[0];
  if (head) {
    [mask] = head;
    head[1] -= 1;
    if (head[1] <= 0) brain.queue.shift();
  }
  if (mask & INPUT.BLOCK && !(brain.lastMask & INPUT.BLOCK))
    brain.guardRoll = chance(rng, brain.sure ? 100 : params.parry) ? 1 : 0;
  if (!(mask & INPUT.BLOCK) && me.action !== 'parry') brain.sure = 0;
  brain.lastMask = mask;
  return mask;
}
