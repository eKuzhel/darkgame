import * as THREE from 'three';

/** Кости Mixamo без префикса. Порядок фиксирован: по нему лежат данные в буферах позы. */
export const BONES = [
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'LeftToeBase',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'RightToeBase',
];
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
export const PARENT = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20];

const cleanName = (n) => n.replace(/^mixamorig[:_]?/i, '');
const FINGER = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)([1-4])$/;

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();

/**
 * Скелет бойца в позе T и всё, что нужно, чтобы ставить его в позу.
 * Канонический поворот — отличие от позы T в осях модели, поэтому одна и та же поза
 * одинаково ложится и на запасного бойца, и на скелет из Blender с любыми осями костей.
 */
export class Rig {
  /** @param root корень модели в позе T, стоит в нуле без родителя */
  constructor(root) {
    root.updateMatrixWorld(true);
    const inv = _m2.copy(root.matrixWorld).invert().clone();
    this.root = root;
    this.bones = new Array(BONES.length).fill(null);
    /** Все кости по чистому имени: на них ложатся дорожки клипов. */
    this.byName = new Map();
    root.traverse((o) => {
      if (!o.isBone && !BONES.includes(cleanName(o.name))) return;
      const name = cleanName(o.name);
      if (!this.byName.has(name)) this.byName.set(name, o);
      const i = B[name];
      if (i !== undefined && !this.bones[i]) this.bones[i] = o;
    });
    this.missing = BONES.filter((n, i) => !this.bones[i] && !/Toe/.test(n));
    const n = BONES.length;
    this.restPos = Array.from({ length: n }, () => new THREE.Vector3());
    this.restRot = Array.from({ length: n }, () => new THREE.Quaternion());
    this.parentInv = Array.from({ length: n }, () => new THREE.Quaternion());
    this.hipsParentInv = new THREE.Matrix4();
    this.bones.forEach((b, i) => {
      if (!b) return;
      _m.multiplyMatrices(inv, b.matrixWorld).decompose(this.restPos[i], this.restRot[i], _s);
      _m.multiplyMatrices(inv, b.parent.matrixWorld);
      if (i === 0) this.hipsParentInv.copy(_m).invert();
      _m.decompose(_p, _q, _s);
      this.parentInv[i].copy(_q).invert();
    });
    /** Все кости, которыми управляет анимация: сначала канонические, потом остальные. */
    this.all = this.bones.slice();
    this.byName.forEach((b) => {
      if (!this.all.includes(b)) this.all.push(b);
    });
    const rotOf = (o) => {
      _m.multiplyMatrices(inv, o.matrixWorld).decompose(_p, _q, _s);
      return _q.clone();
    };
    this.allRest = this.all.map((b) => (b ? rotOf(b) : null));
    this.allParentInv = this.all.map((b) => (b ? rotOf(b.parent).invert() : null));
    // Поза покоя для костей, о которых собранные в коде позы не знают; пальцы сжаты в кулак
    this.idleLocal = new Float32Array(this.all.length * 4);
    this.all.forEach((b, i) => {
      if (!b) return;
      _q.copy(b.quaternion);
      const f = cleanName(b.name).match(FINGER);
      if (f) this.curl(b, inv, f[1] === 'Right' ? 1 : -1, f[2] === 'Thumb');
      _q.toArray(this.idleLocal, i * 4);
    });
    this.height = this.restPos[B.Head].y || 1.6;
  }

  /** Канонический локальный поворот → поворот кости в её собственных осях. */
  toLocal(i, canon, out) {
    return out.copy(this.parentInv[i]).multiply(canon).multiply(this.restRot[i]);
  }

  /** Палец в кулак: результат остаётся в `_q`. */
  curl(bone, inv, sign, thumb) {
    _m.multiplyMatrices(inv, bone.matrixWorld).decompose(_p, _q, _s);
    const rest = _q.clone();
    _m.multiplyMatrices(inv, bone.parent.matrixWorld).decompose(_p, _q, _s);
    const curl = new THREE.Quaternion().setFromAxisAngle(
      thumb ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1),
      sign * (thumb ? 0.5 : 1.25),
    );
    _q.invert().multiply(curl).multiply(rest);
  }
}
