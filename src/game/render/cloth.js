/**
 * Ткань бойца: шарфы, кушаки и плащи одной геометрией. Верхний ряд каждого полотна
 * приколот к кости, остальное — интегрирование Верле со сферами тела.
 * Основа решателя: Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT.
 */
import * as THREE from 'three';
import { patchRim } from './materials.js';

const STEP = 1 / 60;
const FLOOR = 0.02;
const _m = new THREE.Matrix4();

export class ClothSet {
  /**
   * @param specs полотна из fighterLooks
   * @param anchorOf (spec) → { bone, rest, inv } из clothAnchor или null, тогда полотна не будет
   */
  constructor(specs, anchorOf, uniforms) {
    this.strips = [];
    let n = 0;
    const idx = [];
    const col = [];
    const uv = [];
    const color = new THREE.Color();
    specs.forEach((s) => {
      const a = anchorOf(s);
      if (!a) return;
      const base = n;
      const sx = new Float32Array(s.rows);
      for (let j = 0; j < s.rows; j++) {
        const t = j / (s.rows - 1);
        sx[j] = (s.w * (1 + (s.taper - 1) * t)) / (s.cols - 1);
        for (let i = 0; i < s.cols; i++) {
          color.set(s.color).multiplyScalar(0.8 + 0.45 * t);
          col.push(color.r, color.g, color.b);
          uv.push(i / (s.cols - 1), t);
          if (i < s.cols - 1 && j < s.rows - 1) {
            const v = base + j * s.cols + i;
            idx.push(v, v + s.cols, v + 1, v + 1, v + s.cols, v + s.cols + 1);
          }
        }
      }
      n += s.cols * s.rows;
      // Точки крепления в осях кости: поза T уже учтена, дальше едут вместе с ней
      const pins = Array.from({ length: s.cols }, (_, i) =>
        new THREE.Vector3(
          s.at[0] + (i / (s.cols - 1) - 0.5) * s.w * (s.bone === 'Neck' ? 0.6 : 1),
          s.at[1],
          s.at[2],
        )
          .add(a.rest)
          .applyMatrix4(a.inv),
      );
      // Куда у этой кости «назад»: ткань не должна проскочить сквозь тело вперёд
      const back = new THREE.Vector3(0, 0, -1).transformDirection(a.inv);
      this.strips.push({ s, back, base, sx, sy: s.h / (s.rows - 1), pins, bone: a.bone });
    });
    this.count = n;
    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.nor = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aNor = new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('normal', this.aNor);
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    patchRim(mat, uniforms, 0.9);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.iterations = 3;
    this.acc = 0;
    this.ready = false;
    this.spheres = [];
  }

  reset() {
    this.ready = false;
  }

  /** spheres: [{ c: Vector3, r }] в мире; back — куда откинута ткань (−1 или 1 по X). */
  update(dt, time, back, wind) {
    if (!this.count) return;
    this.pin();
    if (!this.ready) {
      this.hang(back);
      this.ready = true;
      this.normals();
      return;
    }
    this.acc = Math.min(this.acc + dt, STEP * 2);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.integrate(time, back, wind);
      this.pin();
      for (let it = 0; it < this.iterations; it++) this.relax();
    }
    this.normals();
    this.aPos.needsUpdate = true;
    this.aNor.needsUpdate = true;
  }

  pin() {
    const P = this.pos;
    this.strips.forEach((st) => {
      const m = st.bone.matrixWorld.elements;
      for (let i = 0; i < st.pins.length; i++) {
        const p = st.pins[i];
        const k = (st.base + i) * 3;
        P[k] = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
        P[k + 1] = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
        P[k + 2] = m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14];
        this.prev[k] = P[k];
        this.prev[k + 1] = P[k + 1];
        this.prev[k + 2] = P[k + 2];
      }
    });
  }

  hang(back) {
    const P = this.pos;
    this.strips.forEach((st) => {
      const { cols, rows } = st.s;
      for (let j = 1; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const k = (st.base + j * cols + i) * 3;
          const a = (st.base + i) * 3;
          P[k] = P[a] + back * j * st.sy * 0.35;
          P[k + 1] = Math.max(FLOOR, P[a + 1] - j * st.sy * 0.93);
          P[k + 2] = P[a + 2];
        }
      }
    });
    this.prev.set(P);
  }

  integrate(time, back, wind) {
    const P = this.pos;
    const Q = this.prev;
    const dt2 = STEP * STEP;
    this.strips.forEach((st, n) => {
      const { cols, rows } = st.s;
      const w = (st.s.wind || 1) * wind;
      for (let j = 1; j < rows; j++) {
        const t = j / rows;
        for (let i = 0; i < cols; i++) {
          const k = (st.base + j * cols + i) * 3;
          const gust =
            0.55 +
            0.45 * Math.sin(time * 2.7 + j * 0.5 + i * 0.7 + n * 1.9) * Math.sin(time * 1.3 + n);
          const ax = back * (5.2 * st.s.back + 3.4 * w * gust * t);
          const ay = -9.8 + w * gust * t * 2.6 * st.s.back;
          const az = Math.sin(time * 3.1 + j * 0.7 + n * 2.3) * 2.4 * w * t;
          for (let a = 0; a < 3; a++) {
            const x = P[k + a];
            P[k + a] = x + (x - Q[k + a]) * 0.975 + (a === 0 ? ax : a === 1 ? ay : az) * dt2;
            Q[k + a] = x;
          }
        }
      }
    });
  }

  relax() {
    const P = this.pos;
    for (let n = 0; n < this.strips.length; n++) {
      const st = this.strips[n];
      const { cols, rows } = st.s;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const a = st.base + j * cols + i;
          if (i < cols - 1 && j > 0) this.link(a, a + 1, st.sx[j], 0.5, 0.5);
          if (j < rows - 1) this.link(a, a + cols, st.sy, j ? 0.5 : 0, j ? 0.5 : 1);
          if (j < rows - 2) this.link(a, a + cols * 2, st.sy * 2, j ? 0.2 : 0, j ? 0.2 : 0.4);
        }
      }
      const m = st.bone.matrixWorld.elements;
      const { back } = st;
      let nx = m[0] * back.x + m[4] * back.y + m[8] * back.z;
      let nz = m[2] * back.x + m[6] * back.y + m[10] * back.z;
      // Только по горизонтали: у согнутой спины наклонная плоскость задирала бы плащ на голову
      const nl = Math.sqrt(nx * nx + nz * nz);
      const upright = nl > 0.45;
      nx /= nl || 1;
      nz /= nl || 1;
      const o = (st.base + (cols >> 1)) * 3;
      for (let v = st.base + cols; upright && v < st.base + cols * rows; v++) {
        const k = v * 3;
        const d = (P[k] - P[o]) * nx + (P[k + 2] - P[o + 2]) * nz;
        if (d < -0.03) {
          const q = (-0.03 - d) * 0.6;
          P[k] += nx * q;
          P[k + 2] += nz * q;
        }
      }
      for (let c = 0; c < this.spheres.length; c++) {
        const s = this.spheres[c];
        const r2 = s.r * s.r;
        for (let v = st.base + cols; v < st.base + cols * rows; v++) {
          const k = v * 3;
          const dx = P[k] - s.c.x;
          const dy = P[k + 1] - s.c.y;
          const dz = P[k + 2] - s.c.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < r2 && d2 > 1e-8) {
            const q = s.r / Math.sqrt(d2);
            P[k] = s.c.x + dx * q;
            P[k + 1] = s.c.y + dy * q;
            P[k + 2] = s.c.z + dz * q;
          }
          if (P[k + 1] < FLOOR) P[k + 1] = FLOOR;
        }
      }
    }
  }

  link(a, b, rest, ka, kb) {
    const P = this.pos;
    const ia = a * 3;
    const ib = b * 3;
    const dx = P[ib] - P[ia];
    const dy = P[ib + 1] - P[ia + 1];
    const dz = P[ib + 2] - P[ia + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    const k = (d - rest) / d;
    P[ia] += dx * k * ka;
    P[ia + 1] += dy * k * ka;
    P[ia + 2] += dz * k * ka;
    P[ib] -= dx * k * kb;
    P[ib + 1] -= dy * k * kb;
    P[ib + 2] -= dz * k * kb;
  }

  /** Нормали по соседям сетки: дешевле общего пересчёта и без мусора. */
  normals() {
    const P = this.pos;
    const N = this.nor;
    for (let n = 0; n < this.strips.length; n++) {
      const st = this.strips[n];
      const { cols, rows } = st.s;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const k = (st.base + j * cols + i) * 3;
          const l = (st.base + j * cols + Math.max(0, i - 1)) * 3;
          const r = (st.base + j * cols + Math.min(cols - 1, i + 1)) * 3;
          const u = (st.base + Math.max(0, j - 1) * cols + i) * 3;
          const d = (st.base + Math.min(rows - 1, j + 1) * cols + i) * 3;
          const ax = P[r] - P[l];
          const ay = P[r + 1] - P[l + 1];
          const az = P[r + 2] - P[l + 2];
          const bx = P[d] - P[u];
          const by = P[d + 1] - P[u + 1];
          const bz = P[d + 2] - P[u + 2];
          const x = by * az - bz * ay;
          const y = bz * ax - bx * az;
          const z = bx * ay - by * ax;
          const q = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
          N[k] = x * q;
          N[k + 1] = y * q;
          N[k + 2] = z * q;
        }
      }
    }
  }
}

/**
 * Узел крепления (кость или пустышка из GLB) и перевод точки из осей модели в позе T в его оси.
 * Вызывать, пока модель стоит в позе T.
 */
export function clothAnchor(rig, bone) {
  if (!bone) return null;
  const rest = _m.copy(rig.root.matrixWorld).invert().multiply(bone.matrixWorld).clone();
  return { bone, rest: new THREE.Vector3().setFromMatrixPosition(rest), inv: rest.invert() };
}
