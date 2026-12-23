import * as THREE from 'three';
import { createSky, createWorldUniforms, SKY_GLSL } from './sky.js';
import { WORDMARK_RATIO, createWordmarkTexture } from './wordmark.js';
import { createNoiseTexture } from './noise.js';
import { disposeMaterial, disposeTree, rng } from './util.js';
import { ARENA_URL, loadGLB, remember } from './assets.js';
import { GLOW, patchRim } from './materials.js';

/** Слой, который видит камера отражения: бойцы, оружие, искры. */
export const REFLECT_LAYER = 1;
export const FOG_COLOR = new THREE.Color(0.026, 0.0278, 0.0325);
const FOG_DENSITY = 0.021;

const FOG_GLSL = /* glsl */ `
vec3 dgFog(vec3 c, vec3 toPixel, float density) {
  float dist = length(toPixel);
  float f = 1.0 - exp(-density * density * dist * dist);
  return mix(c, dgHorizon(toPixel / dist), f);
}`;

/**
 * Студия из lighting.js одной формулой (сферические гармоники второго порядка). Камень шершавый, разницы
 * со снимком окружения не видно, а десяток чтений текстуры на каждую точку экрана пропадает.
 * Поменяли полосы света в createEnvironment — пересчитайте и числа.
 */
const STUDIO_GLSL = /* glsl */ `
vec3 dgStudio(vec3 viewDir) {
  vec3 n = inverseTransformDirection(viewDir, viewMatrix);
  float e = 0.331 - 0.0935 * n.x + 0.3821 * n.y - 0.1571 * n.z - 0.0594 * n.x * n.y - 0.1133 * n.y * n.z
    + 0.0764 * n.x * n.z + 0.0361 * (3.0 * n.y * n.y - 1.0) - 0.0203 * (n.x * n.x - n.z * n.z);
  return vec3(0.93, 0.965, 1.0) * max(e, 0.0) * envMapIntensity;
}`;
const studioLight = (sh) => {
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${STUDIO_GLSL}`)
    .replace(
      '#include <lights_fragment_maps>',
      /* glsl */ `
      irradiance += PI * dgStudio(geometryNormal);
      radiance += dgStudio(normalize(mix(reflect(-geometryViewDir, geometryNormal), geometryNormal, 0.5)));`,
    );
};

/**
 * Мокрый чёрный камень: плиты, трещины, лужи, отражение неба и бойцов, знак в полу.
 * slab — материал площадки из arena.glb: тогда плиты и трещины берутся из его текстур,
 * швы — из геометрии, а длинные тени колонн — из запечённой карты света.
 */
function createFloorMaterial(world, wordmark, reflect, slab = null) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x191b1f,
    roughness: 0.62,
    metalness: 0,
  });
  mat.envMapIntensity = 0;
  mat.userData.uniforms = {
    ...world,
    uWord: { value: wordmark },
    uReflect: reflect.texture,
    uReflectM: reflect.matrix,
    uReflectK: reflect.strength,
    uWordK: { value: 1 },
    uJointK: { value: 1 },
  };
  if (slab) {
    mat.defines.SLAB = '';
    Object.assign(mat.userData.uniforms, {
      uSlabMap: { value: slab.map },
      uSlabNormal: { value: slab.normalMap },
      uSlabLight: { value: slab.aoMap },
    });
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, mat.userData.uniforms);
    studioLight(sh);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vW;
        varying vec4 vRefl;
        uniform mat4 uReflectM;
        #ifdef SLAB
          attribute vec2 uv1;
          attribute vec4 color;
          varying vec4 vSlab;
          varying float vShade;
        #endif`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
        vW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRefl = uReflectM * vec4(vW, 1.0);
        #ifdef SLAB
          vSlab = vec4(uv, uv1);
          vShade = color.r;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vW;
        varying vec4 vRefl;
        uniform sampler2D uWord;
        uniform sampler2D uReflect;
        uniform float uReflectK;
        uniform float uWordK;
        uniform float uJointK;
        #ifdef SLAB
          uniform sampler2D uSlabMap;
          uniform sampler2D uSlabNormal;
          uniform sampler2D uSlabLight;
          varying vec4 vSlab;
          varying float vShade;
        #endif
        vec3 gLight = vec3(1.0);
        ${SKY_GLSL}
        ${FOG_GLSL}
        float gWet;
        float gJoint;
        vec2 gBump;
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #ifdef SLAB
        {
          vec3 stone = texture2D(uSlabMap, vSlab.xy).rgb;
          vec2 sn = texture2D(uSlabNormal, vSlab.xy).xy * 2.0 - 1.0;
          gLight = texture2D(uSlabLight, vSlab.zw).rgb;
          // Плита повёрнута и отражена как угодно: оси её рисунка находим по производным
          vec2 px = dFdx(vW.xz), py = dFdy(vW.xz), ux = dFdx(vSlab.xy), uy = dFdy(vSlab.xy);
          float turn = sign(ux.x * uy.y - uy.x * ux.y);
          vec2 du = normalize((px * uy.y - py * ux.y) * turn + 1e-9);
          vec2 dv = normalize((py * ux.x - px * uy.x) * turn + 1e-9);
          float far = smoothstep(20.0, 5.0, length(vW - cameraPosition));
          vec4 nA = texture2D(uNoise, vW.xz * 0.11);
          vec4 nB = texture2D(uNoise, vW.xz * 0.53 + 0.37);
          float crack = smoothstep(0.13, 0.04, stone.r);
          gJoint = max(1.0 - vShade, crack);
          gWet = smoothstep(0.34, 0.68, nA.r * 0.8 + nB.g * 0.2) * (1.0 - gJoint * 0.6);
          diffuseColor.rgb = stone * 0.1 * vShade * (0.75 + 0.5 * nB.r) * mix(1.0, 0.5, gWet);
          // Нормаль наклонена к n, а gBump — это уклон: знак обратный
          gBump = -(du * sn.x - dv * sn.y) * far * 1.1;
        }
        #else
        {
          // Плиты вразбежку
          vec2 g = vW.xz / vec2(2.6, 1.7);
          float row = floor(g.y);
          g.x += mod(row, 2.0) * 0.5 + texture2D(uNoise, vec2(row * 0.137, 0.5)).a * 0.3;
          vec2 id = vec2(floor(g.x), row);
          vec2 f = abs(fract(g) - 0.5);
          vec2 fw = fwidth(g) * 1.2;
          vec2 jd = (0.5 - f) * vec2(2.6, 1.7);
          float jw = 0.018;
          gJoint = 1.0 - min(smoothstep(jw, jw + 0.02 + fw.x * 2.6, jd.x), smoothstep(jw, jw + 0.02 + fw.y * 1.7, jd.y));
          float far = smoothstep(26.0, 7.0, length(vW - cameraPosition));
          gJoint *= far * uJointK;
          vec4 nA = texture2D(uNoise, vW.xz * 0.11);
          vec4 nB = texture2D(uNoise, vW.xz * 0.53 + 0.37);
          float tone = texture2D(uNoise, id * 0.173 + 0.21).a;
          float crack = smoothstep(0.86, 0.93, nA.b) * smoothstep(0.35, 0.6, nB.r) * far;
          // Лужи лежат в низинах крупного шума
          gWet = smoothstep(0.3, 0.66, nA.r * 0.8 + nB.g * 0.2) * (1.0 - gJoint * 0.6);
          diffuseColor.rgb *= (0.62 + 0.42 * tone) * (0.72 + 0.5 * nB.r) * (1.0 - 0.8 * gJoint) * (1.0 - 0.65 * crack);
          diffuseColor.rgb *= mix(1.0, 0.55, gWet);
          vec2 e = vec2(0.03, 0.0);
          float h0 = nB.g;
          gBump = vec2(
            texture2D(uNoise, (vW.xz + e.xy * 4.0) * 0.53 + 0.37).g - h0,
            texture2D(uNoise, (vW.xz + e.yx * 4.0) * 0.53 + 0.37).g - h0) * far * 0.55;
        }
        #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.7, 0.3, gWet) + gJoint * 0.25;',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec3 wn = normalize(vec3(-gBump.x * mix(0.9, 0.12, gWet), 1.0, -gBump.y * mix(0.9, 0.12, gWet)));
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        {
          vec3 toP = vW - cameraPosition;
          vec3 vd = normalize(toP);
          outgoingLight *= gLight.r;
          float fres = 0.05 + 0.95 * pow(1.0 - max(dot(-vd, wn), 0.0), 4.0);
          float gloss = mix(0.36, 0.85, gWet) * (1.0 - gJoint * 0.95);
          vec3 rd = reflect(vd, normalize(mix(vec3(0.0, 1.0, 0.0), wn, 0.6)));
          rd.y = abs(rd.y);
          outgoingLight += dgSkySoft(rd) * fres * gloss * 0.8 * gLight.r;
          // Бойцы в мокром камне: резче у ног, размыто дальше
          vec2 ruv = vRefl.xy / vRefl.w + wn.xz * 0.05;
          float bl = mix(3.2, 1.3, gWet);
          vec3 refl = texture2D(uReflect, ruv, bl).rgb * 0.7 + texture2D(uReflect, ruv, bl + 2.0).rgb * 0.3;
          outgoingLight += min(refl, vec3(3.0)) * uReflectK * mix(0.3, 0.72, gWet) * (0.5 + fres) * (1.0 - gJoint);

          // Знак утоплен в камень: светятся дно букв и воздух над ними
          vec2 wuv = (vW.xz - vec2(0.0, -1.91)) / vec2(10.0, -5.6) + 0.5;
          if (wuv.x > 0.0 && wuv.x < 1.0 && wuv.y > 0.0 && wuv.y < 1.0) {
            vec3 word = texture2D(uWord, wuv).rgb;
            float breath = 0.82 + 0.18 * sin(uTime * 0.7 + vW.x * 0.35);
            float inner = word.r * (0.35 + 0.65 * smoothstep(0.35, 1.0, word.g));
            float wear = 0.55 + 0.45 * texture2D(uNoise, vW.xz * 0.21).r;
            outgoingLight = mix(outgoingLight, outgoingLight * 0.35, word.r);
            outgoingLight += vec3(0.9, 0.95, 1.0) * (inner * 0.2 + word.g * 0.02 + word.b * 0.015) * breath * wear * uWordK;
          }
          #ifdef SLAB
            // Длинные тени колонн гасят и отражение неба; торцы плит почти чёрные
            outgoingLight *= mix(0.6, 1.0, gLight.g) * smoothstep(0.0, 0.8, vShade);
          #endif
          outgoingLight = dgFog(outgoingLight, toP, ${FOG_DENSITY.toFixed(4)});
        }
        #include <opaque_fragment>`,
      )
      .replace(
        '#include <lights_fragment_end>',
        // Контровой свет на скользящем угле залил бы пол белым: оставляем только блики в лужах
        '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.05 + 0.2 * gWet;\nreflectedLight.directDiffuse *= mix(0.15, 1.1, gLight.g);',
      )
      .replace('#include <fog_fragment>', '');
  };
  return mat;
}

function createFloor(world, wordmark, reflect) {
  const mat = createFloorMaterial(world, wordmark, reflect);
  const geo = new THREE.PlaneGeometry(120, 90);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = -18;
  mesh.receiveShadow = true;
  mesh.renderOrder = 40;
  return mesh;
}

/**
 * Камень и металл арены из Blender: в вершинах запечены затенение (цвет) и видимость затмения (uv1.x).
 * Здесь к ним добавляются дымка, туман у подножия и мелкое зерно вблизи.
 */
function stoneShader(world, kind) {
  const metal = kind === 'metal';
  const extra = (sh) => {
    Object.assign(sh.uniforms, world);
    // Цепям и скобам нужны настоящие полосы света, камню хватает формулы
    if (!metal) studioLight(sh);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 uv1;\nvarying vec3 vW;\nvarying float vKey;',
      )
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvKey = uv1.x;',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vW;\nvarying float vKey;\n${SKY_GLSL}\n${FOG_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // Проекция не вырождается ни на стенах, ни на ступенях
        vec2 gp = vec2(vW.x + 0.5 * vW.z, vW.y + 0.8 * vW.z);
        diffuseColor.rgb *= (0.68 + 0.64 * texture2D(uNoise, gp * 0.9).g)
          * (0.75 + 0.5 * texture2D(uNoise, gp * 4.3).r);`,
      )
      // Затмение (первый направленный свет) перекрыто соседними камнями
      .replace(
        '#include <lights_fragment_begin>',
        THREE.ShaderChunk.lights_fragment_begin.replace(
          'getDirectionalLightInfo( directionalLight, directLight );',
          'getDirectionalLightInfo( directionalLight, directLight );\nif (UNROLLED_LOOP_INDEX == 0) directLight.color *= vKey;',
        ),
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        {
          vec3 toP = vW - cameraPosition;
          float dist = length(toP);
          float low = smoothstep(2.6, -1.2, vW.y) * smoothstep(11.0, 24.0, dist);
          outgoingLight = mix(outgoingLight, dgHorizon(toP / dist) * 1.15, 0.75 * low);
          // Дали светлее неба над ними: иначе на чёрном видны одни кромки
          float haze = 1.0 - exp(-pow(max(dist - 12.0, 0.0) * 0.045, 1.4));
          outgoingLight = mix(outgoingLight, dgHorizon(toP / dist) * 1.25 + 0.0035, haze * 0.85);
        }
        #include <opaque_fragment>`,
      );
    // Искры светят на камень только мягко, без бликов (это делает patchRim), а до дальних руин не достают
    sh.fragmentShader = sh.fragmentShader.replace('#if ( NUM_POINT_LIGHTS > 0 )', '#if 0');
    if (kind === 'far')
      sh.fragmentShader = sh.fragmentShader.replace('#if NUM_POINT_LIGHTS > 0', '#if 0');
  };
  extra.key = kind;
  return extra;
}

/** Монолиты, бордюр и висящие в воздухе обломки: одна пачка, один вызов отрисовки. */
function createStones(world) {
  const R = rng(77);
  const list = [];
  const add = (x, y, z, sx, sy, sz, ry, tilt, float) =>
    list.push({ x, y, z, sx, sy, sz, ry, tilt, float });
  // Дальние стелы расступаются перед затмением
  for (let i = 0; i < 26; i++) {
    const side = i & 1 ? 1 : -1;
    const k = Math.floor(i / 2) / 12;
    const z = -15 - k * 42 - R() * 5;
    // Коридор чист для обоих ракурсов: и в портрете, и в ландшафте затмение ничем не закрыто
    const d = 8 - z;
    const x = 1 - 0.21 * d + side * (0.31 * d + 1.5 + R() * 6);
    const h = 4.5 + R() * 8 + k * 6;
    add(x, h / 2 - 0.4, z, 1.1 + R() * 1.7, h, 0.9 + R(), R() * 0.7 - 0.35, (R() - 0.5) * 0.16, 0);
  }
  // Обломки у края площадки
  for (let i = 0; i < 17; i++) {
    if (R() < 0.18) continue;
    const x = (i - 8) * 1.75;
    const h = 0.16 + R() ** 2 * 0.5;
    add(
      x + R() * 0.7,
      h / 2 - 0.03,
      -7.6 - R() * 1.6,
      0.4 + R() * 0.9,
      h,
      0.35 + R() * 0.4,
      R() * 3,
      (R() - 0.5) * 0.3,
      0,
    );
  }
  // Обломки, зависшие над горизонтом
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const s = 0.12 + R() ** 2 * 0.7;
    add(
      -5 + Math.cos(a) * (9 + R() * 9),
      2.6 + R() * 7,
      -16 - R() * 12,
      s * 1.4,
      s,
      s,
      R() * 6,
      R() * 2,
      0.4 + R(),
    );
  }
  const base = new THREE.CylinderGeometry(0.5, 0.62, 1, 5, 4).toNonIndexed();
  const p = base.attributes.position;
  // Пятигранный столб с косым сколом наверху; грани остаются прямыми, как у обелиска
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const h =
      Math.sin(Math.round(y * 40) * 12.9 + Math.round(x * 40) * 7.3 + Math.round(z * 40) * 3.1) *
      43758.5;
    const n = h - Math.floor(h);
    const top = y > 0.45 ? 1 : 0;
    p.setXYZ(
      i,
      x + (n - 0.5) * 0.05,
      y + top * (x * 0.16 + z * 0.1 + (n - 0.5) * 0.05),
      z + (n - 0.5) * 0.05,
    );
  }
  base.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    uniforms: world,
    vertexShader: /* glsl */ `
      attribute float aFloat;
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vW;
      varying vec3 vL;
      void main() {
        vec3 q = position;
        vec4 w = instanceMatrix * vec4(q, 1.0);
        w.y += aFloat * 0.35 * sin(uTime * 0.35 + aFloat * 40.0);
        vN = normalize(mat3(instanceMatrix) * normal);
        vW = w.xyz;
        vL = q;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vW;
      varying vec3 vL;
      ${SKY_GLSL}
      ${FOG_GLSL}
      void main() {
        vec3 n = normalize(vN);
        vec3 toP = vW - cameraPosition;
        vec3 vd = normalize(toP);
        float g = texture2D(uNoise, vec2(vW.x + vW.z, vW.y) * 0.17).g;
        // Свет сзади: горят только грани, повёрнутые к затмению, и верхние кромки
        float back = max(dot(n, normalize(uSun + vec3(-0.35, 0.55, 0.0))), 0.0);
        float edge = pow(1.0 - abs(dot(n, -vd)), 3.0);
        vec3 c = vec3(0.0062, 0.0066, 0.0078) * (0.6 + 0.8 * g);
        c += vec3(0.5, 0.52, 0.56) * back * back * (0.35 + 0.65 * g) * 0.17;
        c += vec3(0.16, 0.17, 0.19) * edge * 0.16;
        // Подножие тонет в дымке
        c = mix(c, dgHorizon(vd) * 1.15, 0.65 * smoothstep(1.6, 0.0, vW.y) * smoothstep(9.0, 22.0, length(toP)));
        gl_FragColor = vec4(dgFog(c, toP, ${(FOG_DENSITY * 0.92).toFixed(4)}), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(base, mat, list.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const floats = new Float32Array(list.length);
  list.forEach((s, i) => {
    q.setFromEuler(e.set(s.float ? s.tilt : 0, s.ry, s.tilt));
    mesh.setMatrixAt(i, m.compose(pos.set(s.x, s.y, s.z), q, sc.set(s.sx, s.sy, s.sz)));
    floats[i] = s.float;
  });
  base.setAttribute('aFloat', new THREE.InstancedBufferAttribute(floats, 1));
  mesh.frustumCulled = false;
  mesh.renderOrder = 30;
  return mesh;
}

/** Знак DARKGAME WORLD на горизонте: тёмные буквы, подсвеченные сзади. */
function createSign(world, wordmark) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...world, uWord: { value: wordmark } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vW;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vW;
      uniform sampler2D uWord;
      ${SKY_GLSL}
      void main() {
        vec3 w = texture2D(uWord, vUv).rgb;
        float drift = texture2D(uNoise, vW.xy * vec2(0.03, 0.06) + vec2(uTime * 0.008, 0.0)).r;
        float glow = (w.g * 0.24 + w.b * 0.2) * (0.55 + 0.75 * drift) * (1.0 + uPulse);
        // Верхняя кромка буквы ловит свет затмения
        float top = clamp(w.r - texture2D(uWord, vUv + vec2(-0.002, 0.014)).r, 0.0, 1.0);
        vec3 face = vec3(0.012, 0.0128, 0.015) + vec3(0.55, 0.58, 0.62) * top;
        vec3 halo = vec3(0.62, 0.65, 0.7) * glow;
        float a = w.r;
        gl_FragColor = vec4(mix(halo, face, a), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Предумноженная альфа: буквы закрывают фон, свечение складывается
        gl_FragColor.rgb = max(gl_FragColor.rgb, 0.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 16 * WORDMARK_RATIO), mat);
  mesh.position.set(0, 1.75, -30);
  mesh.renderOrder = -5;
  return mesh;
}

/** Дым: несколько мягких полотен в одной геометрии, от дальних к ближним. */
function createSmoke(world, max) {
  const cards = [
    // x, y, z, ширина, высота, плотность, зерно
    [-7, 1.1, -13, 26, 4.4, 0.5, 0.1],
    [6, 0.9, -9.5, 24, 3.2, 0.42, 0.45],
    [-3, 1.6, -20, 40, 6.5, 0.55, 0.72],
    [2, 0.35, -5.2, 22, 1.7, 0.3, 0.23],
    [-6, 0.45, -3.2, 16, 1.5, 0.2, 0.61],
    [1, 0.1, 2.3, 15, 1.3, 0.13, 0.88],
  ]
    .slice(0, max)
    .sort((a, b) => a[2] - b[2]);
  const pos = [];
  const uv = [];
  const info = [];
  const idx = [];
  cards.forEach(([x, y, z, w, h, k, seed], i) => {
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].forEach(([cx, cy]) => {
      pos.push(x + (cx * w) / 2, y + (cy * h) / 2, z);
      uv.push(cx, cy);
      info.push(k, seed, w / h);
    });
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 3));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: world,
    vertexShader: /* glsl */ `
      attribute vec3 aInfo;
      varying vec2 vUv;
      varying vec3 vInfo;
      varying vec3 vW;
      void main() {
        vUv = uv;
        vInfo = aInfo;
        vW = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vInfo;
      varying vec3 vW;
      ${SKY_GLSL}
      void main() {
        vec2 q = vec2(vUv.x * vInfo.z * 0.09, vUv.y * 0.13) + vInfo.y;
        float a = texture2D(uNoise, q + vec2(uTime * 0.009, 0.0)).r;
        float b = texture2D(uNoise, q * 2.1 + vec2(uTime * 0.016, a * 0.3 - uTime * 0.004)).g;
        float body = smoothstep(0.34, 0.82, a * 0.55 + b * 0.55);
        float soft = (1.0 - vUv.x * vUv.x) * (1.0 - smoothstep(-0.55, 1.0, vUv.y)) * smoothstep(-1.0, -0.72, vUv.y + 0.02);
        vec3 vd = normalize(vW - cameraPosition);
        vec3 c = dgHorizon(vd) * (1.3 + 1.6 * b) + vec3(0.011);
        gl_FragColor = vec4(c, body * soft * vInfo.x);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -4;
  return mesh;
}

/** Пыль: двигается целиком в вершинном шейдере, процессор её не трогает. */
function createDust(world, max) {
  const R = rng(5);
  const pos = new Float32Array(max * 3);
  const seed = new Float32Array(max);
  for (let i = 0; i < max; i++) {
    pos[i * 3] = (R() - 0.5) * 18;
    pos[i * 3 + 1] = R() * 7;
    pos[i * 3 + 2] = -9 + R() * 12;
    seed[i] = R();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = { ...world, uPx: { value: 800 }, uK: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform float uPx;
      varying float vA;
      void main() {
        vec3 p = position;
        float s = aSeed * 6.2831;
        p.x = mod(p.x + 9.0 + uTime * (0.08 + aSeed * 0.16) + sin(uTime * 0.3 + s) * 0.3, 18.0) - 9.0;
        p.y = mod(p.y + uTime * (0.03 + 0.05 * fract(aSeed * 7.3)) + sin(uTime * 0.5 + s * 3.0) * 0.12, 7.0);
        p.z += sin(uTime * 0.21 + s * 2.0) * 0.4;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float px = uPx * (0.008 + 0.017 * fract(aSeed * 13.7) * fract(aSeed * 3.1)) / -mv.z;
        gl_PointSize = clamp(px, 1.0, 14.0);
        float tw = 0.55 + 0.45 * sin(uTime * (0.6 + aSeed) + s * 5.0);
        vA = tw * min(px, 1.0) * smoothstep(0.0, 0.6, p.y) * smoothstep(7.0, 5.0, p.y) * smoothstep(1.0, 3.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      uniform float uK;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = exp(-r * r * 3.0) * vA * uK;
        gl_FragColor = vec4(vec3(0.62, 0.66, 0.72) * a * 0.6, 1.0);
        #include <colorspace_fragment>
      }`,
    ...GLOW,
  });
  const mesh = new THREE.Points(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

export class Arena {
  constructor(scene, tier) {
    this.group = new THREE.Group();
    this.files = new Map();
    this.noise = createNoiseTexture();
    this.wordmark = createWordmarkTexture();
    this.world = createWorldUniforms(this.noise);
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;
    this.reflect = {
      texture: { value: this.black },
      matrix: { value: new THREE.Matrix4() },
      strength: { value: 0 },
    };
    this.floor = createFloor(this.world, this.wordmark, this.reflect);
    this.stones = createStones(this.world);
    this.sign = createSign(this.world, this.wordmark);
    this.sky = createSky(this.world);
    this.smoke = createSmoke(this.world, 6);
    this.dust = createDust(this.world, 520);
    this.group.add(this.floor, this.stones, this.sign, this.sky, this.smoke, this.dust);
    scene.add(this.group);
    scene.fog = null;
    this.pulse = 0;
    this.setTier(tier);
  }

  setTier(tier) {
    this.dust.geometry.setDrawRange(0, tier.dust);
    this.smoke.geometry.setDrawRange((6 - tier.smoke) * 3, tier.smoke * 6);
    this.small = tier.name !== 'low';
    this.details?.forEach((o) => {
      o.visible = this.small;
    });
  }

  /**
   * Арена из Blender, `arena.glb`. Имена узлов: `replace_floor` — площадка, встроенный пол уходит вниз
   * и становится чёрной водой вокруг неё; `replace_stones` прячет встроенные камни; `detail_*` не рисуются
   * на low; `float_*` медленно качаются в воздухе.
   */
  async loadModel() {
    if (!ARENA_URL) return;
    const gltf = await remember(this.files, 'arena', () => loadGLB(ARENA_URL));
    if (!gltf || this.model || !this.group) return;
    this.model = gltf.scene;
    this.details = [];
    this.floats = [];
    const shaders = {};
    const shader = (kind) => {
      shaders[kind] ||= stoneShader(this.world, kind);
      return shaders[kind];
    };
    this.model.traverse((o) => {
      if (o.name === 'replace_stones') this.stones.visible = false;
      if (o.name.startsWith('detail_')) this.details.push(o);
      if (o.name.startsWith('float_')) this.floats.push({ o, y: o.position.y });
      if (!o.isMesh) return;
      if (o.name === 'replace_floor') this.usePlatform(o);
      else {
        o.renderOrder = 30;
        const metal = o.material.metalness > 0.4;
        // Свой материал: камень один на все узлы, а шейдер далей короче
        if (o.name === 'far') o.material = o.material.clone();
        patchRim(
          o.material,
          null,
          0.35,
          shader(metal ? 'metal' : o.name === 'far' ? 'far' : 'stone'),
        );
      }
      [o.material.map, o.material.normalMap].forEach((t) => {
        if (t) t.anisotropy = 4;
      });
    });
    this.details.forEach((o) => {
      o.visible = this.small;
    });
    this.group.add(this.model);
  }

  /** Площадка получает мокрый камень встроенного пола, а сам он опускается и темнеет до воды. */
  usePlatform(mesh) {
    const slab = mesh.material;
    this.slab = slab;
    mesh.material = createFloorMaterial(this.world, this.wordmark, this.reflect, slab);
    [slab.map, slab.normalMap].forEach((t) => {
      t.anisotropy = 8;
    });
    mesh.receiveShadow = true;
    mesh.renderOrder = 40;
    const water = this.floor.material.userData.uniforms;
    water.uJointK.value = 0;
    water.uWord.value = this.black;
    this.floor.position.y = -1.25;
    this.floor.renderOrder = 45;
  }

  /** Композиция кадра: где висит затмение и какого оно размера. */
  /** @param signWidth ширина знака на горизонте в метрах */
  setComposition(azimuth, elevation, radius, signWidth) {
    this.world.uSun.value
      .set(
        Math.sin(azimuth) * Math.cos(elevation),
        Math.sin(elevation),
        -Math.cos(azimuth) * Math.cos(elevation),
      )
      .normalize();
    this.world.uSunR.value = radius;
    const d = 30;
    const k = signWidth / this.sign.geometry.parameters.width;
    this.sign.scale.setScalar(k);
    this.sign.position.set(Math.sin(azimuth) * d, 0.1 + 2.1 * k, -Math.cos(azimuth) * d);
    this.sign.rotation.y = -azimuth;
  }

  setSize(heightPx) {
    this.dust.material.uniforms.uPx.value = heightPx;
  }

  flare(k) {
    this.pulse = Math.max(this.pulse, k);
  }

  update(dt) {
    // Час с лишним на странице не должен портить точность шума
    this.world.uTime.value = (this.world.uTime.value + dt) % 3600;
    this.pulse *= Math.exp(-dt / 0.45);
    this.world.uPulse.value = this.pulse;
    this.floats?.forEach(({ o, y }, i) => {
      o.position.y = y + 0.14 * Math.sin(this.world.uTime.value * (0.31 + i * 0.07) + i * 2);
    });
  }

  dispose() {
    this.group.removeFromParent();
    disposeTree(this.group);
    this.group = null;
    this.noise.dispose();
    this.wordmark.dispose();
    this.black.dispose();
    if (this.slab) disposeMaterial(this.slab);
  }
}
