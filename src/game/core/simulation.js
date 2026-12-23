/* eslint-disable no-param-reassign, no-bitwise */
/**
 * Бой: шаг 1/60 с, только целые числа. Игрок всегда слева: бойцы не меняются сторонами,
 * поэтому facing постоянен и оба всегда лицом друг к другу.
 */
import { UNIT, WORLD, INPUT, INPUT_ALL, BOSS_LEVEL, STEP_TICKS } from './constants.js';
import { RULES, PHYSICS, MOVES, SPECIAL } from './config.js';
import { getFighter } from './fighters.js';
import { mixRng, seedRng } from './rng.js';
import {
  addEnergy,
  applyHit,
  emit,
  flightTicks,
  isStunned,
  setAction,
  specialHit,
} from './combat.js';
import { launchProjectile, stepProjectiles } from './projectiles.js';
import { placeTrap, stepTraps } from './traps.js';
import { aiParams, createBrain, observe, think } from './ai.js';

const NEUTRAL = { idle: 1, walkF: 1, walkB: 1, block: 1 };
const TIMED = {
  hit: 1,
  hitHeavy: 1,
  stagger: 1,
  blockHit: 1,
  parry: 1,
  land: 1,
  getup: 1,
};
const PUSHED = { hit: 1, hitHeavy: 1, blockHit: 1 };

function createSide(slug, facing, hpPct, damagePct) {
  const def = getFighter(slug);
  const hpMax = Math.trunc((def.hp * hpPct) / 100);
  return {
    slug,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing,
    hp: hpMax,
    hpMax,
    energy: 0,
    guard: RULES.guardMax,
    action: 'intro',
    move: null,
    actionTick: 0,
    actionLen: RULES.introTicks,
    combo: 0,
    slow: 0,
    phase2: false,
    cooldown: 0,
    // дальше — внутреннее
    boss: !!def.boss,
    speedPct: def.pct.speed,
    powerPct: Math.trunc((def.pct.power * damagePct) / 100),
    specialPct: Math.trunc((def.pct.special * damagePct) / 100),
    serial: 0,
    connected: 0,
    hits: 0,
    mark: 0,
    pull: 0,
    input: 0,
    hold: 0,
    bufAttack: 0,
    bufJump: 0,
    bufSpecial: 0,
    blockAge: 999,
    parryWindow: RULES.parryWindow,
    guardWait: 0,
  };
}

/** Описания приёмов не меняются и в состояние не сериализуются. */
function attachSpecials(f) {
  const def = getFighter(f.slug);
  Object.defineProperty(f, 'specials', {
    value: [def.special, def.special2 || null],
    enumerable: false,
  });
}

function placeFighters(state) {
  const mid = Math.trunc((WORLD.minX + WORLD.maxX) / 2) * UNIT;
  const half = Math.trunc((PHYSICS.startGap * UNIT) / 2);
  state.fighters.forEach((f, i) => {
    f.x = i === 0 ? mid - half : mid + half;
    f.y = 0;
    f.vx = 0;
    f.vy = 0;
    f.hp = f.hpMax;
    f.guard = RULES.guardMax;
    f.combo = 0;
    f.slow = 0;
    f.phase2 = false;
    f.cooldown = 0;
    f.pull = 0;
    f.guardWait = 0;
  });
}

/**
 * salts — соли сервера: i-я подмешивается перед тиком (i + 1) × STEP_TICKS. Без них бой идёт на одном seed
 * (проверка баланса). mirror — без поправок здоровья и урона сопернику, только для проверки баланса.
 */
export function createFight({ seed, player, opponent, level, salts = null, mirror = false }) {
  const lvl = Math.max(1, Math.min(BOSS_LEVEL, Math.trunc(level) || 1));
  const params = aiParams(lvl);
  const state = {
    tick: 0,
    phase: 'intro',
    phaseTick: 0,
    round: 1,
    wins: [0, 0],
    timer: RULES.roundTicks,
    hitstop: 0,
    fighters: [
      createSide(player, 1, 100, 100),
      createSide(opponent, -1, mirror ? 100 : params.hp, mirror ? 100 : params.damage),
    ],
    projectiles: [],
    traps: [],
    events: [],
    result: null,
    // дальше — внутреннее
    level: lvl,
    winsNeeded: lvl === BOSS_LEVEL ? 2 : 1,
    winner: -1,
    timeUp: false,
    nextId: 1,
    rng: seedRng(seed),
    salts: salts ? [...salts] : null,
    ai: null,
  };
  state.fighters.forEach(attachSpecials);
  state.ai = createBrain(lvl, getFighter(opponent));
  placeFighters(state);
  return state;
}

// ------------------------------------------------------------------ ввод

function readInput(f, mask, frozen) {
  let m = mask & INPUT_ALL;
  if ((m & INPUT.LEFT) !== 0 && (m & INPUT.RIGHT) !== 0) m &= ~(INPUT.LEFT | INPUT.RIGHT);
  const pressed = m & ~f.input;
  f.input = m;
  if (!frozen) {
    if (f.bufAttack > 0) f.bufAttack -= 1;
    if (f.bufJump > 0) f.bufJump -= 1;
    if (f.bufSpecial > 0) f.bufSpecial -= 1;
  }
  if (pressed & INPUT.ATTACK) {
    f.bufAttack = RULES.bufferTicks;
    f.hold = 0;
  } else if (m & INPUT.ATTACK) f.hold = Math.min(999, f.hold + 1);
  if (pressed & INPUT.UP) f.bufJump = RULES.bufferTicks;
  if (pressed & INPUT.SPECIAL) f.bufSpecial = RULES.bufferTicks;
  if (pressed & INPUT.BLOCK) {
    // частое нажатие сужает окно отбива
    f.parryWindow = f.blockAge < RULES.parryRepress ? RULES.parryWindowMash : RULES.parryWindow;
    f.blockAge = 0;
  } else if (!frozen) f.blockAge = Math.min(999, f.blockAge + 1);
}

function clearBuffers(f) {
  f.bufAttack = 0;
  f.bufJump = 0;
  f.bufSpecial = 0;
}

// ------------------------------------------------------------------ действия

function walkSpeed(f, base) {
  let v = Math.trunc((base * f.speedPct) / 100);
  if (f.phase2) v = Math.trunc((v * RULES.phase2Speed) / 100);
  if (f.slow > 0) v = Math.trunc((v * RULES.slowPercent) / 100);
  return v;
}

const moveLength = (m) => m.startup + m.active + m.recovery;

function startMove(f, name) {
  setAction(f, name, moveLength(MOVES[name]), name);
  f.vx = 0;
  f.bufAttack = 0;
}

const canSpecial = (f) => f.energy >= SPECIAL.cost && f.cooldown === 0;

function specialLength(spec) {
  const { startup, recovery } = SPECIAL;
  switch (spec.kind) {
    case 'projectile':
    case 'strike':
      return startup + (spec.count - 1) * spec.gap + recovery;
    case 'dash':
      return startup + spec.travel + recovery;
    case 'burst':
      return startup + spec.active + recovery;
    case 'pull':
      return startup + spec.gap + recovery;
    default:
      return startup + recovery;
  }
}

/** Во второй фазе босс на расстоянии зовёт звездопад, вблизи — взрыв. */
function pickSpecial(state, who) {
  const f = state.fighters[who];
  if (!f.phase2 || !f.specials[1]) return 0;
  const gap = Math.abs(state.fighters[1 - who].x - f.x);
  return gap > RULES.phase2FarGap * UNIT ? 1 : 0;
}

function startSpecial(state, who) {
  const f = state.fighters[who];
  const index = pickSpecial(state, who);
  const name = index ? 'special2' : 'special';
  f.energy -= SPECIAL.cost;
  f.cooldown = RULES.specialCooldown;
  f.vx = 0;
  clearBuffers(f);
  setAction(f, name, specialLength(f.specials[index]), name);
  emit(state, 'special', who, {
    move: name,
    kind: f.specials[index].kind,
    type: f.specials[index].type,
  });
}

function startJump(state, who) {
  const f = state.fighters[who];
  let dir = 0;
  if (f.input & INPUT.RIGHT) dir = 1;
  else if (f.input & INPUT.LEFT) dir = -1;
  f.bufJump = 0;
  f.vy = PHYSICS.jumpV;
  f.vx = dir * walkSpeed(f, PHYSICS.jumpVx);
  setAction(f, 'jump', flightTicks(0, f.vy));
  emit(state, 'jump', who);
}

/** Боец свободен: выбираем действие по буферу и удержанным кнопкам. */
function act(state, who) {
  const f = state.fighters[who];
  if (f.bufSpecial > 0 && canSpecial(f)) {
    startSpecial(state, who);
    return;
  }
  if (f.bufJump > 0) {
    startJump(state, who);
    return;
  }
  if (f.bufAttack > 0) {
    startMove(f, 'light1');
    return;
  }
  // короткий тап блока мог целиком прийтись на стоп-кадр или конец прошлого действия
  const wantsBlock = (f.input & INPUT.BLOCK) !== 0 || f.blockAge < RULES.bufferTicks;
  if (f.action === 'block') {
    if (wantsBlock || f.actionTick < RULES.blockMinTicks) {
      f.vx = 0;
      return;
    }
  } else if (wantsBlock) {
    f.vx = 0;
    setAction(f, 'block');
    return;
  }
  let dir = 0;
  if (f.input & INPUT.RIGHT) dir = 1;
  else if (f.input & INPUT.LEFT) dir = -1;
  if (dir === 0) {
    f.vx = 0;
    if (f.action !== 'idle') setAction(f, 'idle');
    return;
  }
  const forward = dir === f.facing;
  const action = forward ? 'walkF' : 'walkB';
  f.vx = dir * walkSpeed(f, forward ? PHYSICS.walkF : PHYSICS.walkB);
  if (f.action !== action) setAction(f, action);
  else if (f.actionTick % PHYSICS.stepEvery === 0) emit(state, 'step', who);
}

function slide(f) {
  if (f.pull > 0) {
    f.pull -= 1;
    if (f.pull === 0) f.vx = 0;
  } else if (f.vx > 0) f.vx = Math.max(0, f.vx - PHYSICS.friction);
  else if (f.vx < 0) f.vx = Math.min(0, f.vx + PHYSICS.friction);
}

function updateStrike(state, who) {
  const f = state.fighters[who];
  const m = MOVES[f.move];
  const t = f.actionTick;
  f.vx = t < m.startup ? f.facing * m.lunge : 0;
  if (t === m.startup) emit(state, 'whoosh', who, { move: f.move, kind: m.kind });
  if (t < m.startup + m.active) return;
  if (f.connected && f.bufSpecial > 0 && canSpecial(f)) {
    startSpecial(state, who);
    return;
  }
  if (m.kind === 'light') {
    if (f.input & INPUT.ATTACK && f.hold >= RULES.holdForHeavy) {
      startMove(f, 'heavy');
      f.actionTick = MOVES.heavy.flowTick;
      return;
    }
    if (m.next && f.bufAttack > 0) {
      startMove(f, m.next);
      return;
    }
  }
  if (t >= f.actionLen) setAction(f, 'idle');
}

function updateSpecial(state, who) {
  const f = state.fighters[who];
  const index = f.action === 'special2' ? 1 : 0;
  const spec = f.specials[index];
  const t = f.actionTick - SPECIAL.startup;
  f.vx = 0;
  if (t === 0)
    emit(state, 'whoosh', who, {
      move: f.move,
      kind: spec.kind,
      type: spec.type,
    });
  if (t >= 0) {
    switch (spec.kind) {
      case 'projectile':
        if (spec.fan) {
          if (t === 0) launchProjectile(state, who, index, 0);
        } else if (t % spec.gap === 0 && t < spec.count * spec.gap)
          launchProjectile(state, who, index, t / spec.gap);
        break;
      case 'strike':
        if (spec.gap === 0) {
          if (t === 0) launchProjectile(state, who, index, 0);
        } else if (t % spec.gap === 0 && t < spec.count * spec.gap)
          launchProjectile(state, who, index, t / spec.gap);
        break;
      case 'wave':
      case 'saw':
        if (t === 0) launchProjectile(state, who, index, 0);
        break;
      case 'trap':
        if (t === 0) placeTrap(state, who, index);
        break;
      case 'dash':
        // после касания f.mark хранит тик контакта
        if (!f.mark && t < spec.travel) f.vx = f.facing * walkSpeed(f, spec.speed);
        // между двумя ударами догоняет отлетающего соперника
        else if (f.mark && f.actionTick < f.mark + (spec.count - 1) * spec.gap)
          f.vx = f.facing * SPECIAL.chase;
        break;
      default:
    }
  }
  if (f.actionTick >= f.actionLen) setAction(f, 'idle');
}

function updateFighter(state, who) {
  const f = state.fighters[who];
  f.actionTick += 1;
  if (f.slow > 0) f.slow -= 1;
  if (f.cooldown > 0) f.cooldown -= 1;
  f.guardWait = Math.min(999, f.guardWait + 1);
  if (f.phase2 && state.tick % RULES.phase2EnergyEvery === 0) addEnergy(f, 1);
  if (
    f.guard < RULES.guardMax &&
    f.guardWait >= RULES.guardRegenDelay &&
    f.guardWait % RULES.guardRegenEvery === 0 &&
    f.action !== 'block'
  )
    f.guard += 1;

  if (f.move && f.action !== 'air') {
    if (MOVES[f.move]) updateStrike(state, who);
    else updateSpecial(state, who);
  } else if (f.action === 'jump') {
    if (f.bufAttack > 0) {
      f.bufAttack = 0;
      setAction(f, 'air', flightTicks(f.y, f.vy), 'air');
    }
  } else if (f.action === 'air') {
    if (f.actionTick === MOVES.air.startup)
      emit(state, 'whoosh', who, { move: 'air', kind: 'air' });
  } else if (TIMED[f.action] === 1) {
    slide(f);
    if (f.actionTick >= f.actionLen) setAction(f, 'idle');
  } else if (f.action === 'down') {
    slide(f);
    if (f.actionTick >= f.actionLen) setAction(f, 'getup', RULES.getupTicks);
  } else if (f.action === 'ko' && f.y === 0) slide(f);

  if (NEUTRAL[f.action] === 1) act(state, who);
}

// ------------------------------------------------------------------ физика

function land(state, who) {
  const f = state.fighters[who];
  f.y = 0;
  f.vy = 0;
  if (f.action === 'launch') {
    f.vx = Math.trunc(f.vx / 2);
    setAction(f, 'down', RULES.downTicks);
    emit(state, 'land', who, { kind: 'fall' });
  } else if (f.action === 'ko') {
    f.vx = Math.trunc(f.vx / 2);
    emit(state, 'land', who, { kind: 'fall' });
  } else {
    f.vx = 0;
    setAction(f, 'land', RULES.landTicks);
    emit(state, 'land', who, { kind: 'jump' });
  }
}

function moveFighters(state) {
  const [l, r] = state.fighters;
  const min = WORLD.minX * UNIT;
  const max = WORLD.maxX * UNIT;
  const beforeL = l.x;
  const beforeR = r.x;

  state.fighters.forEach((f, i) => {
    f.x += f.vx;
    if (f.y > 0 || f.vy > 0) {
      f.y += f.vy;
      f.vy -= PHYSICS.gravity;
      if (f.y <= 0) land(state, i);
    }
  });

  // прижатого к стене отбросить нельзя — отъезжает нападающий
  if (l.x < min && PUSHED[l.action] === 1) r.x += min - l.x;
  if (r.x > max && PUSHED[r.action] === 1) l.x -= r.x - max;
  l.x = Math.max(min, Math.min(max, l.x));
  r.x = Math.max(min, Math.min(max, r.x));

  const need = PHYSICS.minDist * UNIT - (r.x - l.x);
  if (need > 0) {
    l.x -= need >> 1;
    r.x += need - (need >> 1);
    if (l.x < min) {
      r.x += min - l.x;
      l.x = min;
    } else if (r.x > max) {
      l.x -= r.x - max;
      r.x = max;
    }
  }

  // дальше maxGap не расходятся: камера обязана держать в кадре обоих
  const gap = WORLD.maxGap * UNIT;
  if (r.x - l.x > gap && l.x < beforeL) l.x = Math.min(beforeL, r.x - gap);
  if (r.x - l.x > gap && r.x > beforeR) r.x = Math.max(beforeR, l.x + gap);
}

// ------------------------------------------------------------------ попадания

const midX = (a, v) => Math.trunc((a.x + v.x) / 2);

function strikeHit(a, v) {
  const m = MOVES[a.move];
  if (a.connected || a.actionTick < m.startup) return null;
  if (m.kind !== 'air' && a.actionTick >= m.startup + m.active) return null;
  if (Math.abs(a.x - v.x) > m.range * UNIT) return null;
  const height = m.kind === 'air' ? Math.abs(a.y - v.y) : v.y;
  if (height > m.reachY * UNIT) return null;
  return {
    move: a.move,
    kind: m.kind,
    damage: m.damage,
    pct: a.powerPct,
    hitstun: m.hitstun,
    blockstun: m.blockstun,
    stop: m.stop,
    push: m.push,
    guard: m.guard,
    energy: m.energy,
    reaction: m.kind === 'heavy' ? 'hitHeavy' : 'hit',
    vx: 0,
    vy: 0,
    slow: 0,
    pull: null,
    ranged: false,
    dir: a.facing,
    x: midX(a, v),
    y: Math.max(a.y, v.y) + 110 * UNIT,
  };
}

function specialMelee(state, by) {
  const a = state.fighters[by];
  const v = state.fighters[1 - by];
  const spec = a.specials[a.action === 'special2' ? 1 : 0];
  const t = a.actionTick - SPECIAL.startup;
  if (t < 0) return null;
  const dist = Math.abs(a.x - v.x);
  const at = { ranged: false, x: midX(a, v), y: v.y + 100 * UNIT };

  if (spec.kind === 'burst') {
    if (a.connected || t >= spec.active) return null;
    if (dist > spec.radius * UNIT || v.y > spec.reachY * UNIT) return null;
    return specialHit(state, by, spec, 0, true, at);
  }
  if (spec.kind === 'dash') {
    const range = spec.range + (a.mark ? 30 : 0);
    if (dist > range * UNIT || v.y > 90 * UNIT) return null;
    if (!a.mark) {
      if (t >= spec.travel) return null;
      a.mark = a.actionTick;
      a.actionLen = a.actionTick + (spec.count - 1) * spec.gap + SPECIAL.recovery;
      a.vx = 0;
      return specialHit(state, by, spec, 0, spec.count === 1, at);
    }
    if (spec.count > 1 && a.hits === 1 && a.actionTick === a.mark + spec.gap)
      return specialHit(state, by, spec, 1, true, at);
    return null;
  }
  if (spec.kind === 'pull') {
    if (t === 0 && dist <= spec.range * UNIT && v.y <= 120 * UNIT) {
      const way = dist - spec.pullTo * UNIT;
      return specialHit(state, by, spec, 0, false, {
        ...at,
        ranged: dist > 130 * UNIT,
        x: v.x,
        pull: {
          ticks: spec.pullTicks,
          vx: way > 0 ? -a.facing * Math.trunc(way / spec.pullTicks) : 0,
        },
      });
    }
    if (t === spec.gap && dist <= spec.finisherRange * UNIT)
      return specialHit(state, by, spec, 1, true, at);
  }
  return null;
}

function meleeHit(state, by) {
  const a = state.fighters[by];
  const v = state.fighters[1 - by];
  if (!a.move) return null;
  return MOVES[a.move] ? strikeHit(a, v) : specialMelee(state, by);
}

/** Оба удара считаются до применения: встречные удары попадают оба. */
function resolveMelee(state) {
  const hits = [meleeHit(state, 0), meleeHit(state, 1)];
  hits.forEach((hit, by) => {
    if (!hit) return;
    const a = state.fighters[by];
    const { serial } = a;
    const res = applyHit(state, by, hit);
    if (res !== 'miss' && a.serial === serial) {
      a.connected = 1;
      a.hits += 1;
    }
  });
}

// ------------------------------------------------------------------ ход боя

function setPhase(state, phase) {
  state.phase = phase;
  state.phaseTick = 0;
}

function finishRound(state, winner, timeUp) {
  state.winner = winner;
  state.timeUp = timeUp;
  state.wins[winner] += 1;
  setPhase(state, 'roundEnd');
  state.fighters.forEach(clearBuffers);
  emit(state, 'roundEnd', winner);
}

function checkRound(state) {
  const [p, o] = state.fighters;
  if (p.hp <= 0 || o.hp <= 0) {
    // двойной нокаут — ничья, а ничья засчитывается сопернику
    finishRound(state, p.hp > 0 ? 0 : 1, false);
    return;
  }
  if (state.timer === RULES.lowTimeTicks) emit(state, 'lowTime', 0);
  if (state.timer > 0) return;
  emit(state, 'timeUp', 0);
  finishRound(state, p.hp * o.hpMax > o.hp * p.hpMax ? 0 : 1, true);
}

function startRound(state) {
  state.round += 1;
  state.timer = RULES.roundTicks;
  state.projectiles = [];
  state.traps = [];
  state.winner = -1;
  state.timeUp = false;
  placeFighters(state);
  state.fighters.forEach((f) => setAction(f, 'intro', RULES.nextIntroTicks));
  setPhase(state, 'intro');
}

function afterRound(state) {
  const { winner } = state;
  const decided = state.wins[winner] >= state.winsNeeded;
  if (state.phaseTick >= RULES.winPoseDelay) {
    const w = state.fighters[winner];
    const l = state.fighters[1 - winner];
    if (NEUTRAL[w.action] === 1) setAction(w, 'win');
    if (state.timeUp && NEUTRAL[l.action] === 1) setAction(l, 'lose');
  }
  if (state.phase !== 'roundEnd') return;
  const len = decided ? RULES.finalEndTicks : RULES.roundEndTicks;
  if (state.phaseTick < len) return;
  if (!decided) {
    startRound(state);
    return;
  }
  setPhase(state, 'over');
  state.result = {
    win: winner === 0,
    ticks: state.tick,
    hp: state.fighters[0].hp,
    hpMax: state.fighters[0].hpMax,
    rounds: state.round,
    wins: [state.wins[0], state.wins[1]],
  };
}

function checkPhase2(state) {
  state.fighters.forEach((f, i) => {
    if (!f.boss || f.phase2 || f.hp <= 0) return;
    if (f.hp * 100 >= f.hpMax * RULES.phase2Percent) return;
    f.phase2 = true;
    f.energy = RULES.energyMax;
    f.cooldown = 0;
    emit(state, 'phase2', i);
  });
}

function simulate(state) {
  const fighting = state.phase === 'fight';
  updateFighter(state, 0);
  updateFighter(state, 1);
  moveFighters(state);
  if (fighting) resolveMelee(state);
  stepProjectiles(state, fighting);
  stepTraps(state, fighting);
  // серия кончилась, когда жертва пришла в себя
  state.fighters.forEach((f, i) => {
    const v = state.fighters[1 - i];
    if (f.combo > 0 && !isStunned(v) && v.action !== 'ko') f.combo = 0;
  });
}

const atSalt = (state) =>
  state.salts !== null && !state.result && state.tick > 0 && state.tick % STEP_TICKS === 0;

const nextSalt = (state) => state.salts[Math.trunc(state.tick / STEP_TICKS) - 1];

/** true — следующий тик без новой соли сервера сделать нельзя. */
export const needsSalt = (state) => atSalt(state) && nextSalt(state) === undefined;

/** Один тик. Мутирует и возвращает state. */
export function step(state, inputMask) {
  if (atSalt(state)) {
    const salt = nextSalt(state);
    if (salt === undefined) throw new Error(`Нет соли для тика ${state.tick}`);
    mixRng(state, salt);
  }
  if (state.events.length) state.events = [];
  state.tick += 1;
  state.phaseTick += 1;

  if (state.phase === 'fight') {
    observe(state.ai, state, 1);
    const masks = [inputMask, think(state.ai, state, state, 1)];
    const frozen = state.hitstop > 0;
    state.fighters.forEach((f, i) => readInput(f, masks[i], frozen));
    // отбив у бота — отдельный бросок: без него его блок остаётся обычным блоком
    if (state.fighters[1].blockAge === 0 && !state.ai.guardRoll) state.fighters[1].parryWindow = -1;
    if (state.timer > 0) state.timer -= 1;
    if (frozen) state.hitstop -= 1;
    else {
      simulate(state);
      checkPhase2(state);
    }
    checkRound(state);
    return state;
  }

  if (state.phase === 'intro') {
    if (state.phaseTick === 1) emit(state, 'roundStart', 0, { round: state.round });
    // ввод запоминаем, чтобы зажатая кнопка не сработала как новое нажатие
    readInput(state.fighters[0], inputMask, false);
    state.fighters.forEach((f) => {
      clearBuffers(f);
      f.blockAge = 999;
      f.actionTick += 1;
    });
    const len = state.round === 1 ? RULES.introTicks : RULES.nextIntroTicks;
    if (state.phaseTick >= len) {
      state.fighters.forEach((f) => setAction(f, 'idle'));
      setPhase(state, 'fight');
      emit(state, 'fight', 0);
    }
    return state;
  }

  // roundEnd и over: управления нет, доигрываются падения и позы
  state.fighters.forEach((f) => {
    readInput(f, 0, true);
    clearBuffers(f);
    f.blockAge = 999;
  });
  if (state.hitstop > 0) state.hitstop -= 1;
  else simulate(state);
  afterRound(state);
  return state;
}
