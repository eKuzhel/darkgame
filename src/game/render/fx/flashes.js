/**
 * Вспышки контакта: горячая сердцевина с лучами и длинный тонкий блик поперёк кадра.
 * Форма вспышек по мотивам Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT.
 * Все вспышки кадра рисуются одним вызовом.
 */
import * as THREE from 'three';
import { GLOW } from '../materials.js';

const MAX = 14;

export class Flashes {
  /** @param gain общий множитель яркости: без HDR слои света складываются уже на экране */
  constructor(gain) {
    this.slots = Array.from({ length: MAX }, () => ({ t: 1, dur: 1, at: 0 }));
    this.next = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (name, n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(
        THREE.DynamicDrawUsage,
      );
      g.setAttribute(name, a);
      return a;
    };
    this.iPos = attr('iPos', 4); // место и размер
    this.iCol = attr('iCol', 3);
    this.iInfo = attr('iInfo', 4); // время 0..1, вид, лучи, поворот
    g.instanceCount = MAX;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uGain: gain },
      vertexShader: /* glsl */ `
        attribute vec4 iPos;
        attribute vec3 iCol;
        attribute vec4 iInfo;
        varying vec2 vP;
        varying vec3 vCol;
        varying vec4 vInfo;
        void main() {
          vP = position.xy;
          vCol = iCol;
          vInfo = iInfo;
          vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
          float s = iPos.w * step(iInfo.x, 0.999);
          vec2 q = position.xy;
          if (iInfo.y > 0.5) q *= vec2(s, s * 0.035);
          else {
            float c = cos(iInfo.w), n = sin(iInfo.w);
            q = mat2(c, n, -n, c) * q * s * (0.8 + 0.35 * iInfo.x);
          }
          mv.xy += q;
          // Чуть к камере, чтобы вспышка не тонула в теле
          mv.z += 0.35;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uGain;
        varying vec2 vP;
        varying vec3 vCol;
        varying vec4 vInfo;
        void main() {
          float k = 1.0 - vInfo.x;
          vec3 c;
          if (vInfo.y > 0.5) {
            float line = exp(-vP.y * vP.y * (40.0 + 900.0 * vInfo.x)) + exp(-vP.y * vP.y * 9.0) * 0.07;
            float ax = abs(vP.x);
            float along = pow(max(1.0 - ax, 0.0), 2.2) * 0.75 + exp(-ax * 9.0) * 0.6;
            c = vCol * line * along * k * sqrt(k) * (1.0 - smoothstep(0.8, 1.0, abs(vP.y)));
          } else {
            float r = length(vP);
            vec2 a = abs(vP);
            float star = vInfo.z * (exp(-a.y * 46.0) * exp(-a.x * 3.2) + exp(-a.x * 46.0) * exp(-a.y * 3.2)
              + 0.55 * (exp(-abs(vP.x - vP.y) * 40.0) + exp(-abs(vP.x + vP.y) * 40.0)) * exp(-r * 6.0));
            float core = exp(-r * r * 70.0);
            float halo = exp(-r * 4.6) * 0.2;
            c = (mix(vCol, vec3(max(vCol.r, max(vCol.g, vCol.b))), core * 0.8) * core * 1.7 + vCol * (halo + star))
              * k * k * (1.0 - smoothstep(0.75, 1.0, r));
          }
          gl_FragColor = vec4(c * uGain, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      ...GLOW,
      depthTest: false,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    this.mesh.visible = false;
    this.clear();
  }

  fire(p, size, color, power, dur, { rays = 0, streak = false, spin = 0 } = {}) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.slots[i].t = 0;
    this.slots[i].dur = dur;
    this.iPos.setXYZW(i, p.x, p.y, p.z, size);
    this.iCol.setXYZ(i, color.r * power, color.g * power, color.b * power);
    this.iInfo.setXYZW(i, 0, streak ? 1 : 0, rays, spin);
    this.iPos.needsUpdate = this.iCol.needsUpdate = this.iInfo.needsUpdate = true;
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.mesh.visible) return;
    let live = false;
    for (let i = 0; i < MAX; i++) {
      const s = this.slots[i];
      if (s.t >= 1) continue;
      s.t = Math.min(1, s.t + dt / s.dur);
      live = live || s.t < 1;
      this.iInfo.setX(i, s.t);
    }
    this.iInfo.needsUpdate = true;
    this.mesh.visible = live;
  }

  clear() {
    for (let i = 0; i < MAX; i++) {
      this.slots[i].t = 1;
      this.iInfo.setX(i, 1);
    }
    this.iInfo.needsUpdate = true;
    this.mesh.visible = false;
  }
}
