/**
 * След оружия: лента между рукоятью и остриём за последние кадры, гаснет к хвосту.
 * По мотивам Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT; хранение кадров кольцом,
 * сглаживание дуги и рваный край свои.
 */
import * as THREE from 'three';
import { GLOW } from '../materials.js';

const N = 14;
const SUB = 6;
const ROWS = (N - 1) * SUB + 1;

const catmull = (a, b, c, d, t) =>
  0.5 *
  (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

export class Trail {
  constructor(color, core, noise) {
    this.hist = new Float32Array(N * 7);
    this.n = 0;
    this.pos = new Float32Array(ROWS * 2 * 3);
    this.info = new Float32Array(ROWS * 2 * 2);
    const idx = [];
    for (let i = 0; i < ROWS - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aInfo = new THREE.BufferAttribute(this.info, 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('aInfo', this.aInfo);
    geo.setIndex(idx);
    this.uniforms = {
      uBody: { value: new THREE.Color(color) },
      uCore: { value: new THREE.Color(core) },
      uK: { value: 1 },
      uFade: { value: 1 },
      uNoise: { value: noise },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec2 aInfo;
        varying vec2 vI;
        void main() {
          vI = aInfo;
          gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uBody;
        uniform vec3 uCore;
        uniform float uK;
        uniform float uFade;
        uniform sampler2D uNoise;
        varying vec2 vI;
        void main() {
          // Ярче у режущей кромки, к рукояти пропадает; хвост рвётся шумом
          // Сглаживание краёв выносит значения чуть за 0..1, а степень от минуса — это NaN
          float edge = clamp(vI.y, 0.0, 1.0);
          float n = texture2D(uNoise, vec2(vI.x * 0.7, edge * 0.35)).g;
          float tail = smoothstep(0.0, 0.55, vI.x - (1.0 - edge) * 0.12 - n * 0.22);
          float body = pow(edge, 2.6) * tail;
          float hot = smoothstep(0.86, 0.95, edge) * tail * vI.x;
          vec3 c = uBody * body * (0.55 + 0.9 * vI.x) * 1.5 + uCore * hot * 2.6;
          // Снаружи лента тает, а не обрывается по линейке: остриё бывает дальше самого оружия
          c *= (1.0 - smoothstep(0.95, 1.0, edge)) * uFade;
          gl_FragColor = vec4(c * uK, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      ...GLOW,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
    this.emitting = false;
    this.life = 0.13;
  }

  update(dt, base, tip) {
    const H = this.hist;
    for (let i = 0; i < this.n; i++) H[i * 7 + 6] += dt;
    while (this.n && H[(this.n - 1) * 7 + 6] > this.life) this.n--;
    // Замерший клинок новых точек не добавляет: одинаковые кадры схлопнули бы дугу
    const dx = H[3] - tip.x;
    const dy = H[4] - tip.y;
    const dz = H[5] - tip.z;
    if (this.emitting && (!this.n || dx * dx + dy * dy + dz * dz > 4e-4)) {
      // Оружие перескочило почти на полный оборот или вместе с бойцом: дугу не угадать, рвём след
      if (this.n) {
        const ax = H[3] - H[0];
        const ay = H[4] - H[1];
        const az = H[5] - H[2];
        const bx = tip.x - base.x;
        const by = tip.y - base.y;
        const bz = tip.z - base.z;
        const c =
          (ax * bx + ay * by + az * bz) / (Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz) || 1);
        const jump = Math.hypot(base.x - H[0], base.y - H[1], base.z - H[2]);
        if (c < -0.86 || jump > 0.8) this.n = 0;
      }
      H.copyWithin(7, 0, (N - 1) * 7);
      H[0] = base.x;
      H[1] = base.y;
      H[2] = base.z;
      H[3] = tip.x;
      H[4] = tip.y;
      H[5] = tip.z;
      H[6] = 0;
      this.n = Math.min(N, this.n + 1);
    }
    this.mesh.visible = this.n > 2;
    if (!this.mesh.visible) return;
    const last = this.n - 1;
    // Клинок замер (стоп-кадр, конец взмаха): остаток следа гаснет целиком, иначе у острия
    // висел бы яркий обрубок. Короткий след тоже бледнее, поэтому пропадает без скачка
    const rest = Math.max(0, 1 - H[6] / this.life);
    this.uniforms.uFade.value = rest * rest * Math.min(1, (last - 1) / 3);
    for (let r = 0; r < ROWS; r++) {
      const f = Math.min(r / SUB, last);
      const i = Math.min(Math.floor(f), Math.max(0, last - 1));
      const t = f - i;
      const i0 = Math.max(0, i - 1) * 7;
      const i1 = i * 7;
      const i2 = Math.min(last, i + 1) * 7;
      const i3 = Math.min(last, i + 2) * 7;
      for (let a = 0; a < 3; a++) {
        this.pos[r * 6 + a] = catmull(H[i0 + a], H[i1 + a], H[i2 + a], H[i3 + a], t);
      }
      this.swing(r * 6, i0, i1, i2, i3, t);
      const age = H[i1 + 6] + (H[i2 + 6] - H[i1 + 6]) * t;
      // Свежий конец тоже тает: оружие уже ушло, и ровный срез ленты висел бы в воздухе
      const head = Math.min(1, 0.2 + f / 1.5);
      const k = Math.max(0, 1 - age / this.life) * (1 - f / Math.max(1, last)) * head;
      this.info[r * 4] = k;
      this.info[r * 4 + 1] = 0;
      this.info[r * 4 + 2] = k;
      this.info[r * 4 + 3] = 1;
    }
    this.aPos.needsUpdate = true;
    this.aInfo.needsUpdate = true;
  }

  /**
   * Остриё ведём по дуге вокруг рукояти: за один тик клинок проходит до полукруга,
   * и прямая между двумя кадрами срезала бы взмах.
   */
  swing(o, i0, i1, i2, i3, t) {
    const H = this.hist;
    let dot = 0;
    let la = 0;
    let lb = 0;
    for (let a = 0; a < 3; a++) {
      const p = H[i1 + 3 + a] - H[i1 + a];
      const q = H[i2 + 3 + a] - H[i2 + a];
      dot += p * q;
      la += p * p;
      lb += q * q;
    }
    la = Math.sqrt(la) || 1e-4;
    lb = Math.sqrt(lb) || 1e-4;
    const ang = Math.acos(Math.max(-1, Math.min(1, dot / (la * lb))));
    if (ang < 0.35 || ang > 2.9) {
      for (let a = 3; a < 6; a++)
        this.pos[o + a] = catmull(H[i0 + a], H[i1 + a], H[i2 + a], H[i3 + a], t);
      return;
    }
    const s = 1 / Math.sin(ang);
    const len = la + (lb - la) * t;
    const ka = (Math.sin((1 - t) * ang) * s * len) / la;
    const kb = (Math.sin(t * ang) * s * len) / lb;
    for (let a = 0; a < 3; a++) {
      this.pos[o + 3 + a] =
        this.pos[o + a] + (H[i1 + 3 + a] - H[i1 + a]) * ka + (H[i2 + 3 + a] - H[i2 + a]) * kb;
    }
  }

  clear() {
    this.n = 0;
    this.emitting = false;
    this.mesh.visible = false;
  }
}
