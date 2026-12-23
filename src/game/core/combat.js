/* eslint-disable no-param-reassign */
/** Попадания, блок, отбив и реакции. Общая часть для ударов, снарядов и ловушек. */
import { UNIT } from './constants.js';
import { RULES, PHYSICS, SPECIAL, KNOCKDOWN, KO_LAUNCH } from './config.js';

const STUNNED = { hit: 1, hitHeavy: 1, stagger: 1, launch: 1, down: 1 };
const UNTOUCHABLE = { intro: 1, down: 1, getup: 1, ko: 1, win: 1, lose: 1 };
const GUARDING = { block: 1, blockHit: 1, parry: 1 };

export const isStunned = (f) => STUNNED[f.action] === 1;
export const isUntouchable = (f) => UNTOUCHABLE[f.action] === 1;

export function emit(state, t, who, extra) {
  const f = state.fighters[who];
  state.events.push({ t, who, x: f ? f.x : 0, y: f ? f.y : 0, ...extra });
}

/** serial растёт с каждым новым действием: по нему ИИ отличает второй удар от продолжения первого. */
export function setAction(f, action, len = 0, move = null) {
  f.action = action;
  f.move = move;
  f.actionTick = 0;
  f.actionLen = len;
  f.serial += 1;
  f.connected = 0;
  f.hits = 0;
  f.mark = 0;
}

export function flightTicks(y, vy) {
  let h = y;
  let v = vy;
  let n = 0;
  do {
    h += v;
    v -= PHYSICS.gravity;
    n += 1;
  } while (h > 0 && n < 200);
  return n;
}

export function addEnergy(f, amount) {
  f.energy = Math.max(0, Math.min(RULES.energyMax, f.energy + amount));
}

function throwUp(state, who, dir, vx, vy) {
  const v = state.fighters[who];
  v.vx = dir * vx;
  v.vy = vy;
  if (v.y <= 0) v.y = 1; // уже в воздухе: физика этого тика прошла
  setAction(v, 'launch', flightTicks(v.y, vy));
  emit(state, 'launch', who);
}

function knockOut(state, who, dir) {
  const v = state.fighters[who];
  v.hp = 0;
  v.vx = dir * KO_LAUNCH.vx;
  v.vy = KO_LAUNCH.vy;
  if (v.y <= 0) v.y = 1;
  v.pull = 0;
  setAction(v, 'ko', flightTicks(v.y, v.vy));
  state.hitstop = Math.max(state.hitstop, 16);
  emit(state, 'ko', who);
}

/**
 * hit: { move, kind, damage, pct, hitstun, blockstun, stop, push, guard, energy, reaction, vx, vy,
 *        slow, pull, ranged, dir, x, y }. Возвращает 'miss' | 'parry' | 'block' | 'hit'.
 */
export function applyHit(state, by, hit) {
  const who = 1 - by;
  const a = state.fighters[by];
  const v = state.fighters[who];
  if (isUntouchable(v)) return 'miss';
  if (v.action === 'launch' && a.combo >= RULES.comboMax) return 'miss';

  const at = { x: hit.x, y: hit.y, by, move: hit.move, kind: hit.kind };
  const { dir } = hit;

  if (GUARDING[v.action] === 1) {
    if (v.action === 'parry' || v.blockAge <= v.parryWindow) {
      if (v.action !== 'parry') addEnergy(v, RULES.parryEnergy);
      setAction(v, 'parry', RULES.parryTicks);
      v.vx = 0;
      if (!hit.ranged) {
        setAction(a, 'stagger', RULES.parryStagger);
        a.vx = -a.facing * 500;
      }
      state.hitstop = Math.max(state.hitstop, hit.stop);
      emit(state, 'parry', who, at);
      return 'parry';
    }
    v.guard -= hit.guard;
    v.guardWait = 0;
    v.vx = dir * Math.trunc((hit.push * 7) / 10);
    addEnergy(v, RULES.energyOnBlock);
    state.hitstop = Math.max(state.hitstop, Math.min(hit.stop, 6));
    if (v.guard <= 0) {
      v.guard = RULES.guardAfterBreak;
      setAction(v, 'stagger', RULES.guardBreakTicks);
      emit(state, 'guardBreak', who, at);
    } else {
      setAction(v, 'blockHit', hit.blockstun);
      emit(state, 'block', who, at);
    }
    return 'block';
  }

  const scale = RULES.comboScale[Math.min(a.combo, RULES.comboScale.length - 1)];
  const dmg = Math.max(1, Math.trunc((Math.trunc((hit.damage * hit.pct) / 100) * scale) / 100));
  a.combo += 1;
  v.hp -= dmg;
  v.guardWait = 0;
  addEnergy(a, hit.energy);
  addEnergy(v, RULES.energyOnHurt);
  if (hit.slow) v.slow = Math.max(v.slow, hit.slow);
  state.hitstop = Math.max(state.hitstop, hit.stop);
  emit(state, 'hit', who, { ...at, dmg, combo: a.combo });

  if (v.hp <= 0) {
    knockOut(state, who, dir);
    return 'hit';
  }
  v.pull = 0;
  if (hit.reaction === 'launch') throwUp(state, who, dir, hit.vx, hit.vy);
  else if (v.y > 0 || a.combo >= RULES.comboMax)
    throwUp(state, who, dir, KNOCKDOWN.vx, KNOCKDOWN.vy);
  else {
    setAction(v, hit.reaction, hit.hitstun);
    v.vx = dir * hit.push;
    if (hit.pull) {
      v.pull = hit.pull.ticks;
      v.vx = hit.pull.vx;
    }
  }
  return 'hit';
}

/** Заготовка попадания спецприёма. last — завершающее, сбивает с ног. */
export function specialHit(state, by, spec, index, last, extra) {
  const a = state.fighters[by];
  const v = state.fighters[1 - by];
  return {
    move: spec === a.specials[1] ? 'special2' : 'special',
    kind: 'special',
    damage: spec.hits[Math.min(index, spec.hits.length - 1)],
    pct: a.specialPct,
    hitstun: SPECIAL.hitstun,
    blockstun: SPECIAL.blockstun,
    stop: last ? SPECIAL.stop : SPECIAL.stopMulti,
    push: SPECIAL.push,
    guard: Math.trunc(SPECIAL.guard / spec.hits.length),
    energy: 0,
    reaction: last ? 'launch' : 'hitHeavy',
    vx: spec.launchVx || SPECIAL.launchVx,
    vy: spec.launchVy || SPECIAL.launchVy,
    slow: spec.slow || 0,
    pull: null,
    ranged: true,
    dir: a.facing,
    x: v.x,
    y: v.y + 100 * UNIT,
    ...extra,
  };
}
