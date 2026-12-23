import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _c = new THREE.Color();

/**
 * Собирает из кусков одну геометрию со скелетными весами: цвет, шероховатость, металл и
 * свечение лежат в вершинах, поэтому весь боец рисуется одним вызовом.
 */
export class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.mat = [];
    this.si = [];
    this.sw = [];
    this.idx = [];
  }

  get count() {
    return this.pos.length / 3;
  }

  /** zone: { color, rough, metal, glow } */
  vertex(p, n, zone, weights) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    _c.set(zone.color);
    this.col.push(_c.r, _c.g, _c.b);
    this.mat.push(zone.rough ?? 0.6, zone.metal ?? 0, zone.glow ?? 0);
    for (let i = 0; i < 4; i++) {
      this.si.push(weights[i]?.[0] ?? 0);
      this.sw.push(weights[i]?.[1] ?? 0);
    }
  }

  /**
   * Труба по кольцам. Кольцо: { c: центр, u, v: полуоси-векторы, w: веса, z: зона, sq: угловатость }.
   */
  loft(rings, segs = 14, capStart = true, capEnd = true) {
    const base = this.count;
    const P = [];
    rings.forEach((r) => {
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        let c = Math.cos(a);
        let q = Math.sin(a);
        if (r.sq) {
          const e = 1 - r.sq * 0.5;
          c = Math.sign(c) * Math.abs(c) ** e;
          q = Math.sign(q) * Math.abs(q) ** e;
        }
        P.push(new THREE.Vector3().copy(r.c).addScaledVector(r.u, c).addScaledVector(r.v, q));
      }
    });
    const N = P.map(() => new THREE.Vector3());
    const tri = [];
    for (let j = 0; j < rings.length - 1; j++) {
      for (let s = 0; s < segs; s++) {
        const a = j * segs + s;
        const b = j * segs + ((s + 1) % segs);
        tri.push(a, b, a + segs, b, b + segs, a + segs);
      }
    }
    if (capStart) for (let s = 1; s < segs - 1; s++) tri.push(0, s + 1, s);
    const e = (rings.length - 1) * segs;
    if (capEnd) for (let s = 1; s < segs - 1; s++) tri.push(e, e + s, e + s + 1);
    // Наружу или внутрь смотрят треугольники, зависит от направления осей: проверяем по объёму
    let vol = 0;
    for (let i = 0; i < tri.length; i += 3) {
      vol += P[tri[i]].dot(_v.crossVectors(P[tri[i + 1]], P[tri[i + 2]]));
    }
    for (let i = 0; i < tri.length; i += 3) {
      if (vol < 0) {
        const t = tri[i + 1];
        tri[i + 1] = tri[i + 2];
        tri[i + 2] = t;
      }
      const [a, b, c] = [P[tri[i]], P[tri[i + 1]], P[tri[i + 2]]];
      _n.subVectors(b, a).cross(_v.subVectors(c, a));
      N[tri[i]].add(_n);
      N[tri[i + 1]].add(_n);
      N[tri[i + 2]].add(_n);
    }
    rings.forEach((r, j) => {
      for (let s = 0; s < segs; s++) {
        const i = j * segs + s;
        this.vertex(P[i], N[i].normalize(), r.z, r.w);
      }
    });
    tri.forEach((i) => this.idx.push(base + i));
    return this;
  }

  /**
   * Бронепластина по поверхности: surf(s, q, lift) → точка, s и q от 0 до 1.
   * По краю идёт объёмный кант, под ним пластина чуть загибается внутрь.
   */
  plate(surf, bone, zone, trimZone, { ns = 6, nq = 10, lift = 0.013, trim = 0.0055 } = {}) {
    const base = this.count;
    const w = [[bone, 1]];
    const at = (j, i) => {
      const s = Math.min(1, Math.max(0, (j - 1) / ns));
      const q = Math.min(1, Math.max(0, (i - 1) / nq));
      const skirt = j < 1 || i < 1 || j > ns + 1 || i > nq + 1;
      return surf(s, q, skirt ? -0.004 : lift);
    };
    const rows = ns + 3;
    const cols = nq + 3;
    const P = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) P.push(at(j, i));
    const N = P.map(() => new THREE.Vector3());
    const mid = surf(0.5, 0.5, lift);
    const out = new THREE.Vector3().subVectors(surf(0.5, 0.5, lift + 0.05), mid);
    const tri = [];
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = j * cols + i;
        tri.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
    const c = (Math.floor(rows / 2) * cols + Math.floor(cols / 2)) | 0;
    _n.subVectors(P[c + 1], P[c]).cross(_v.subVectors(P[c + cols], P[c]));
    const flip = _n.dot(out) < 0;
    for (let i = 0; i < tri.length; i += 3) {
      if (flip) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
      _n.subVectors(P[tri[i + 1]], P[tri[i]]).cross(_v.subVectors(P[tri[i + 2]], P[tri[i]]));
      // Загиб не участвует в нормалях лицевой стороны: край остаётся чётким
      const inner = [0, 1, 2].every((k) => {
        const v = tri[i + k];
        const r = Math.floor(v / cols);
        const q = v % cols;
        return r > 0 && q > 0 && r < rows - 1 && q < cols - 1;
      });
      [0, 1, 2].forEach((k) => N[tri[i + k]].addScaledVector(_n, inner ? 1 : 0.02));
    }
    P.forEach((v, i) => this.vertex(v, N[i].normalize(), zone, w));
    tri.forEach((i) => this.idx.push(base + i));
    if (!trimZone) return this;

    const loop = [];
    for (let i = 0; i < nq; i++) loop.push([0, i / nq]);
    for (let j = 0; j < ns; j++) loop.push([j / ns, 1]);
    for (let i = nq; i > 0; i--) loop.push([1, i / nq]);
    for (let j = ns; j > 0; j--) loop.push([j / ns, 0]);
    const line = loop.map(([s, q]) => surf(s, q, lift));
    const rings = [];
    for (let k = 0; k <= line.length; k++) {
      const [s, q] = loop[k % loop.length];
      const p = line[k % line.length];
      const up = surf(s, q, lift + 0.02)
        .sub(p)
        .normalize();
      const dir = new THREE.Vector3()
        .subVectors(line[(k + 1) % line.length], line[(k - 1 + line.length) % line.length])
        .normalize();
      const side = new THREE.Vector3().crossVectors(dir, up).normalize();
      rings.push({
        c: p,
        u: up.multiplyScalar(trim),
        v: side.multiplyScalar(trim * 1.35),
        w,
        z: trimZone,
      });
    }
    return this.loft(rings, 6, false, false);
  }

  /** Готовая геометрия, жёстко прикреплённая к кости. */
  add(geo, matrix, zone, bone) {
    const base = this.count;
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    _nm.getNormalMatrix(matrix);
    const w = [[bone, 1]];
    for (let i = 0; i < p.count; i++) {
      this.vertex(
        _v.fromBufferAttribute(p, i).applyMatrix4(matrix),
        _n.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize(),
        zone,
        w,
      );
    }
    const flip = matrix.determinant() < 0;
    const at = geo.index ? (i) => geo.index.getX(i) : (i) => i;
    const total = geo.index ? geo.index.count : p.count;
    for (let i = 0; i < total; i += 3) {
      this.idx.push(base + at(i), base + at(i + (flip ? 2 : 1)), base + at(i + (flip ? 1 : 2)));
    }
    geo.dispose();
    return this;
  }

  build(skinned = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 3));
    if (skinned) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    }
    g.setIndex(this.idx);
    return g;
  }
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();

/** Матрица из позиции, углов в радианах и масштаба. */
export function mat4(x, y, z, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    _q.setFromEuler(_e.set(rx, ry, rz)),
    _s.set(sx, sy, sz),
  );
}

/** Матрица, ставящая вытянутую вдоль Y фигуру из точки a в точку b. */
export function between(a, b, width) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return new THREE.Matrix4().compose(
    new THREE.Vector3().lerpVectors(a, b, 0.5),
    _q,
    new THREE.Vector3(width, len, width),
  );
}

/**
 * Для шейдера: вершинные шероховатость, металл и свечение, плюс рисунок поверхности.
 * Рисунок считается в координатах позы T, поэтому едет вместе с телом.
 */
export function vertexMaterialPatch(sh) {
  sh.vertexShader = sh.vertexShader
    .replace(
      '#include <common>',
      '#include <common>\nattribute vec3 aMat;\nvarying vec3 vMat;\nvarying vec3 vBind;',
    )
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvBind = position;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vMat;\nvarying vec3 vBind;')
    .replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
      // Комбинезон — плотное плетение, броня — матовый металл с мелкими царапинами
      float dgCloth = smoothstep(0.5, 0.56, vMat.x) * step(vMat.z, 0.01);
      float dgFade = 1.0 - smoothstep(0.0008, 0.0035, fwidth(vBind.y));
      vec2 dgW = vec2(vBind.x + vBind.z, vBind.y) * 190.0;
      float dgWeave = sin(dgW.x + dgW.y) * sin(dgW.x - dgW.y);
      diffuseColor.rgb *= 1.0 + dgCloth * dgFade * 0.28 * dgWeave;
      float dgScr = sin(vBind.y * 610.0 + sin(vBind.x * 37.0) * 5.0) * sin(vBind.y * 143.0 + vBind.x * 61.0 + vBind.z * 83.0);
      dgScr = smoothstep(0.55, 1.0, dgScr) * (1.0 - dgCloth) * dgFade;`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      'float roughnessFactor = clamp(vMat.x + dgScr * 0.16 - dgCloth * dgFade * 0.12 * dgWeave, 0.06, 1.0);',
    )
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
    .replace(
      '#include <emissivemap_fragment>',
      'totalEmissiveRadiance += vColor.rgb * vMat.z;\n#include <emissivemap_fragment>',
    );
}
vertexMaterialPatch.key = 'vm2';
