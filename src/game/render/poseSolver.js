import * as THREE from 'three';
import { B, BONES, PARENT } from './rig.js';

/**
 * Поза описана тем, что видно на экране: куда смотрит корпус, где кисти, куда направлено
 * оружие, где стоят ступни. Углы суставов считаются отсюда (обратная кинематика),
 * поэтому ноги стоят на полу, а не скользят.
 */
export const F = {
  hips: 0, // смещение таза: x от камеры, y вверх, z к сопернику
  hipsRot: 3, // рыскание, наклон, крен (радианы)
  spine: 6,
  head: 9,
  r: 12, // правая кисть от середины плеч
  rw: 15, // направление оружия
  l: 18,
  lw: 21,
  rf: 24, // правая ступня: x, y, z
  rfp: 27, // наклон носка
  lf: 28,
  lfp: 31,
  body: 32, // 0 — цели в осях площадки, 1 — в осях тела (падение, лежит)
  SIZE: 33,
};

const UP = new THREE.Vector3(0, 1, 0);
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _d = new THREE.Vector3();
const _t = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _joint = new THREE.Vector3();
const _w = new THREE.Vector3();
const _shoulderMid = new THREE.Vector3();
const ID = new THREE.Quaternion();

function basis(dir, pole, out) {
  _x.copy(dir).normalize();
  _y.copy(pole).addScaledVector(_x, -pole.dot(_x));
  if (_y.lengthSq() < 1e-6) _y.set(_x.y, -_x.x, 0.01).addScaledVector(_x, -0.01 * _x.z);
  _y.normalize();
  _z.crossVectors(_x, _y);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

function euler(v, at, k, out) {
  return out.setFromEuler(_e.set(v[at + 1] * k, v[at] * k, v[at + 2] * k, 'YXZ'));
}

export class PoseSolver {
  /**
   * @param rig скелет
   * @param weaponDir направление оружия в позе T: { r, l } или null для кулака
   */
  constructor(rig, weaponDir) {
    this.rig = rig;
    const P = rig.restPos;
    const n = BONES.length;
    this.D = Array.from({ length: n }, () => new THREE.Quaternion());
    this.pos = Array.from({ length: n }, () => new THREE.Vector3());
    this.canon = new THREE.Quaternion();
    this.scale = P[B.Hips].y / 0.98 || 1;
    const limb = (a, b, c, pole) => ({
      a,
      b,
      c,
      la: P[a].distanceTo(P[b]),
      lb: P[b].distanceTo(P[c]),
      restA: basis(_d.subVectors(P[b], P[a]), pole, new THREE.Quaternion()).invert(),
      restB: basis(_d.subVectors(P[c], P[b]), pole, new THREE.Quaternion()).invert(),
    });
    // Локоть в позе T смотрит назад, колено вперёд
    this.rArm = limb(B.RightArm, B.RightForeArm, B.RightHand, new THREE.Vector3(0, 0, -1));
    this.lArm = limb(B.LeftArm, B.LeftForeArm, B.LeftHand, new THREE.Vector3(0, 0, -1));
    this.rLeg = limb(B.RightUpLeg, B.RightLeg, B.RightFoot, new THREE.Vector3(0, 0, 1));
    this.lLeg = limb(B.LeftUpLeg, B.LeftLeg, B.LeftFoot, new THREE.Vector3(0, 0, 1));
    const grip = (dir, handDir) =>
      dir ? basis(dir, handDir, new THREE.Quaternion()).invert() : null;
    this.rGrip = grip(weaponDir.r, new THREE.Vector3(-1, 0, 0));
    this.lGrip = grip(weaponDir.l, new THREE.Vector3(1, 0, 0));
    this.ankle = P[B.RightFoot].y;
  }

  place(i) {
    const p = PARENT[i];
    const P = this.rig.restPos;
    this.pos[i].subVectors(P[i], P[p]).applyQuaternion(this.D[p]).add(this.pos[p]);
  }

  solveLimb(limb, target, pole, reachMax = 0.997) {
    const root = this.pos[limb.a];
    _d.subVectors(target, root);
    let dist = _d.length() || 1e-4;
    const max = (limb.la + limb.lb) * reachMax;
    if (dist > max) dist = max;
    const min = Math.abs(limb.la - limb.lb) * 1.05 + 0.05;
    if (dist < min) dist = min;
    _d.normalize();
    const cos = (limb.la * limb.la + dist * dist - limb.lb * limb.lb) / (2 * limb.la * dist);
    const ca = Math.max(-1, Math.min(1, cos));
    const sa = Math.sqrt(1 - ca * ca);
    _pole.copy(pole).addScaledVector(_d, -pole.dot(_d));
    if (_pole.lengthSq() < 1e-6) _pole.copy(UP);
    _pole.normalize();
    _joint
      .copy(root)
      .addScaledVector(_d, ca * limb.la)
      .addScaledVector(_pole, sa * limb.la);
    this.pos[limb.b].copy(_joint);
    this.pos[limb.c].copy(root).addScaledVector(_d, dist);
    _t.copy(_pole);
    basis(_w.subVectors(_joint, root), _t, _q);
    this.D[limb.a].multiplyQuaternions(_q, limb.restA);
    basis(_w.subVectors(this.pos[limb.c], _joint), _t, _q);
    this.D[limb.b].multiplyQuaternions(_q, limb.restB);
  }

  arm(v, at, wAt, limb, grip, hand, side, out) {
    const chest = this.D[B.Spine2];
    const k = v[F.body];
    // Цель в осях площадки и в осях груди, между ними плавный переход
    _t.set(v[at], v[at + 1], v[at + 2]).multiplyScalar(this.scale);
    out.copy(_t).applyQuaternion(chest);
    out.lerpVectors(_t, out, k).add(_shoulderMid);
    _w.set(side * 0.55, -0.85, -0.55);
    if (k > 0) {
      _z.copy(_w).applyQuaternion(chest);
      _w.lerp(_z, k);
    }
    const pole = this.poleScratch.copy(_w);
    this.solveLimb(limb, out, pole);
    if (grip) {
      _t.set(v[wAt], v[wAt + 1], v[wAt + 2]);
      if (k > 0) {
        _z.copy(_t).applyQuaternion(chest);
        _t.lerp(_z, k);
      }
      _joint.subVectors(this.pos[limb.c], this.pos[limb.b]);
      basis(_t, _joint, _q);
      this.D[hand].multiplyQuaternions(_q, grip);
    } else this.D[hand].copy(this.D[limb.b]);
  }

  leg(v, at, limb, foot, toe, side, out) {
    const k = v[F.body];
    const s = this.scale;
    _t.set(v[at], v[at + 1] + this.ankle / s, v[at + 2]).multiplyScalar(s);
    if (k > 0) {
      // В осях тела ступня отсчитывается от таза
      out.set(v[at], v[at + 1] + this.ankle / s - 0.98, v[at + 2]).multiplyScalar(s);
      out.applyQuaternion(this.D[0]).add(this.pos[0]);
      out.lerpVectors(_t, out, k);
    } else out.copy(_t);
    _w.set(side * 0.28, 0.1, 1);
    _q2.setFromAxisAngle(UP, v[F.hipsRot] * 0.55);
    _w.applyQuaternion(_q2);
    if (k > 0) {
      _z.set(side * 0.2, 0.1, 1).applyQuaternion(this.D[0]);
      _w.lerp(_z, k);
    }
    this.solveLimb(limb, out, this.poleScratch.copy(_w), 0.999);
    const pitch = v[at + 3];
    _qa.setFromEuler(_e.set(pitch, v[F.hipsRot] * 0.6 - side * -0.2, 0, 'YXZ'));
    if (k > 0) {
      _q2.copy(this.D[0]).multiply(_q.setFromEuler(_e.set(pitch, 0, 0)));
      _qa.slerp(_q2, k);
    }
    this.D[foot].copy(_qa);
    this.D[toe].copy(_qa);
    if (k < 0.5 && pitch > 0.15) {
      // Пятка поднята — пальцы остаются на полу
      this.D[toe].multiply(_q.setFromEuler(_e.set(-pitch * 0.8, 0, 0)));
    }
  }

  /**
   * @param v вектор позы (F)
   * @param outRot Float32Array: локальные кватернионы костей подряд
   * @param outHips THREE.Vector3: положение таза в осях его родителя
   */
  solve(v, outRot, outHips) {
    const P = this.rig.restPos;
    const { D, pos } = this;
    const s = this.scale;
    pos[0].set(P[0].x + v[0] * s, P[0].y + v[1] * s, P[0].z + v[2] * s);
    euler(v, F.hipsRot, 1, D[0]);
    for (let i = B.Spine; i <= B.Spine2; i++) {
      this.place(i);
      D[i].copy(D[PARENT[i]]).multiply(euler(v, F.spine, 1 / 3, _q));
    }
    this.place(B.Neck);
    this.place(B.LeftShoulder);
    this.place(B.RightShoulder);
    // Ключицы чуть идут за поднятой рукой
    D[B.LeftShoulder]
      .copy(D[B.Spine2])
      .multiply(_q.setFromEuler(_e.set(0, 0, Math.max(0, v[F.l + 1] + 0.05) * 0.5)));
    D[B.RightShoulder]
      .copy(D[B.Spine2])
      .multiply(_q.setFromEuler(_e.set(0, 0, -Math.max(0, v[F.r + 1] + 0.05) * 0.5)));
    this.place(B.LeftArm);
    this.place(B.RightArm);
    _shoulderMid.lerpVectors(pos[B.LeftArm], pos[B.RightArm], 0.5);
    this.arm(v, F.r, F.rw, this.rArm, this.rGrip, B.RightHand, -1, this.rTarget);
    this.arm(v, F.l, F.lw, this.lArm, this.lGrip, B.LeftHand, 1, this.lTarget);

    // Голова смотрит на соперника, а не туда, куда развёрнута грудь
    _q2.copy(D[B.Spine2]);
    _q.setFromEuler(_e.set(v[F.head + 1], v[F.head], v[F.head + 2], 'YXZ'));
    _qa.copy(D[0]).multiply(_q);
    _q.slerpQuaternions(_q, _qa, v[F.body]);
    D[B.Neck].copy(_q2).slerp(_q, 0.45);
    this.place(B.Head);
    D[B.Head].copy(_q2).slerp(_q, 0.9);

    this.place(B.LeftUpLeg);
    this.place(B.RightUpLeg);
    this.leg(v, F.rf, this.rLeg, B.RightFoot, B.RightToeBase, -1, this.rTarget);
    this.leg(v, F.lf, this.lLeg, B.LeftFoot, B.LeftToeBase, 1, this.lTarget);

    for (let i = 0; i < BONES.length; i++) {
      if (!this.rig.bones[i]) continue;
      const p = PARENT[i];
      this.canon
        .copy(p < 0 ? ID : D[p])
        .invert()
        .multiply(D[i]);
      this.rig.toLocal(i, this.canon, _q);
      const o = i * 4;
      outRot[o] = _q.x;
      outRot[o + 1] = _q.y;
      outRot[o + 2] = _q.z;
      outRot[o + 3] = _q.w;
    }
    outHips.copy(pos[0]).applyMatrix4(this.rig.hipsParentInv);
  }
}
PoseSolver.prototype.poleScratch = new THREE.Vector3();
PoseSolver.prototype.rTarget = new THREE.Vector3();
PoseSolver.prototype.lTarget = new THREE.Vector3();
