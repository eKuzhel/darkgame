/* eslint-disable no-param-reassign */
/** Снаряды: ягоды, иглы, ледяная волна, диск-бумеранг, метеоры. */
import { UNIT, WORLD } from './constants.js';
import { PHYSICS } from './config.js';
import { applyHit, emit, specialHit } from './combat.js';

const METEOR_SPEED = 20 * UNIT;
const METEOR_DRIFT = 6 * UNIT;

const specOf = (state, p) => state.fighters[p.owner].specials[p.spec];

function spawn(state, owner, specIndex, body) {
  const spec = state.fighters[owner].specials[specIndex];
  const p = {
    id: state.nextId,
    owner,
    type: spec.type,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 0,
    spec: specIndex,
    index: 0, // номер попадания в серии
    live: 1, // ещё может задеть
    ...body,
  };
  state.nextId += 1;
  state.projectiles.push(p);
  emit(state, 'projectile', owner, { x: p.x, y: p.y, id: p.id, type: p.type });
}

/** Вызывается на тике выпуска; n — номер выстрела в серии. */
export function launchProjectile(state, owner, specIndex, n) {
  const f = state.fighters[owner];
  const target = state.fighters[1 - owner];
  const spec = f.specials[specIndex];
  const x = f.x + f.facing * 40 * UNIT;
  const y = (spec.height || 0) * UNIT;
  if (spec.fan) {
    // верхние иглы раньше в списке: прямая всегда бьёт последней и сбивает с ног
    for (let i = spec.count - 1; i >= 0; i -= 1)
      spawn(state, owner, specIndex, {
        x,
        y,
        vx: f.facing * spec.speed,
        vy: i * spec.fan,
        index: spec.count - 1 - i,
      });
  } else if (spec.kind === 'strike') {
    // первый падает точно в цель, остальные — по бокам
    const side = [0, 1, -1][n % 3] * spec.spread * UNIT;
    const aim = Math.max(WORLD.minX * UNIT, Math.min(WORLD.maxX * UNIT, target.x + side));
    spawn(state, owner, specIndex, {
      x: aim - f.facing * METEOR_DRIFT * spec.fall,
      y: METEOR_SPEED * spec.fall,
      vx: f.facing * METEOR_DRIFT,
      vy: -METEOR_SPEED,
      index: n,
    });
  } else
    spawn(state, owner, specIndex, {
      x,
      y,
      vx: f.facing * spec.speed,
      index: n,
    });
}

function touches(p, spec, v) {
  const reach = ((spec.radius || 0) + PHYSICS.bodyHalf) * UNIT;
  if (Math.abs(p.x - v.x) > reach) return false;
  if (spec.reachY) return v.y <= spec.reachY * UNIT;
  return p.y >= v.y - 10 * UNIT && p.y <= v.y + PHYSICS.bodyHeight * UNIT;
}

function end(state, p) {
  emit(state, 'projectileEnd', p.owner, {
    x: p.x,
    y: Math.max(0, p.y),
    id: p.id,
    type: p.type,
  });
}

/** true — снаряд остаётся жить. */
function update(state, p, canHit) {
  const spec = specOf(state, p);
  const owner = state.fighters[p.owner];
  const v = state.fighters[1 - p.owner];
  p.age += 1;
  p.x += p.vx;
  p.y += p.vy;

  if (spec.kind === 'strike') {
    if (p.y > 0) return true;
    if (canHit && Math.abs(p.x - v.x) <= spec.radius * UNIT && v.y <= 90 * UNIT)
      applyHit(state, p.owner, specialHit(state, p.owner, spec, p.index, true, { y: 40 * UNIT }));
    end(state, p);
    return false;
  }

  const back = spec.kind === 'saw' && p.age >= spec.out;
  if (spec.kind === 'saw' && p.age === spec.out) {
    p.vx = -p.vx;
    p.index = 1;
    p.live = 1;
  }

  if (canHit && p.live && touches(p, spec, v)) {
    const last = p.index === spec.hits.length - 1;
    const res = applyHit(
      state,
      p.owner,
      specialHit(state, p.owner, spec, p.index, last, {
        y: p.y || 30 * UNIT,
        dir: p.vx < 0 ? -1 : 1,
      }),
    );
    if (res === 'parry' || (res !== 'miss' && spec.kind !== 'saw')) {
      end(state, p);
      return false;
    }
    if (res !== 'miss') p.live = 0;
  }

  const gone =
    p.x < (WORLD.minX - 40) * UNIT ||
    p.x > (WORLD.maxX + 40) * UNIT ||
    p.y > 400 * UNIT ||
    (back && (p.x - owner.x) * owner.facing <= 30 * UNIT);
  if (gone && spec.kind === 'saw' && !back) {
    // у стены диск разворачивается раньше срока
    p.age = spec.out - 1;
    return true;
  }
  if (gone) end(state, p);
  return !gone;
}

export function stepProjectiles(state, canHit) {
  if (!state.projectiles.length) return;
  state.projectiles = state.projectiles.filter((p) => update(state, p, canHit));
}
