import * as THREE from 'three';
import { rng } from '../util.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Рисунок трещин: ломаные от центра с ветвлением. */
function crackTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const R = rng(41);
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#fff';
  g.lineCap = 'round';
  const walk = (x, y, a, len, w) => {
    let left = len;
    while (left > 0) {
      const step = 5 + R() * 9;
      const nx = x + Math.cos(a) * step;
      const ny = y + Math.sin(a) * step;
      g.lineWidth = Math.max(0.7, w * (left / len));
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(nx, ny);
      g.stroke();
      if (R() < 0.17 && w > 1.2) walk(nx, ny, a + (R() - 0.5) * 2, left * 0.55, w * 0.6);
      x = nx;
      y = ny;
      a += (R() - 0.5) * 0.9;
      left -= step;
    }
  };
  for (let i = 0; i < 11; i++) walk(128, 128, (i / 11) * 6.283 + R() * 0.4, 62 + R() * 58, 4.4);
  const t = new THREE.CanvasTexture(c);
  t.userData.shared = true;
  t.anisotropy = 4;
  return t;
}

const CRACKS = 8;

/** Трещины в полу: вспыхивают цветом удара и остывают до тёмных швов. */
export class Cracks {
  constructor() {
    this.tex = crackTexture();
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(CRACKS * 4), 4);
    g.setAttribute('aInfo', this.info);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.tex } },
      vertexShader: /* glsl */ `
        attribute vec4 aInfo;
        varying vec2 vUv;
        varying vec4 vI;
        void main() {
          vUv = uv;
          vI = aInfo;
          gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying vec4 vI;
        void main() {
          float t = vI.w;
          float r = length(vUv - 0.5) * 2.0;
          // Разбегаются от центра, живут 5 секунд
          float open = smoothstep(r - 0.05, r + 0.1, 1.0 - exp(-t * 16.0));
          float m = texture2D(uMap, vUv).r * open * (1.0 - smoothstep(0.75, 1.0, r));
          float life = 1.0 - smoothstep(3.2, 5.0, t);
          float hot = exp(-t * 2.6) * (1.0 - r * 0.7);
          gl_FragColor = vec4(vI.rgb * hot * m * 5.0, m * 0.85 * life);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, CRACKS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.rand = rng(9);
    this.next = 0;
    this.clear();
  }

  add(x, z, size, color, power = 1) {
    const i = this.next;
    this.next = (this.next + 1) % CRACKS;
    _q.setFromEuler(_e.set(0, this.rand() * 6.28, 0));
    this.mesh.setMatrixAt(
      i,
      _m.compose(_p.set(x, 0.006 + i * 0.0006, z), _q, _s.set(size, 1, size)),
    );
    this.mesh.instanceMatrix.needsUpdate = true;
    this.info.setXYZW(i, color.r * power, color.g * power, color.b * power, 0);
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.mesh.visible) return;
    let live = false;
    for (let i = 0; i < CRACKS; i++) {
      const t = this.info.getW(i) + dt;
      this.info.setW(i, t);
      live = live || t < 5;
    }
    this.info.needsUpdate = true;
    this.mesh.visible = live;
  }

  clear() {
    for (let i = 0; i < CRACKS; i++) this.info.setW(i, 99);
    this.info.needsUpdate = true;
    this.mesh.visible = false;
  }
}

const CHUNKS = 48;

/** Осколки плит: летят, отскакивают, тонут в полу. */
export class Debris {
  constructor() {
    const g = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x3a3c42,
      roughness: 0.8,
      flatShading: true,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, CHUNKS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.p = new Float32Array(CHUNKS * 3);
    this.v = new Float32Array(CHUNKS * 3);
    this.r = new Float32Array(CHUNKS * 4); // размер и скорости вращения
    this.t = new Float32Array(CHUNKS).fill(9);
    this.next = 0;
    this.rand = rng(303);
    this.clear();
  }

  burst(x, z, n, power, up = 1) {
    const R = this.rand;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % CHUNKS;
      const a = R() * 6.283;
      const s = (0.6 + R() * 2.2) * power;
      this.p[i * 3] = x + Math.cos(a) * 0.15;
      this.p[i * 3 + 1] = 0.05;
      this.p[i * 3 + 2] = z + Math.sin(a) * 0.15;
      this.v[i * 3] = Math.cos(a) * s;
      this.v[i * 3 + 1] = (1.6 + R() * 3.2) * power * up;
      this.v[i * 3 + 2] = Math.sin(a) * s * 0.8;
      this.r[i * 4] = 0.014 + R() * R() * 0.06 * Math.min(1.3, power);
      this.r[i * 4 + 1] = (R() - 0.5) * 16;
      this.r[i * 4 + 2] = (R() - 0.5) * 16;
      this.r[i * 4 + 3] = 0.6 + R() * 0.8;
      this.t[i] = 0;
    }
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.mesh.visible) return;
    let live = false;
    const { p, v, r, t } = this;
    for (let i = 0; i < CHUNKS; i++) {
      t[i] += dt;
      const fade = 1 - Math.max(0, Math.min(1, (t[i] - 1.6) / 0.5));
      if (fade > 0) {
        live = true;
        const a = i * 3;
        v[a + 1] -= 11 * dt;
        p[a] += v[a] * dt;
        p[a + 1] += v[a + 1] * dt;
        p[a + 2] += v[a + 2] * dt;
        const h = r[i * 4] * 0.6;
        if (p[a + 1] < h && v[a + 1] < 0) {
          p[a + 1] = h;
          v[a + 1] *= -0.32;
          v[a] *= 0.55;
          v[a + 2] *= 0.55;
          r[i * 4 + 1] *= 0.4;
          r[i * 4 + 2] *= 0.4;
        }
      }
      _q.setFromEuler(_e.set(r[i * 4 + 1] * t[i], r[i * 4 + 2] * t[i], i));
      const s = r[i * 4] * fade;
      _m.compose(_p.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), _q, _s.set(s, s * r[i * 4 + 3], s));
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = live;
  }

  clear() {
    this.t.fill(9);
    this.mesh.visible = false;
  }
}

/** Пятно под бойцом: на слабых устройствах вместо тени, на остальных — контакт со ступнями. */
export class Blobs {
  constructor() {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    this.uniforms = { uK: { value: 0.8 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() {
          vP = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vP;
        uniform float uK;
        void main() {
          float r = dot(vP, vP);
          gl_FragColor = vec4(0.0, 0.0, 0.0, exp(-r * 3.4) * (1.0 - smoothstep(0.6, 1.0, r)) * uK);
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, 2);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
  }

  /** x, z — где стоит, y — высота над полом, w — ширина пятна */
  set(i, x, y, w, z = 0) {
    const k = Math.max(0.35, 1 - y * 0.35);
    _q.identity();
    this.mesh.setMatrixAt(i, _m.compose(_p.set(x, 0.004, z), _q, _s.set(w * k, 1, w * 0.62 * k)));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
