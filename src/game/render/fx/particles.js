/**
 * Частицы, вытянутые по скорости: искры, угли, капли, пыль. Считаются на процессоре,
 * рисуются одной пачкой прямоугольников.
 * По мотивам Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT.
 */
import * as THREE from 'three';
import { GLOW } from '../materials.js';
import { rng } from '../util.js';

const VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec4 iCol;
attribute vec2 iSize;
varying vec2 vC;
varying vec4 vCol;
varying float vSeed;
void main() {
  vec4 vp = viewMatrix * vec4(iPos, 1.0);
  vec3 vv = (viewMatrix * vec4(iVel, 0.0)).xyz;
  vec2 ax = vv.xy;
  float sp = length(ax);
  ax = sp > 1e-4 ? ax / sp : vec2(0.0, 1.0);
  vec2 side = vec2(ax.y, -ax.x);
  float len = iSize.x * SHORT + sp * iSize.y;
  vec2 c = position.xy;
  vp.xy += ax * c.y * len + side * c.x * iSize.x;
  vC = c;
  vCol = iCol;
  vSeed = fract(iSize.x * 971.7 + iSize.y * 313.3);
  gl_Position = projectionMatrix * vp;
}`;

const FRAG = {
  add: /* glsl */ `
uniform float uGain;
varying vec2 vC;
varying vec4 vCol;
void main() {
  float w = 1.0 - abs(vC.x);
  float l = smoothstep(-1.0, -0.2, vC.y) * (1.0 - smoothstep(0.0, 0.25, vC.y));
  gl_FragColor = vec4(vCol.rgb * w * w * l * vCol.a * uGain, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  // Капли сока: плотные, с бликом
  drop: /* glsl */ `
varying vec2 vC;
varying vec4 vCol;
void main() {
  vec2 q = vec2(vC.x, (vC.y + 0.375) * 1.6);
  float d = dot(q, q);
  if (d > 1.0) discard;
  float lit = 0.45 + 0.75 * (1.0 - d) + 1.6 * smoothstep(0.2, 0.0, length(q - vec2(-0.25, 0.35)));
  gl_FragColor = vec4(vCol.rgb * lit, vCol.a * smoothstep(1.0, 0.75, d));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  // Клуб пыли или пара с рваным краем
  puff: /* glsl */ `
uniform sampler2D uNoise;
varying vec2 vC;
varying vec4 vCol;
varying float vSeed;
void main() {
  vec2 q = vec2(vC.x, (vC.y + 0.375) * 1.6);
  float d = length(q);
  float n = texture2D(uNoise, q * 0.16 + vSeed).r * 0.6 + texture2D(uNoise, q * 0.38 - vSeed).g * 0.4;
  float a = smoothstep(1.0, 0.15, d + (n - 0.5) * 1.1) * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol.rgb * (0.7 + 0.6 * n), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
};

export class Particles {
  constructor(max, kind, noise, gain) {
    this.max = max;
    this.alive = 0;
    this.rand = rng(1234 + max);
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.base = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max * 2);
    this.size0 = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 0.25, 0, -1, 0.25, 0], 3),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = [
      ['iPos', this.pos, 3],
      ['iVel', this.vel, 3],
      ['iCol', this.col, 4],
      ['iSize', this.size, 2],
    ].map(([name, arr, n]) => {
      const a = new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
      // Один диапазон на всё время: массив диапазонов three.js иначе растёт каждый кадр
      a.updateRanges.push({ start: 0, count: 0 });
      a.clearUpdateRanges = () => {};
      geo.setAttribute(name, a);
      return a;
    });
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uNoise: { value: noise }, uGain: gain },
      defines: { SHORT: kind === 'puff' ? '1.6' : '1.5' },
      vertexShader: VERT,
      fragmentShader: FRAG[kind],
      ...(kind === 'add' ? GLOW : { transparent: true, depthWrite: false }),
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = kind === 'add' ? 8 : kind === 'drop' ? 5 : 4;
    this.gravity = -9.8;
    this.drag = 1.2;
    this.bounce = 0.35;
    this.floor = 0.012;
    /** Искры остывают: белый → цвет → тёмный. */
    this.cooling = kind === 'add';
    this.alpha = 1;
    this.grow = 0;
    this.sway = 0;
    this.onLand = null;
  }

  spawn(x, y, z, vx, vy, vz, life, width, stretch, r, g, b) {
    if (this.alive >= this.max) return;
    const i = this.alive++;
    const p = i * 3;
    this.pos[p] = x;
    this.pos[p + 1] = y;
    this.pos[p + 2] = z;
    this.vel[p] = vx;
    this.vel[p + 1] = vy;
    this.vel[p + 2] = vz;
    this.base[p] = r;
    this.base[p + 1] = g;
    this.base[p + 2] = b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size0[i] = width;
    this.size[i * 2 + 1] = stretch;
  }

  update(dt) {
    if (!this.alive) {
      this.mesh.visible = false;
      return;
    }
    const { pos, vel, base, life, maxLife, size, size0, col } = this;
    const drag = Math.exp(-this.drag * dt);
    let w = 0;
    for (let i = 0; i < this.alive; i++) {
      let l = life[i] - dt;
      if (l <= 0) continue;
      const a = i * 3;
      let px = pos[a];
      let py = pos[a + 1];
      let pz = pos[a + 2];
      let vx = vel[a] * drag;
      let vy = vel[a + 1] * drag + this.gravity * dt;
      let vz = vel[a + 2] * drag;
      const m = maxLife[i];
      if (this.sway) {
        const ph = m * 97.1;
        vx += Math.sin((m - l) * 5.2 + ph) * this.sway * dt;
        vz += Math.cos((m - l) * 4.6 + ph * 1.3) * this.sway * dt;
      }
      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;
      if (py < this.floor && vy < 0) {
        py = this.floor;
        if (this.onLand) {
          this.onLand(px, pz, size0[i], base[a], base[a + 1], base[a + 2]);
          continue;
        }
        vy = -vy * this.bounce * (0.6 + this.rand() * 0.6);
        vx *= 0.6;
        vz *= 0.6;
        l *= 0.7;
      }
      // Живые сдвигаются к началу массива
      const b = w * 3;
      pos[b] = px;
      pos[b + 1] = py;
      pos[b + 2] = pz;
      vel[b] = vx;
      vel[b + 1] = vy;
      vel[b + 2] = vz;
      base[b] = base[a];
      base[b + 1] = base[a + 1];
      base[b + 2] = base[a + 2];
      life[w] = l;
      maxLife[w] = m;
      size0[w] = size0[i];
      size[w * 2 + 1] = size[i * 2 + 1];
      const k = l / m;
      size[w * 2] = size0[w] * (1 + this.grow * (1 - k));
      const c = w * 4;
      if (this.cooling) {
        // Первые мгновения почти белая, потом собственный цвет, в конце тускнеет
        const hot = k > 0.72 ? (k - 0.72) / 0.28 : 0;
        const dim = 0.18 + 0.82 * k;
        const top = Math.max(base[b], base[b + 1], base[b + 2]) * 0.85;
        col[c] = (base[b] + (top - base[b]) * hot * 0.7) * dim;
        col[c + 1] = (base[b + 1] + (top - base[b + 1]) * hot * 0.7) * dim;
        col[c + 2] = (base[b + 2] + (top - base[b + 2]) * hot * 0.7) * dim;
        col[c + 3] = Math.min(1, k * 3) * this.alpha;
      } else {
        col[c] = base[b];
        col[c + 1] = base[b + 1];
        col[c + 2] = base[b + 2];
        col[c + 3] = Math.min(1, k * 1.8) * Math.min(1, (1 - k) * 12 + 0.25) * this.alpha;
      }
      w++;
    }
    this.alive = w;
    this.mesh.geometry.instanceCount = w;
    this.mesh.visible = w > 0;
    for (let i = 0; i < this.attrs.length; i++) {
      const a = this.attrs[i];
      a.updateRanges[0].count = w * a.itemSize;
      a.needsUpdate = true;
    }
  }

  clear() {
    this.alive = 0;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }
}
