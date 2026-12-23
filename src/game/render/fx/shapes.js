import * as THREE from 'three';
import { GLOW } from '../materials.js';

/** Общий низ всех «энергетических» шейдеров. */
const OUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

/** Расходящаяся оболочка взрыва: рваная сфера, видимая по краю, а не нарисованный круг. */
export class Shell {
  constructor(noise, gain) {
    this.u = {
      uT: { value: 1 },
      uBody: { value: new THREE.Color() },
      uCore: { value: new THREE.Color() },
      uNoise: { value: noise },
      uJag: { value: 0.25 },
      uGain: gain,
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uT;
        uniform float uJag;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vP;
        void main() {
          float n = texture2D(uNoise, position.xy * 0.35 + position.z * 0.21 + uT * 0.1).r;
          vec3 p = position * (1.0 + (n - 0.45) * uJag * (0.3 + uT));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          vP = position;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uT;
        uniform float uGain;
        uniform vec3 uBody;
        uniform vec3 uCore;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vP;
        void main() {
          float f = max(0.0, 1.0 - abs(dot(normalize(vN), normalize(vV))));
          float n = texture2D(uNoise, vP.xy * 0.55 + vP.z * 0.4).r * 0.6 + texture2D(uNoise, vP.yz * 1.1 - uT * 0.3).b * 0.5;
          // С возрастом оболочка рвётся на лоскуты
          float hole = smoothstep(uT * 0.95, uT * 0.95 + 0.22, n + 0.1);
          // Самый край гаснет, поэтому граница мягкая, а не вырезанная по граням
          float soft = 1.0 - 0.9 * smoothstep(0.8, 1.0, f);
          float rim = pow(f, 2.4) * soft;
          float k = pow(1.0 - uT, 1.5);
          // Середина почти прозрачна: сквозь взрыв видно обоих бойцов
          vec3 c = uBody * (rim * 1.25 + 0.012) * hole + uCore * pow(f, 6.0) * soft * hole * 1.2;
          c += uBody * exp(-uT * 16.0) * 0.06;
          gl_FragColor = vec4(c * k * uGain, 1.0);
          ${OUT}
        }`,
      ...GLOW,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 5), mat);
    this.mesh.renderOrder = 9;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.t = 1;
  }

  fire(p, radius, body, core, dur = 0.5, jag = 0.25) {
    this.mesh.position.copy(p);
    this.radius = radius;
    this.dur = dur;
    this.t = 0;
    this.u.uBody.value.copy(body);
    this.u.uCore.value.copy(core);
    this.u.uJag.value = jag;
    this.mesh.visible = true;
    this.update(0);
  }

  update(dt) {
    if (!this.mesh.visible) return;
    this.t += dt / this.dur;
    if (this.t >= 1) {
      this.mesh.visible = false;
      return;
    }
    this.u.uT.value = this.t;
    this.mesh.scale.setScalar(this.radius * (0.18 + 0.95 * (1 - (1 - this.t) ** 3.2)));
  }

  clear() {
    this.mesh.visible = false;
  }
}

/** Вихрь: закрученные ленты, расширяются кверху. */
export class Vortex {
  constructor(noise) {
    const RIB = 11;
    const SEG = 46;
    const pos = [];
    const idx = [];
    for (let r = 0; r < RIB; r++) {
      const base = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        pos.push(i / SEG, -1, r / RIB, i / SEG, 1, r / RIB);
        if (i < SEG) {
          const a = base + i * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.u = {
      uT: { value: 0 },
      uTime: { value: 0 },
      uBody: { value: new THREE.Color() },
      uCore: { value: new THREE.Color() },
      uNoise: { value: noise },
      uR: { value: 1.3 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        uniform float uT;
        uniform float uTime;
        uniform float uR;
        varying vec3 vI;
        varying float vFace;
        void main() {
          float s = position.x;
          float id = position.z;
          float grow = smoothstep(0.0, 0.3, uT);
          float h = s * 2.7 * grow;
          float r = uR * (0.32 + 0.72 * pow(s, 0.8)) * (0.6 + 0.4 * grow) * (0.85 + 0.25 * sin(id * 40.0));
          float a = id * 6.2831 + s * (5.2 + id * 1.5) - uTime * (11.0 - s * 4.0);
          float w = 0.1 * sin(s * 3.1416) * (0.4 + 1.1 * fract(id * 5.3)) + 0.012;
          vec3 p = vec3(cos(a) * r, h + position.y * w * 1.25, sin(a) * r * 0.85);
          vI = vec3(s, position.y, id);
          vFace = sin(a) * 0.5 + 0.5;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uT;
        uniform float uTime;
        uniform vec3 uBody;
        uniform vec3 uCore;
        varying vec3 vI;
        varying float vFace;
        void main() {
          float n = texture2D(uNoise, vec2(vI.x * 1.6 + vI.z * 3.0 + uTime * 0.5, vI.y * 0.12 + vI.z)).g;
          float edge = 1.0 - abs(vI.y);
          float a = smoothstep(0.0, 0.5, edge - (1.0 - n) * 0.5) * smoothstep(0.0, 0.12, vI.x) * smoothstep(1.0, 0.7, vI.x);
          a *= smoothstep(1.0, 0.62, uT) * smoothstep(0.0, 0.08, uT);
          vec3 c = mix(uBody, uCore, smoothstep(0.35, 0.75, n)) * (0.3 + 0.75 * vFace);
          gl_FragColor = vec4(c, a * (0.35 + 0.55 * vFace));
          ${OUT}
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    this.t = 1;
  }

  fire(p, radius, body, core, dur = 0.75) {
    this.mesh.position.set(p.x, 0, 0);
    this.u.uR.value = radius;
    this.u.uBody.value.copy(body);
    this.u.uCore.value.copy(core);
    this.dur = dur;
    this.t = 0;
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.mesh.visible) return;
    this.t += dt / this.dur;
    this.u.uT.value = this.t;
    this.u.uTime.value += dt;
    if (this.t >= 1) this.mesh.visible = false;
  }

  clear() {
    this.mesh.visible = false;
  }
}

/** Лозы от руки к сопернику: три сплетённые трубки, рвутся с конца. */
export class Vines {
  constructor(noise) {
    const COUNT = 3;
    const SEG = 34;
    const SIDES = 6;
    const pos = [];
    const idx = [];
    for (let c = 0; c < COUNT; c++) {
      const base = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        for (let s = 0; s < SIDES; s++) {
          pos.push(i / SEG, (s / SIDES) * 6.2831, c);
          if (i < SEG) {
            const a = base + i * SIDES + s;
            const b = base + i * SIDES + ((s + 1) % SIDES);
            idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.u = {
      uA: { value: new THREE.Vector3() },
      uB: { value: new THREE.Vector3() },
      uReach: { value: 0 },
      uFade: { value: 1 },
      uTime: { value: 0 },
      uBody: { value: new THREE.Color() },
      uCore: { value: new THREE.Color() },
      uNoise: { value: noise },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        uniform vec3 uA;
        uniform vec3 uB;
        uniform float uReach;
        uniform float uTime;
        varying vec3 vI;
        varying vec3 vN;
        vec3 path(float s, float id) {
          vec3 d = uB - uA;
          float env = sin(s * 3.1416);
          float ph = s * 11.0 + id * 2.09 - uTime * 16.0;
          return uA + d * s + vec3(0.0, cos(ph) * 0.13 * env + env * 0.12, sin(ph) * 0.15 * env);
        }
        void main() {
          float s = position.x * uReach;
          vec3 c = path(s, position.z);
          vec3 t = normalize(path(s + 0.02, position.z) - c);
          vec3 u = normalize(cross(t, vec3(0.0, 0.0, 1.0)));
          vec3 v = cross(t, u);
          float r = 0.034 * (1.0 - 0.6 * position.x) * (1.0 + 0.35 * sin(position.x * 60.0));
          vec3 n = u * cos(position.y) + v * sin(position.y);
          vI = vec3(position.x, position.y, position.z);
          vN = normalize((viewMatrix * vec4(n, 0.0)).xyz);
          gl_Position = projectionMatrix * viewMatrix * vec4(c + n * r, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform vec3 uBody;
        uniform vec3 uCore;
        uniform float uFade;
        varying vec3 vI;
        varying vec3 vN;
        void main() {
          float n = texture2D(uNoise, vec2(vI.x * 2.0, vI.y * 0.15 + vI.z * 0.3)).g;
          if (n < uFade * 1.1 - 0.1) discard;
          float f = max(0.0, 1.0 - abs(vN.z));
          vec3 c = uBody * (0.35 + 0.65 * vN.z + 0.4 * n) + uCore * pow(f, 2.5) * 1.3;
          gl_FragColor = vec4(c, 1.0);
          ${OUT}
        }`,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.t = 1;
  }

  fire(body, core) {
    this.u.uBody.value.copy(body);
    this.u.uCore.value.copy(core);
    this.t = 0;
    this.mesh.visible = true;
  }

  update(dt, a, b) {
    if (!this.mesh.visible) return;
    this.t += dt / 0.5;
    this.u.uTime.value += dt;
    this.u.uA.value.copy(a);
    this.u.uB.value.copy(b);
    this.u.uReach.value = Math.min(1, this.t * 7);
    this.u.uFade.value = Math.max(0, (this.t - 0.55) / 0.45);
    if (this.t >= 1) this.mesh.visible = false;
  }

  clear() {
    this.mesh.visible = false;
  }
}

/** Пламя за метеором и снарядами: конус, который шевелится шумом. Острие на +Y. */
export function flameMaterial(noise, body, core, gain) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noise },
      uTime: { value: 0 },
      uGain: gain,
      uBody: { value: body },
      uCore: { value: core },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.x += sin(uv.y * 9.0 - uTime * 24.0) * 0.07 * uv.y;
        p.z += cos(uv.y * 8.0 - uTime * 21.0) * 0.07 * uv.y;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uTime;
      uniform float uGain;
      uniform vec3 uBody;
      uniform vec3 uCore;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float n = texture2D(uNoise, vec2(vUv.x, vUv.y * 0.4 - uTime * 1.3)).r;
        float face = abs(dot(normalize(vN), normalize(vV)));
        float k = smoothstep(vUv.y, vUv.y + 0.35, n * 1.15) * pow(face, 1.4);
        vec3 c = mix(uBody * 1.6, uCore * 2.4, pow(max(0.0, 1.0 - vUv.y), 3.0) * face);
        // У основания пламя набирает силу постепенно: иначе виден ровный срез конуса
        k *= smoothstep(0.0, 0.12, vUv.y);
        gl_FragColor = vec4(c * k * (1.0 - vUv.y * 0.7) * uGain, 1.0);
        ${OUT}
      }`,
    ...GLOW,
    side: THREE.DoubleSide,
  });
}

const CRYSTALS = 72;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Ледяные кристаллы: выстреливают из пола вслед за волной и осыпаются. */
export class Crystals {
  constructor() {
    const g = new THREE.OctahedronGeometry(0.5);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + 0.32);
    g.computeVertexNormals();
    this.birth = new THREE.InstancedBufferAttribute(new Float32Array(CRYSTALS).fill(-99), 1);
    g.setAttribute('aBirth', this.birth);
    this.u = {
      uTime: { value: 0 },
      uBody: { value: new THREE.Color('#8fd4f5') },
      uCore: { value: new THREE.Color('#ffffff') },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute float aBirth;
        uniform float uTime;
        varying vec3 vN;
        varying vec3 vV;
        varying float vH;
        void main() {
          float t = uTime - aBirth;
          float up = 1.0 - exp(-t * 26.0) * cos(t * 40.0) * 1.0;
          float k = up * (1.0 - smoothstep(0.55, 0.9, t)) * step(0.0, t);
          vec3 q = position;
          q.y *= k;
          vec4 mv = viewMatrix * instanceMatrix * vec4(q, 1.0);
          vN = normalize((viewMatrix * vec4(mat3(instanceMatrix) * normal, 0.0)).xyz);
          vV = normalize(-mv.xyz);
          vH = position.y;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uBody;
        uniform vec3 uCore;
        varying vec3 vN;
        varying vec3 vV;
        varying float vH;
        void main() {
          float f = max(0.0, 1.0 - max(dot(normalize(vN), normalize(vV)), 0.0));
          vec3 c = uBody * (0.05 + 0.3 * max(vN.y, 0.0) + 0.42 * vH * vH + 0.16 * max(-vN.x, 0.0)) + uCore * pow(f, 3.0) * 1.2;
          // Свет внутри льда у основания
          c += uBody * vec3(0.35, 0.8, 1.0) * smoothstep(0.35, -0.1, vH) * 0.7;
          gl_FragColor = vec4(c, 1.0);
          ${OUT}
        }`,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, CRYSTALS);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.next = 0;
    this.until = 0;
  }

  add(x, z, h, w, tiltX, tiltZ, delay = 0) {
    const i = this.next;
    this.next = (this.next + 1) % CRYSTALS;
    _q.setFromEuler(_e.set(tiltX, i * 1.7, tiltZ));
    this.mesh.setMatrixAt(i, _m.compose(_p.set(x, -0.03, z), _q, _s.set(w, h, w)));
    this.mesh.instanceMatrix.needsUpdate = true;
    this.birth.setX(i, this.u.uTime.value + delay);
    this.birth.needsUpdate = true;
    this.until = this.u.uTime.value + delay + 1;
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.mesh.visible) return;
    this.u.uTime.value += dt;
    if (this.u.uTime.value > this.until) this.mesh.visible = false;
  }

  clear() {
    this.mesh.visible = false;
    for (let i = 0; i < CRYSTALS; i++) this.birth.setX(i, -99);
    this.birth.needsUpdate = true;
  }
}

/** Корни: пучок изогнутых щупалец, растут из одной точки. grow 0..1. */
export class Roots {
  constructor(noise, wood, glow) {
    const COUNT = 9;
    const SEG = 16;
    const SIDES = 7;
    const pos = [];
    const idx = [];
    for (let c = 0; c < COUNT; c++) {
      const base = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        for (let s = 0; s < SIDES; s++) {
          pos.push(i / SEG, (s / SIDES) * 6.2831, c / COUNT);
          if (i < SEG) {
            const a = base + i * SIDES + s;
            const b = base + i * SIDES + ((s + 1) % SIDES);
            idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.u = {
      uGrow: { value: 0 },
      uTime: { value: 0 },
      uNoise: { value: noise },
      uBody: { value: wood },
      uCore: { value: glow },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        uniform float uGrow;
        uniform float uTime;
        varying vec3 vI;
        varying vec3 vN;
        vec3 path(float s, float id) {
          float a = id * 6.2831 + s * 2.6 + sin(id * 50.0);
          float r = 0.62 * (1.0 - s * 0.72) * (0.8 + 0.35 * sin(id * 91.0));
          float h = (1.0 + 0.55 * sin(id * 33.0)) * pow(s, 1.25) * 1.25;
          return vec3(cos(a) * r + sin(uTime * 5.0 + id * 20.0) * 0.02 * s, h - 0.05, sin(a) * r * 0.75);
        }
        void main() {
          float s = position.x * uGrow;
          vec3 c = path(s, position.z);
          vec3 t = normalize(path(s + 0.03, position.z) - c);
          vec3 u = normalize(cross(t, vec3(0.31, 0.2, 0.9)));
          vec3 v = cross(t, u);
          float r = (0.072 * (1.0 - position.x) + 0.006) * (0.4 + 0.6 * uGrow) * (0.85 + 0.3 * sin(position.x * 38.0 + position.z * 70.0));
          vec3 n = u * cos(position.y) + v * sin(position.y);
          vI = vec3(position.x, position.y, position.z);
          vN = normalize((modelViewMatrix * vec4(n, 0.0)).xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(c + n * r, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform vec3 uBody;
        uniform vec3 uCore;
        varying vec3 vI;
        varying vec3 vN;
        void main() {
          float n = texture2D(uNoise, vec2(vI.x * 1.4 + vI.z * 5.0, vI.y * 0.16)).b;
          float f = max(0.0, 1.0 - max(vN.z, 0.0));
          vec3 c = uBody * (0.3 + 0.7 * n) * (0.35 + 0.8 * max(vN.z, 0.0));
          c += vec3(0.75, 0.8, 0.9) * pow(f, 3.0) * 0.55;
          // Сок светится в бороздах коры
          c += uCore * smoothstep(0.62, 0.86, n) * (0.4 + vI.x) * 0.9;
          gl_FragColor = vec4(c, 1.0);
          ${OUT}
        }`,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }
}
