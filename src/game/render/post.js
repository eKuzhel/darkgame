/**
 * Постобработка: HDR-сцена → контактные тени → свечение → один общий проход
 * (волна по воздуху, расслоение цвета, свечение, цветокоррекция, зерно, виньетка).
 *
 * Состав цепочки, волна и кривая цветокоррекции по мотивам Shinobi Duel,
 * (c) 2026 Prasenjit Nayak, MIT. Собрано своими проходами, а не библиотекой:
 * всё, кроме свечения, помещается в один шейдер, поэтому на телефоне это втрое дешевле.
 */
import * as THREE from 'three';

/** Цветокоррекция. На low она же работает прямо в материалах через CustomToneMapping. */
const GRADE_GLSL = /* glsl */ `
vec3 dgAces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 dgGrade(vec3 c) {
  c = max(c, 0.0) * 1.12;
  float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Половина кривой идёт по яркости: насыщенный цвет не выцветает в белый
  c = clamp(mix(dgAces(c), c * (dgAces(vec3(l0)).x / max(l0, 1e-4)), 0.5), 0.0, 1.0);
  c = pow(c, vec3(1.0 / 2.2));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.08);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
  // Тени холодные и никогда не проваливаются в чёрный
  c += vec3(0.020, 0.0215, 0.0265) * (1.0 - smoothstep(0.0, 0.45, l));
  return c;
}`;

let patched = false;
export function installToneMapping() {
  if (patched) return;
  patched = true;
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `${GRADE_GLSL}\nvec3 CustomToneMapping( vec3 color ) { return pow(max(dgGrade(color), 0.0), vec3(2.2)); }`,
  );
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uPx;
uniform float uFirst;
vec3 grab(vec2 o) {
  vec3 c = texture2D(tMap, vUv + o * uPx).rgb;
  // Первый проход: берём только яркое, одиночные горячие пиксели придавлены
  if (uFirst > 0.5) {
    c = min(c, vec3(24.0));
    float l = max(c.r, max(c.g, c.b));
    float k = clamp((l - 0.82) / 0.5, 0.0, 1.0);
    c *= k * k * (3.0 - 2.0 * k) / (1.0 + l * 0.16);
  }
  return c;
}
void main() {
  vec3 c = grab(vec2(0.0)) * 4.0;
  c += grab(vec2(-1.0, -1.0)) + grab(vec2(1.0, -1.0)) + grab(vec2(-1.0, 1.0)) + grab(vec2(1.0, 1.0));
  gl_FragColor = vec4(c / 8.0, 1.0);
}`;

const UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform sampler2D tBase;
uniform vec2 uPx;
uniform float uMix;
void main() {
  vec3 c = texture2D(tMap, vUv + vec2(-2.0, 0.0) * uPx).rgb + texture2D(tMap, vUv + vec2(2.0, 0.0) * uPx).rgb
    + texture2D(tMap, vUv + vec2(0.0, -2.0) * uPx).rgb + texture2D(tMap, vUv + vec2(0.0, 2.0) * uPx).rgb;
  c += 2.0 * (texture2D(tMap, vUv + vec2(-1.0, 1.0) * uPx).rgb + texture2D(tMap, vUv + vec2(1.0, 1.0) * uPx).rgb
    + texture2D(tMap, vUv + vec2(-1.0, -1.0) * uPx).rgb + texture2D(tMap, vUv + vec2(1.0, -1.0) * uPx).rgb);
  gl_FragColor = vec4(texture2D(tBase, vUv).rgb + c / 12.0 * uMix, 1.0);
}`;

/** Контактные тени по глубине: стык ступней с полом, складки, броня. */
const AO = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 uInv;
uniform vec2 uPx;
uniform float uScale;
vec3 at(vec2 uv) {
  // Ровно в центр точки глубины: между точками плоский пол превращается в ступеньки
  uv = (floor(uv / uPx) + 0.5) * uPx;
  vec4 p = uInv * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).r * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
void main() {
  // Точка половинного размера стоит на углу четырёх полных: сдвигаемся в центр одной из них
  vec2 uv = vUv + 0.5 * uPx;
  vec3 p = at(uv);
  if (-p.z > 16.0) { gl_FragColor = vec4(1.0); return; }
  vec3 r = at(uv + vec2(uPx.x, 0.0)) - p;
  vec3 l = p - at(uv - vec2(uPx.x, 0.0));
  vec3 u = at(uv + vec2(0.0, uPx.y)) - p;
  vec3 d = p - at(uv - vec2(0.0, uPx.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831;
  float sum = 0.0;
  const float R = 0.34;
  float reach = R * uScale / -p.z;
  for (int i = 0; i < 10; i++) {
    float k = (float(i) + 0.5) / 10.0;
    float a = turn + float(i) * 2.39996;
    vec3 q = at(uv + vec2(cos(a) * uPx.x / uPx.y, sin(a)) * reach * sqrt(k)) - p;
    float dist = length(q);
    sum += max(dot(q, n) / (dist + 1e-4) - 0.12, 0.0) * smoothstep(R * 1.6, R * 0.3, dist);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - sum / 10.0 * 2.5, 0.0, 1.0)), 1.0);
}`;

const FINAL = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAo;
uniform float uAo;
uniform vec2 uAoPx;
uniform float uBloom;
uniform float uAspect;
uniform float uTime;
uniform float uFlash;
uniform vec3 uFlashColor;
uniform float uAberr;
uniform vec4 uShock; // центр, время, размер
uniform float uShockAmp;
uniform float uFade;
${GRADE_GLSL}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec2 uv = vUv;
  if (uShock.z < 1.0) {
    vec2 asp = vec2(uAspect, 1.0);
    vec2 d = (uv - uShock.xy) * asp;
    float r = length(d);
    float rad = uShock.w * (1.0 - pow(1.0 - uShock.z, 3.0));
    float x = (r - rad) / (0.03 + uShock.w * 0.13);
    uv -= d / max(r, 1e-4) / asp * exp(-x * x * 2.5) * x * uShockAmp * (1.0 - uShock.z) * (1.0 - uShock.z);
  }
  vec2 c0 = uv - 0.5;
  float edge = dot(c0, c0);
  vec3 c;
  #ifdef ABERRATION
    vec2 off = c0 * (0.0012 + uAberr * 0.011) * (0.25 + edge * 2.6);
    c = vec3(texture2D(tScene, uv - off).r, texture2D(tScene, uv).g, texture2D(tScene, uv + off).b);
  #else
    c = texture2D(tScene, uv).rgb;
  #endif
  #ifdef USE_AO
    float ao = 0.25 * (texture2D(tAo, uv + uAoPx * vec2(-0.75, -0.75)).r + texture2D(tAo, uv + uAoPx * vec2(0.75, -0.75)).r
      + texture2D(tAo, uv + uAoPx * vec2(-0.75, 0.75)).r + texture2D(tAo, uv + uAoPx * vec2(0.75, 0.75)).r);
    // Свет, который ярче белого, в тень не уходит
    c *= mix(1.0, ao, uAo * (1.0 - smoothstep(0.5, 1.6, max(c.r, max(c.g, c.b)))));
  #endif
  // Чужое свечение поверх бойца слабее: силуэт и рисунок не тонут в ореоле
  c += texture2D(tBloom, uv).rgb * uBloom * mix(0.2, 1.0, texture2D(tScene, uv).a);
  c = dgGrade(c);
  float vig = 1.0 - smoothstep(0.16, 0.62, edge * mix(1.0, 0.72, step(uAspect, 1.0))) * 0.62;
  c *= vig;
  c = mix(c, uFlashColor, uFlash);
  // Зерно плёнки: заметнее в тенях, заодно прячет ступеньки на градиентах
  float g = hash(gl_FragCoord.xy + fract(uTime * 7.13) * 311.0) + hash(gl_FragCoord.yx + fract(uTime * 5.31) * 173.0) - 1.0;
  c += g * mix(0.026, 0.01, dot(c, vec3(0.333)));
  gl_FragColor = vec4(c * uFade, 1.0);
}`;

const _p = new THREE.Vector3();

export class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quad = new THREE.Mesh(new THREE.BufferGeometry());
    this.quad.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    this.quad.frustumCulled = false;
    this.stage = new THREE.Scene();
    this.stage.matrixWorldAutoUpdate = false;
    this.stage.add(this.quad);
    this.eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const pass = (fragmentShader, uniforms) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
    this.down = pass(DOWN, {
      tMap: { value: null },
      uPx: { value: new THREE.Vector2() },
      uFirst: { value: 0 },
    });
    this.up = pass(UP, {
      tMap: { value: null },
      tBase: { value: null },
      uPx: { value: new THREE.Vector2() },
      uMix: { value: 1 },
    });
    this.ao = pass(AO, {
      tDepth: { value: null },
      uInv: { value: new THREE.Matrix4() },
      uPx: { value: new THREE.Vector2() },
      uScale: { value: 1 },
    });
    this.final = pass(FINAL, {
      tScene: { value: null },
      tBloom: { value: null },
      tAo: { value: null },
      uAo: { value: 0.85 },
      uAoPx: { value: new THREE.Vector2() },
      uBloom: { value: 0.85 },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uFlashColor: { value: new THREE.Color(1, 1, 1) },
      uAberr: { value: 0 },
      uShock: { value: new THREE.Vector4(0.5, 0.5, 1, 0.2) },
      uShockAmp: { value: 0 },
      uFade: { value: 1 },
    });
    // Для low: виньетка и вспышка одним прозрачным листом поверх сцены
    this.sheet = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uFlash;
        uniform vec3 uFlashColor;
        uniform float uAspect;
        void main() {
          vec2 d = vUv - 0.5;
          float v = smoothstep(0.16, 0.62, dot(d, d) * mix(1.0, 0.72, step(uAspect, 1.0))) * 0.62;
          gl_FragColor = vec4(uFlashColor * uFlash, 1.0 - (1.0 - v) * (1.0 - uFlash));
        }`,
      uniforms: {
        uFlash: this.final.uniforms.uFlash,
        uFlashColor: this.final.uniforms.uFlashColor,
        uAspect: this.final.uniforms.uAspect,
      },
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.targets = [];
    this.levels = [];
    this.calm = false;
    this.flash = 0;
    this.sinceFlash = 1;
    this.aberr = 0;
    this.shockAt = new THREE.Vector3();
    this.shockDur = 0.3;
    this.time = 0;
  }

  /** Собирает проходы ступени, не меняя текущую. */
  compile(tier) {
    const build = (material, target) => {
      this.quad.material = material;
      this.renderer.setRenderTarget(target);
      this.renderer.compile(this.stage, this.eye);
    };
    if (!tier.post) build(this.sheet, null);
    else if (tier === this.tier && this.main) {
      if (tier.ao) build(this.ao, this.aoTarget);
      build(this.down, this.levels[0].down);
      build(this.up, this.levels[0].up);
      build(this.final, null);
    }
  }

  setTier(tier) {
    this.tier = tier;
    this.final.defines = {};
    if (tier.aberration) this.final.defines.ABERRATION = '';
    if (tier.ao) this.final.defines.USE_AO = '';
    this.final.needsUpdate = true;
    if (this.w) this.setSize(this.w, this.h);
  }

  /** Размер в физических пикселях. */
  setSize(w, h) {
    this.w = w;
    this.h = h;
    this.free();
    this.final.uniforms.uAspect.value = w / h;
    if (!this.tier.post) return;
    const target = (tw, th, options) => {
      const t = new THREE.WebGLRenderTarget(Math.max(1, tw), Math.max(1, th), {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        ...options,
      });
      this.targets.push(t);
      return t;
    };
    this.main = target(w, h, { depthBuffer: true, samples: this.tier.msaa });
    if (this.tier.ao) {
      this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      this.aoTarget = target(w >> 1, h >> 1, { type: THREE.UnsignedByteType });
    }
    this.levels = [];
    let lw = w;
    let lh = h;
    for (let i = 0; i < this.tier.bloomLevels; i++) {
      lw = Math.max(4, lw >> 1);
      lh = Math.max(4, lh >> 1);
      this.levels.push({ down: target(lw, lh), up: target(lw, lh) });
    }
  }

  hitFlash(k, color) {
    const v = k * (this.calm ? 0.3 : 1);
    // Чаще двух вспышек в секунду всему экрану нельзя: это опасно при светочувствительности
    if (v < this.flash || this.sinceFlash < 0.5) return;
    this.sinceFlash = 0;
    this.flash = v;
    // Вспышка смешивается уже на экране: переводим цвет из линейного
    this.final.uniforms.uFlashColor.value.setRGB(
      color.r ** 0.4545,
      color.g ** 0.4545,
      color.b ** 0.4545,
    );
  }

  kickAberration(k) {
    if (!this.calm) this.aberr = Math.max(this.aberr, k);
  }

  shock(at, size, amp, dur) {
    this.shockAt.copy(at);
    this.shockDur = dur;
    const u = this.final.uniforms;
    u.uShock.value.z = 0;
    u.uShock.value.w = size;
    u.uShockAmp.value = amp * (this.calm ? 0.35 : 1);
  }

  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.stage, this.eye);
  }

  render(dt) {
    const { renderer, scene, camera, tier } = this;
    const u = this.final.uniforms;
    this.time = (this.time + dt) % 100;
    this.sinceFlash += dt;
    this.flash *= Math.exp(-dt / 0.07);
    this.aberr *= Math.exp(-dt / 0.14);
    u.uFlash.value = this.flash < 0.004 ? 0 : this.flash;
    u.uAberr.value = this.aberr;
    u.uTime.value = this.time;
    if (u.uShock.value.z < 1) {
      u.uShock.value.z = Math.min(1, u.uShock.value.z + dt / this.shockDur);
      _p.copy(this.shockAt).project(camera);
      u.uShock.value.x = _p.x * 0.5 + 0.5;
      u.uShock.value.y = _p.y * 0.5 + 0.5;
    }
    if (!tier.post) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      renderer.autoClear = false;
      this.pass(this.sheet, null);
      renderer.autoClear = true;
      this.sealAlpha();
      return;
    }
    renderer.setRenderTarget(this.main);
    renderer.render(scene, camera);
    if (tier.ao) {
      const a = this.ao.uniforms;
      a.tDepth.value = this.main.depthTexture;
      a.uInv.value.copy(camera.projectionMatrixInverse);
      a.uPx.value.set(1 / this.w, 1 / this.h);
      a.uScale.value = camera.projectionMatrix.elements[5] * 0.5;
      this.pass(this.ao, this.aoTarget);
      u.tAo.value = this.aoTarget.texture;
      u.uAoPx.value.set(2 / this.w, 2 / this.h);
    }
    let src = this.main;
    const n = this.levels.length;
    for (let i = 0; i < n; i++) {
      this.down.uniforms.tMap.value = src.texture;
      this.down.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
      this.down.uniforms.uFirst.value = i ? 0 : 1;
      this.pass(this.down, this.levels[i].down);
      src = this.levels[i].down;
    }
    for (let i = n - 2; i >= 0; i--) {
      this.up.uniforms.tMap.value = src.texture;
      this.up.uniforms.tBase.value = this.levels[i].down.texture;
      this.up.uniforms.uPx.value.set(0.5 / src.width, 0.5 / src.height);
      this.up.uniforms.uMix.value = 0.92;
      this.pass(this.up, this.levels[i].up);
      src = this.levels[i].up;
    }
    u.tScene.value = this.main.texture;
    u.tBloom.value = src.texture;
    u.uBloom.value = 1.9 / n;
    this.pass(this.final, null);
  }

  /** Бойцы помечены альфой, а холст показывает её как прозрачность: возвращаем единицу. */
  sealAlpha() {
    const gl = this.renderer.getContext();
    gl.colorMask(false, false, false, true);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.colorMask(true, true, true, true);
  }

  /** Контекст потерян, и мишени вместе с ним: освобождать нечего. */
  forget() {
    this.targets = [];
    this.levels = [];
    this.main = null;
  }

  free() {
    this.targets.forEach((t) => {
      t.depthTexture?.dispose();
      t.dispose();
    });
    this.targets = [];
    this.levels = [];
    this.main = null;
  }

  dispose() {
    this.free();
    [this.down, this.up, this.ao, this.final, this.sheet].forEach((m) => m.dispose());
    this.quad.geometry.dispose();
  }
}
