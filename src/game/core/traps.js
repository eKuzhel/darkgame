/* eslint-disable no-param-reassign */
/** Ловушки: корни прорастают под соперником с задержкой, из круга можно выйти или выпрыгнуть. */
import { UNIT } from './constants.js';
import { applyHit, emit, specialHit } from './combat.js';

export function placeTrap(state, owner, specIndex) {
  const spec = state.fighters[owner].specials[specIndex];
  const trap = {
    id: state.nextId,
    owner,
    type: spec.type,
    x: state.fighters[1 - owner].x,
    age: 0,
    life: spec.life,
    spec: specIndex,
    live: 1,
  };
  state.nextId += 1;
  state.traps.push(trap);
  emit(state, 'trap', owner, {
    x: trap.x,
    y: 0,
    id: trap.id,
    type: trap.type,
  });
}

export function stepTraps(state, canHit) {
  if (!state.traps.length) return;
  state.traps = state.traps.filter((trap) => {
    const spec = state.fighters[trap.owner].specials[trap.spec];
    const v = state.fighters[1 - trap.owner];
    trap.age += 1;
    if (
      canHit &&
      trap.live &&
      trap.age >= spec.arm &&
      Math.abs(trap.x - v.x) <= spec.radius * UNIT &&
      v.y <= 40 * UNIT
    ) {
      const res = applyHit(
        state,
        trap.owner,
        specialHit(state, trap.owner, spec, 0, true, {
          reaction: 'hitHeavy',
          hitstun: spec.hold,
          push: 0,
          y: 40 * UNIT,
        }),
      );
      if (res !== 'miss') trap.live = 0;
    }
    return trap.age < trap.life;
  });
}
