/**
 * Опора тела: чтобы носок, колено или спина не уходили в пол. Клипы записаны на скелете без толщины,
 * а у бойцов ботинки и броня разные. Для каждой кости заранее берём самые выступающие вершины
 * и на кадре смотрим только их: пара сотен умножений вместо всей сетки.
 */
import * as THREE from 'three';

/** Направления, по которым ищем выступы: грани, рёбра и углы куба. */
const DIRS = [];
for (let x = -1; x <= 1; x++)
  for (let y = -1; y <= 1; y++)
    for (let z = -1; z <= 1; z++)
      if (x || y || z) DIRS.push([x, y, z].map((v) => v / Math.hypot(x, y, z)));

/** Доля кости, с которой вершина считается жёсткой. */
const RIGID = 0.75;
/** Кисти держат оружие и до пола не достают, пальцы только удорожили бы счёт. */
const SKIP = /Hand/;

const _v = new THREE.Vector3();

function cornersOf(geometry) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  return Array.from(
    { length: 8 },
    (_, i) =>
      new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z),
  );
}

function grow(box, p) {
  box.left = Math.min(box.left, p.x);
  box.right = Math.max(box.right, p.x);
  box.top = Math.max(box.top, p.y);
}

export class Footing {
  /**
   * @param root модель бойца; тело — её SkinnedMesh
   * @param thigh то же, что RIGID, для бёдер: у кого за ними идут лепестки юбки, тому нужно больше,
   *   иначе боец на колене опирается на лепесток и висит над полом
   */
  constructor(root, thigh = RIGID) {
    this.thigh = thigh;
    /** [{ bone, pts }]: точки в осях кости подряд, по три числа. */
    this.sets = [];
    /** Оружие и всё, что висит на костях отдельными сетками: хватает углов коробки. */
    this.weapons = [];
    root.traverse((o) => {
      if (o.isSkinnedMesh) this.collect(o);
      else if (o.isMesh) this.weapons.push({ mesh: o, corners: cornersOf(o.geometry) });
    });
  }

  collect(mesh) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const { bones, boneInverses } = mesh.skeleton;
    const best = bones.map((b) =>
      SKIP.test(b.name) ? null : new Float32Array(DIRS.length).fill(-9),
    );
    const pts = bones.map(() => new Float32Array(DIRS.length * 3));
    const toBone = boneInverses.map((m) =>
      new THREE.Matrix4().multiplyMatrices(m, mesh.bindMatrix),
    );
    const rigid = bones.map((b) => (/UpLeg$/.test(b.name) ? this.thigh : RIGID));
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      let k = 0;
      for (let j = 1; j < 4; j++)
        if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, k)) k = j;
      const b = skinIndex.getComponent(i, k);
      const top = best[b];
      // Вершины на стыке костей и полы одежды гнутся: жёстко за одной костью они увели бы низ под пол
      if (!top || skinWeight.getComponent(i, k) < rigid[b]) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(toBone[b]);
      for (let d = 0; d < DIRS.length; d++) {
        const D = DIRS[d];
        const s = v.x * D[0] + v.y * D[1] + v.z * D[2];
        if (s <= top[d]) continue;
        top[d] = s;
        v.toArray(pts[b], d * 3);
      }
    }
    bones.forEach((bone, i) => {
      if (best[i] && best[i][0] > -9) this.sets.push({ bone, pts: pts[i] });
    });
  }

  /**
   * Раздвигает рамку { left, right, top } так, чтобы в неё вошло тело в нынешней позе.
   * @param look (точка) → меняет её на то, что видит камера; без него рамка в осях сцены
   */
  extend(box, look = (p) => p) {
    this.sets.forEach(({ bone, pts }) => {
      for (let p = 0; p < pts.length; p += 3) {
        grow(box, look(_v.fromArray(pts, p).applyMatrix4(bone.matrixWorld)));
      }
    });
    this.weapons.forEach(({ mesh, corners }) =>
      corners.forEach((c) => grow(box, look(_v.copy(c).applyMatrix4(mesh.matrixWorld)))),
    );
  }

  /** Самая низкая точка тела в мире, метры. Матрицы костей уже посчитаны. */
  lowest() {
    let low = Infinity;
    for (let i = 0; i < this.sets.length; i++) {
      const { bone, pts } = this.sets[i];
      const m = bone.matrixWorld.elements;
      for (let p = 0; p < pts.length; p += 3) {
        const y = m[1] * pts[p] + m[5] * pts[p + 1] + m[9] * pts[p + 2] + m[13];
        if (y < low) low = y;
      }
    }
    return low;
  }
}
