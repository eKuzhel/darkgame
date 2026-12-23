import * as THREE from 'three';

/** Общие юниформы мира: небо, пол, дым и пыль читают одни и те же объекты. */
export function createWorldUniforms(noise) {
  return {
    uNoise: { value: noise },
    uTime: { value: 0 },
    uSun: { value: new THREE.Vector3(-0.1, 0.2, -1).normalize() },
    uSunR: { value: 0.2 },
    // Вспышка затмения на больших моментах: 0..1
    uPulse: { value: 0 },
  };
}

/** Небо как функция направления. Пол зовёт её же для отражения, без мелких деталей. */
export const SKY_GLSL = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSun;
uniform float uSunR;
uniform float uTime;
uniform float uPulse;
vec3 dgHorizon(vec3 d) {
  float toward = max(dot(normalize(d.xz + 1e-5), normalize(uSun.xz)), 0.0);
  return vec3(0.0105, 0.0113, 0.0135) + vec3(0.034, 0.036, 0.041) * pow(toward, 14.0);
}
vec2 dgDisc(vec3 d) {
  vec3 sx = normalize(cross(uSun, vec3(0.0, 1.0, 0.0)));
  vec3 sy = cross(sx, uSun);
  // Направление «от солнца» уводим далеко, чтобы диск не появился за спиной
  return dot(d, uSun) > 0.0 ? vec2(dot(d, sx), dot(d, sy)) / uSunR : vec2(40.0);
}
vec3 dgSky(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(dgHorizon(d), vec3(0.0042, 0.0046, 0.0058), smoothstep(0.0, 0.5, h));
  vec2 p = dgDisc(d);
  float r = length(p);
  float ang = atan(p.y, p.x);
  float az = atan(d.x, -d.z);

  // Рваные полосы дыма, медленно плывут мимо диска
  vec2 q = vec2(az * 0.55 + uTime * 0.0035, h * 1.9);
  float n1 = texture2D(uNoise, q).r;
  float n2 = texture2D(uNoise, q * 2.3 + vec2(-uTime * 0.006, n1 * 0.35)).g;
  float smoke = smoothstep(0.4, 0.78, n1 * 0.6 + n2 * 0.5);

  // Солнце, почти закрытое тёмной луной: яркий серп слева сверху, оттуда же светит ключевой свет
  vec2 off = vec2(0.075, -0.065);
  float aa = 0.012;
  float sun = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
  float rm = length(p - off) / 0.965;
  float moon = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, rm);
  float crescent = sun * (1.0 - moon);
  // Корона: лучи разной длины плюс ровное свечение
  float ray = texture2D(uNoise, vec2(ang * 0.6366, r * 0.045 - uTime * 0.0025)).r;
  float ray2 = texture2D(uNoise, vec2(ang * 1.2732 + 0.3, r * 0.02 + uTime * 0.002)).g;
  float out1 = max(r - 1.0, 0.0);
  float side = 0.62 + 0.38 * cos(ang - 2.35);
  float corona = exp(-out1 * (5.5 - 2.0 * ray)) * (0.35 + 1.1 * ray * ray2) * side;
  float halo = exp(-out1 * 1.5) * 0.04 * side;
  float maria = texture2D(uNoise, p * 0.17 + 0.31).r * 0.6 + texture2D(uNoise, p * 0.5).g * 0.4;
  vec3 pale = vec3(0.93, 0.965, 1.0);
  vec3 body = pale * (0.014 + 0.05 * smoothstep(0.3, 0.75, maria) + 0.085 * pow(clamp(rm, 0.0, 1.0), 9.0) * side);
  float k = 1.0 + uPulse * 0.9;
  c = mix(c, body, moon * sun);
  c += pale * crescent * 2.3 * k * (1.0 - smoke * 0.55);
  c += pale * (corona * 0.5 + halo) * k * (1.0 - moon * sun) * (1.0 - smoke * 0.5);
  // Дым подсвечен затмением и чуть прикрывает низ диска
  float lit = exp(-out1 * 0.8);
  c = mix(c, vec3(0.010, 0.0108, 0.0128) + pale * 0.06 * lit * n2, smoke * 0.72 * smoothstep(0.75, 0.05, h));
  return c;
}
vec3 dgSkySoft(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(dgHorizon(d), vec3(0.0042, 0.0046, 0.0058), smoothstep(0.0, 0.5, h));
  vec2 p = dgDisc(d);
  float r = length(vec2(p.x, p.y * 0.8));
  float ring = exp(-abs(r - 1.0) * 5.0) * 0.55 + exp(-max(r - 1.0, 0.0) * 1.5) * 0.06;
  return c + vec3(0.93, 0.965, 1.0) * ring * (1.0 + uPulse);
}`;

export function createSky(uniforms) {
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Небо всегда на дальней плоскости и ездит вместе с камерой
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      ${SKY_GLSL}
      void main() {
        gl_FragColor = vec4(dgSky(normalize(vDir)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), mat);
  mesh.frustumCulled = false;
  // Последним среди непрозрачных: закрытые бойцами и камнем пиксели не считаются
  mesh.renderOrder = 50;
  return mesh;
}
