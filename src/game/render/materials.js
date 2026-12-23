/**
 * Свет на бойцах: холодный контур сзади, мягкая заливка со стороны камеры, отклик на искры.
 * Приём из Shinobi Duel, (c) 2026 Prasenjit Nayak, MIT. Здесь он живёт в материале,
 * а не в общих кусках шейдеров three.js, чтобы не задеть чужие сцены на сайте.
 */
import * as THREE from 'three';

/** Выше этого у бойца ничего нет: потолок для ткани выключен. */
export const LID_OFF = 9;

/** Юниформы одного бойца, общие для всех его материалов. */
export function createFighterUniforms(accent) {
  return {
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uAura: { value: 0 },
    uAuraColor: { value: accent.clone() },
    uGlow: { value: 1 },
    uClock: { value: 0 },
    uTwin: { value: 0 },
    uLid: { value: LID_OFF },
  };
}

const RIM_GLSL = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  float rimF = 1.0 - saturate(dot(geometryNormal, geometryViewDir));
  vec3 rimL = directionalLights[0].direction;
  float rimBack = saturate(dot(-geometryViewDir, rimL) * 0.5 + 0.5);
  float rimSide = smoothstep(-0.3, 0.5, dot(geometryNormal, rimL));
  vec3 rimTint = mix(material.diffuseColor, vec3(0.8), 0.6);
  reflectedLight.directDiffuse += directionalLights[0].color * rimTint * pow(rimF, 2.9)
    * rimSide * (0.25 + 0.75 * rimBack) * 0.62 * uRimK;
  // Вторая кромка, с тёмной стороны: силуэт не проваливается в фон
  reflectedLight.directDiffuse += vec3(0.62, 0.68, 0.8) * rimTint * pow(rimF, 2.6) * (1.0 - rimSide) * 0.3 * uRimK;
  float fillW = saturate(dot(geometryNormal, geometryViewDir) * 0.55 + 0.45);
  reflectedLight.indirectDiffuse += material.diffuseColor * vec3(0.40, 0.41, 0.44) * fillW
    * (0.72 + 0.28 * geometryNormal.y) * uRimK;
}
#endif
#if NUM_POINT_LIGHTS > 0
{
  IncidentLight bl;
  for (int bi = 0; bi < NUM_POINT_LIGHTS; bi++) {
    getPointLightInfo(pointLights[bi], geometryPosition, bl);
    float wrapL = saturate(dot(geometryNormal, bl.direction) * 0.5 + 0.5);
    reflectedLight.directDiffuse += material.diffuseColor * bl.color * wrapL * wrapL * 0.22;
  }
}
#endif`;

/**
 * Тело бойца. Цвет держится на форме, а не на яркости: пик света мягко прижат ниже порога свечения,
 * поэтому ни контровой свет, ни искры удара не превращают куртку в плоское пятно.
 */
const BODY_GLSL = /* glsl */ `
float dgRound = 1.0;
#if NUM_DIR_LIGHTS > 0
{
  // Кривизна, 1/м. Кромка нужна там, где форма уходит за край; плоский лист под скользящим углом
  // весь одна кромка и выглядел бы белёсым
  float bend = length(fwidth(nonPerturbedNormal)) / max(length(fwidth(vViewPosition)), 1e-5);
  dgRound = mix(0.12, 1.0, smoothstep(1.0, 5.0, bend));
  float rimF = 1.0 - saturate(dot(geometryNormal, geometryViewDir));
  vec3 rimL = directionalLights[0].direction;
  float rimBack = saturate(dot(-geometryViewDir, rimL) * 0.5 + 0.5);
  float rimSide = smoothstep(-0.3, 0.5, dot(geometryNormal, rimL));
  vec3 rimTint = mix(material.diffuseColor, vec3(0.8), 0.5);
  reflectedLight.directDiffuse += directionalLights[0].color * rimTint * pow(rimF, 3.2)
    * rimSide * (0.25 + 0.75 * rimBack) * 0.6 * uRimK * dgRound;
  // Вторая кромка, с тёмной стороны: силуэт не проваливается в фон
  reflectedLight.directDiffuse += vec3(0.62, 0.68, 0.8) * rimTint * pow(rimF, 2.8) * (1.0 - rimSide) * 0.3 * uRimK * dgRound;
  // Заливка сверху и со стороны камеры: складки и пластины остаются объёмными
  float form = saturate(dot(geometryNormal, vec3(0.28, 0.62, 0.73)) * 0.6 + 0.4);
  reflectedLight.indirectDiffuse += material.diffuseColor * vec3(0.56, 0.57, 0.60) * (0.15 + 0.85 * form * form) * uRimK;
  // Белые полосы студии скользят по тонким листьям и ткани
  reflectedLight.indirectSpecular *= mix(0.35, 1.0, dgRound);
}
#endif
#if NUM_POINT_LIGHTS > 0
{
  // Искры и спецприёмы светят на бойца в упор: сила ограничена, иначе он весь одного цвета
  IncidentLight bl;
  for (int bi = 0; bi < NUM_POINT_LIGHTS; bi++) {
    getPointLightInfo(pointLights[bi], geometryPosition, bl);
    float wrapL = saturate(dot(geometryNormal, bl.direction) * 0.5 + 0.5);
    reflectedLight.directDiffuse += material.diffuseColor * dgCap(bl.color) * wrapL * wrapL * 0.34;
  }
}
#endif`;

/** Что пишет тело в альфу кадра: во столько раз слабее на нём чужой свет. Свечение читает её в post.js. */
const BODY_ALPHA = 0.4;

/**
 * Смешивание для всего, что складывается со сценой светом: сила умножается на альфу кадра,
 * поэтому след и вспышка не прячут бойца. Саму альфу эффекты не трогают.
 */
export const GLOW = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.DstAlphaFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

const BODY_PARS = /* glsl */ `
vec3 dgCap(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b)) * 0.7); }
// До колена свет как есть, дальше плавно упирается в потолок
float dgKnee(float x) { return x < 0.4 ? x : 0.4 + 0.42 * (1.0 - exp((0.4 - x) / 0.42)); }`;

const NEUTRAL = createFighterUniforms(new THREE.Color(1, 1, 1));

/**
 * Невысокий потолок над упавшим: пола плаща держится на кости и после падения торчала бы доской.
 * Всё, что выше uLid, мягко ложится под него. Оружие не гнём.
 */
const LID_GLSL = /* glsl */ `
#ifdef USE_SKINNING
  if (uLid < ${LID_OFF.toFixed(1)}) {
    vec4 dgWorld = modelMatrix * vec4(transformed, 1.0);
    float dgOver = dgWorld.y - uLid;
    if (dgOver > 0.0) {
      dgWorld.y = uLid + 0.14 * (1.0 - exp(-dgOver / 0.14));
      transformed = (inverse(modelMatrix) * dgWorld).xyz;
    }
  }
#endif`;

/** Всё, что меняет тело во время боя: близкий цвет, аура, вспышка. Форма остаётся под каждым из них. */
function bodyShader(sh) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float uLid;')
    .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${LID_GLSL}`);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${BODY_PARS}`)
    .replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `#include <normal_fragment_maps>
      {
        // Нормаль смотрит туда же, куда видимая сторона: у тонких листов она бывает общей на обе,
        // и изнанка принимала бы контровой свет, стоя к нему спиной
        vec3 dgFace = cross(dFdx(vViewPosition), dFdy(vViewPosition));
        if (dot(dgFace, vViewPosition) < 0.0) dgFace = -dgFace;
        if (dot(nonPerturbedNormal, dgFace) < 0.0) {
          normal = -normal;
          nonPerturbedNormal = -nonPerturbedNormal;
        }
        vec3 dgView = normalize(vViewPosition);
        normal = normalize(normal + dgView * max(0.0, 0.03 - dot(normal, dgView)));
      }`,
    )
    // Точечный свет кладёт BODY_GLSL: мягко, без бликов и вдвое дешевле общего кода
    .replace(
      '#include <lights_fragment_begin>',
      THREE.ShaderChunk.lights_fragment_begin.replace('#if ( NUM_POINT_LIGHTS > 0 )', '#if 0'),
    )
    .replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      {
        vec3 lit = outgoingLight - totalEmissiveRadiance;
        float peak = max(lit.r, max(lit.g, lit.b));
        lit *= dgKnee(peak) / max(peak, 1e-4);
        float vf = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
        // Соперник похожего цвета: чуть темнее и в холодном стальном контуре. Цвет остаётся
        if (uTwin > 0.0) {
          lit *= 1.0 - 0.14 * uTwin;
          lit += vec3(0.5, 0.68, 0.9) * pow(vf, 3.0) * 0.95 * dgRound * uTwin;
        }
        // Аура спецприёма: цвет бежит по краю, а не заливает бойца целиком
        lit += uAuraColor * uAura * (pow(vf, 2.6) * 1.5 * dgRound + 0.02)
          * (0.75 + 0.25 * sin(uClock * 21.0 + vViewPosition.y * 9.0));
        // Удар: свои цвета ярче и горячая кромка. Заливки нет — силуэт и рисунок остаются
        lit = lit * (1.0 + 0.55 * uFlash) + uFlashColor * uFlash * (0.035 + 1.5 * vf * vf * vf * dgRound);
        outgoingLight = lit + totalEmissiveRadiance;
      }
      #include <opaque_fragment>`,
    )
    .replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>
      #ifdef OPAQUE
        gl_FragColor.a = ${BODY_ALPHA};
      #endif`,
    );
}

/**
 * Дописывает в материал контур и вспышки. Без юниформ бойца — только контур, для камней арены.
 * `extra` позволяет запасному бойцу добавить своё (шероховатость и свечение по вершинам),
 * не теряя остального.
 */
export function patchRim(material, uniforms, rim = 1, extra = null) {
  const list = Array.isArray(material) ? material : [material];
  const body = !!uniforms;
  list.forEach((mat) => {
    if (!mat.isMeshStandardMaterial || mat.userData.rim) return;
    mat.userData.rim = true;
    const u = uniforms || NEUTRAL;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u, { uRimK: { value: rim } });
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          uniform float uRimK;
          uniform float uFlash;
          uniform vec3 uFlashColor;
          uniform float uAura;
          uniform vec3 uAuraColor;
          uniform float uGlow;
          uniform float uClock;
          uniform float uTwin;`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>\n${body ? BODY_GLSL : RIM_GLSL}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uGlow;',
        );
      if (body) bodyShader(sh);
      if (extra) extra(sh);
    };
    mat.customProgramCacheKey = () => `ds-rim-${body ? 'body' : ''}-${extra ? extra.key : 0}`;
    mat.needsUpdate = true;
  });
}
