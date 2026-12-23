import * as THREE from 'three';
import { B, BONES, PARENT } from './rig.js';
import { MeshBuilder, between, mat4, vertexMaterialPatch } from './meshBuilder.js';
import { patchRim } from './materials.js';
import { rng } from './util.js';
import { addWeapons } from './weapons.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

function joints(w) {
  const sh = 0.165 * (0.55 + 0.45 * w);
  const leg = 0.092 * (0.7 + 0.3 * w);
  return {
    Hips: [0, 0.98, 0],
    Spine: [0, 1.08, 0],
    Spine1: [0, 1.2, 0],
    Spine2: [0, 1.31, 0],
    Neck: [0, 1.485, -0.005],
    Head: [0, 1.57, 0.012],
    LeftShoulder: [0.05, 1.43, 0],
    LeftArm: [sh, 1.425, 0],
    LeftForeArm: [sh + 0.275, 1.425, 0],
    LeftHand: [sh + 0.53, 1.425, 0],
    RightShoulder: [-0.05, 1.43, 0],
    RightArm: [-sh, 1.425, 0],
    RightForeArm: [-sh - 0.275, 1.425, 0],
    RightHand: [-sh - 0.53, 1.425, 0],
    LeftUpLeg: [leg, 0.93, 0],
    LeftLeg: [leg, 0.505, 0.008],
    LeftFoot: [leg, 0.085, -0.012],
    LeftToeBase: [leg, 0.03, 0.12],
    RightUpLeg: [-leg, 0.93, 0],
    RightLeg: [-leg, 0.505, 0.008],
    RightFoot: [-leg, 0.085, -0.012],
    RightToeBase: [-leg, 0.03, 0.12],
  };
}

function zones(look) {
  const deep = mix(look.suit, '#07080c', 0.35);
  return {
    suit: { color: deep, rough: 0.66 },
    suit2: { color: mix(look.suit, look.armor, 0.14), rough: 0.6 },
    armor: { color: look.armor, rough: 0.33, metal: 0.42 },
    armor2: { color: mix(look.armor, look.suit, 0.55), rough: 0.38, metal: 0.5 },
    dark: { color: mix(look.suit, '#0b0c10', 0.6), rough: 0.36, metal: 0.55 },
    trim: { color: mix(look.trim, look.armor, 0.22), rough: 0.26, metal: 0.8 },
    glow: { color: look.glow, rough: 0.4, glow: 2.6 },
    leaf: { color: '#3E8A45', rough: 0.45 },
    wood: { color: '#5B3A28', rough: 0.85 },
    ice: { color: '#D9F6FF', rough: 0.12, metal: 0.1, glow: 0.18 },
    cream: { color: '#FFF1D6', rough: 0.45 },
  };
}

/** Тело: ноги, руки, торс и голова с плавными весами на сгибах. */
function sculptBody(b, J, z, w) {
  const seg = 14;
  const ring = (c, ru, rv, weights, zone, sq = 0) => ({
    c,
    u: V(ru, 0, 0),
    v: V(0, 0, rv),
    w: weights,
    z: zone,
    sq,
  });

  // Торс: таз, талия, грудная клетка, шея
  const t = (y, zc, rx, rz, weights, zone, sq = 0.25) =>
    ring(V(0, y, zc), rx * w, rz * (0.6 + 0.4 * w), weights, zone, sq);
  b.loft(
    [
      t(0.86, 0.0, 0.07, 0.075, [[B.Hips, 1]], z.suit),
      t(0.89, 0.0, 0.128, 0.105, [[B.Hips, 1]], z.suit),
      t(0.95, -0.004, 0.156, 0.118, [[B.Hips, 1]], z.suit),
      t(
        1.015,
        0.0,
        0.147,
        0.108,
        [
          [B.Hips, 0.7],
          [B.Spine, 0.3],
        ],
        z.suit,
      ),
      t(
        1.085,
        0.004,
        0.13,
        0.096,
        [
          [B.Spine, 0.8],
          [B.Hips, 0.2],
        ],
        z.suit,
      ),
      t(
        1.15,
        0.008,
        0.129,
        0.094,
        [
          [B.Spine, 0.5],
          [B.Spine1, 0.5],
        ],
        z.suit2,
      ),
      t(
        1.22,
        0.012,
        0.142,
        0.104,
        [
          [B.Spine1, 0.8],
          [B.Spine2, 0.2],
        ],
        z.suit2,
      ),
      t(
        1.3,
        0.016,
        0.164,
        0.118,
        [
          [B.Spine2, 0.75],
          [B.Spine1, 0.25],
        ],
        z.suit2,
        0.35,
      ),
      t(1.375, 0.012, 0.18, 0.12, [[B.Spine2, 1]], z.suit, 0.4),
      t(1.43, 0.002, 0.165, 0.1, [[B.Spine2, 1]], z.suit, 0.35),
      t(
        1.47,
        -0.006,
        0.105,
        0.078,
        [
          [B.Spine2, 0.8],
          [B.Neck, 0.2],
        ],
        z.suit,
      ),
      t(1.5, -0.006, 0.062, 0.062, [[B.Neck, 1]], z.dark),
      t(
        1.57,
        0.004,
        0.054,
        0.058,
        [
          [B.Neck, 0.5],
          [B.Head, 0.5],
        ],
        z.dark,
      ),
    ],
    22,
  );

  // Голова: гладкий шлем-маска
  const hd = (y, zc, rx, rz, zone, sq = 0.15) => ring(V(0, y, zc), rx, rz, [[B.Head, 1]], zone, sq);
  b.loft(
    [
      hd(1.555, 0.03, 0.03, 0.035, z.dark),
      hd(1.572, 0.03, 0.054, 0.064, z.dark),
      hd(1.602, 0.024, 0.069, 0.084, z.dark),
      hd(1.64, 0.016, 0.079, 0.097, z.dark),
      hd(1.68, 0.01, 0.084, 0.102, z.suit),
      hd(1.72, 0.004, 0.083, 0.1, z.suit),
      hd(1.758, -0.004, 0.072, 0.088, z.suit),
      hd(1.786, -0.01, 0.05, 0.062, z.suit),
      hd(1.8, -0.012, 0.018, 0.024, z.suit),
    ],
    20,
  );

  [1, -1].forEach((s) => {
    const [up, lo, foot, toe] =
      s > 0
        ? [B.LeftUpLeg, B.LeftLeg, B.LeftFoot, B.LeftToeBase]
        : [B.RightUpLeg, B.RightLeg, B.RightFoot, B.RightToeBase];
    const x = J.LeftUpLeg[0] * s;
    const lw = 0.72 + 0.28 * w;
    const L = (y, zc, r, weights, zone, k = 1) =>
      ring(V(x, y, zc), r * lw, r * lw * k, weights, zone, 0.1);
    b.loft(
      [
        L(
          0.955,
          0.0,
          0.07,
          [
            [up, 0.5],
            [B.Hips, 0.5],
          ],
          z.suit,
        ),
        L(
          0.9,
          0.0,
          0.098,
          [
            [up, 0.75],
            [B.Hips, 0.25],
          ],
          z.suit,
        ),
        L(0.82, 0.006, 0.1, [[up, 1]], z.suit, 1.08),
        L(0.72, 0.012, 0.091, [[up, 1]], z.suit, 1.1),
        L(0.62, 0.012, 0.077, [[up, 1]], z.suit2, 1.05),
        L(
          0.555,
          0.012,
          0.064,
          [
            [up, 0.8],
            [lo, 0.2],
          ],
          z.suit2,
        ),
        L(
          0.505,
          0.012,
          0.061,
          [
            [up, 0.5],
            [lo, 0.5],
          ],
          z.dark,
          1.05,
        ),
        L(
          0.455,
          0.004,
          0.059,
          [
            [up, 0.15],
            [lo, 0.85],
          ],
          z.dark,
        ),
        L(0.39, -0.012, 0.068, [[lo, 1]], z.suit, 1.1),
        L(0.3, -0.014, 0.062, [[lo, 1]], z.suit, 1.08),
        L(0.2, -0.01, 0.047, [[lo, 1]], z.suit),
        L(
          0.12,
          -0.01,
          0.042,
          [
            [lo, 0.8],
            [foot, 0.2],
          ],
          z.dark,
        ),
        L(0.07, -0.01, 0.043, [[foot, 1]], z.dark),
      ],
      seg,
    );
    // Ботинок лежит вдоль Z
    const S = (zz, y, rx, ry, bone) => ({
      c: V(x, y, zz),
      u: V(rx, 0, 0),
      v: V(0, ry, 0),
      w: [[bone, 1]],
      z: z.dark,
      sq: 0.45,
    });
    b.loft(
      [
        S(-0.078, 0.05, 0.022, 0.03, foot),
        S(-0.062, 0.05, 0.042, 0.048, foot),
        S(-0.01, 0.055, 0.05, 0.053, foot),
        S(0.055, 0.044, 0.053, 0.042, foot),
        S(0.11, 0.034, 0.056, 0.032, toe),
        S(0.165, 0.028, 0.048, 0.026, toe),
        S(0.195, 0.024, 0.024, 0.016, toe),
      ],
      14,
    );

    const [cl, ar, fo, ha] =
      s > 0
        ? [B.LeftShoulder, B.LeftArm, B.LeftForeArm, B.LeftHand]
        : [B.RightShoulder, B.RightArm, B.RightForeArm, B.RightHand];
    const sx = J.LeftArm[0];
    const y0 = 1.425;
    const aw = 0.62 + 0.38 * w;
    const A = (dx, r, weights, zone, k = 1, dz = 0) => ({
      c: V(s * (sx + dx), y0, dz),
      u: V(0, r * aw * k, 0),
      v: V(0, 0, r * aw),
      w: weights,
      z: zone,
      sq: 0.1,
    });
    b.loft(
      [
        A(
          -0.075,
          0.05,
          [
            [cl, 0.6],
            [B.Spine2, 0.4],
          ],
          z.suit,
        ),
        A(
          -0.03,
          0.073,
          [
            [cl, 0.45],
            [ar, 0.55],
          ],
          z.suit,
        ),
        A(0.025, 0.077, [[ar, 1]], z.suit),
        A(0.09, 0.067, [[ar, 1]], z.suit, 1.08),
        A(0.17, 0.06, [[ar, 1]], z.suit2, 1.1),
        A(
          0.235,
          0.048,
          [
            [ar, 0.8],
            [fo, 0.2],
          ],
          z.suit2,
        ),
        A(
          0.275,
          0.045,
          [
            [ar, 0.5],
            [fo, 0.5],
          ],
          z.dark,
        ),
        A(
          0.315,
          0.047,
          [
            [ar, 0.15],
            [fo, 0.85],
          ],
          z.dark,
        ),
        A(0.37, 0.052, [[fo, 1]], z.suit),
        A(0.45, 0.043, [[fo, 1]], z.suit),
        A(
          0.52,
          0.033,
          [
            [fo, 0.7],
            [ha, 0.3],
          ],
          z.dark,
        ),
        A(0.545, 0.035, [[ha, 1]], z.dark),
      ],
      seg,
    );
    // Кисть в перчатке: ладонь, четыре согнутых пальца и большой поверх них
    const H = (dx, ry, rz) => ({
      c: V(s * (sx + dx), y0, 0.004),
      u: V(0, ry * aw, 0),
      v: V(0, 0, rz * aw),
      w: [[ha, 1]],
      z: z.dark,
      sq: 0.5,
    });
    b.loft(
      [
        H(0.53, 0.032, 0.036),
        H(0.55, 0.036, 0.046),
        H(0.59, 0.034, 0.05),
        H(0.62, 0.028, 0.048),
        H(0.628, 0.018, 0.04),
      ],
      14,
    );
    const finger = (pts, r) =>
      b.loft(
        pts.map((p, i) => {
          const d = V(0, 0, 0)
            .subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)])
            .normalize();
          const u = V(0, 0, 1)
            .cross(d)
            .normalize()
            .multiplyScalar(r * (i === pts.length - 1 ? 0.55 : 1));
          return {
            c: p,
            u,
            v: d
              .cross(u)
              .normalize()
              .multiplyScalar(r * (i === pts.length - 1 ? 0.55 : 1)),
            w: [[ha, 1]],
            z: z.dark,
          };
        }),
        7,
      );
    for (let i = 0; i < 4; i++) {
      const zz = 0.036 - i * 0.0235;
      const o = s * (sx + 0.6 - Math.abs(i - 1.4) * 0.005);
      finger(
        [
          V(o, y0 + 0.014, zz),
          V(o + s * 0.038, y0 + 0.01, zz),
          V(o + s * 0.053, y0 - 0.018, zz),
          V(o + s * 0.036, y0 - 0.046, zz),
          V(o + s * 0.008, y0 - 0.047, zz),
        ],
        0.0135 * aw,
      );
    }
    const o = s * sx;
    finger(
      [
        V(o + s * 0.553, y0 - 0.008, 0.04),
        V(o + s * 0.59, y0 - 0.026, 0.058),
        V(o + s * 0.627, y0 - 0.044, 0.044),
        V(o + s * 0.634, y0 - 0.052, 0.016),
      ],
      0.0145 * aw,
    );
  });
}

/** Обвод торса для пластин: высота, сдвиг вперёд, полуширина, полуглубина. */
const TORSO = [
  [0.9, 0, 0.132, 0.108],
  [0.95, -0.004, 0.158, 0.119],
  [1.015, 0, 0.148, 0.109],
  [1.085, 0.004, 0.131, 0.097],
  [1.15, 0.008, 0.13, 0.095],
  [1.22, 0.012, 0.143, 0.105],
  [1.3, 0.016, 0.165, 0.119],
  [1.375, 0.012, 0.18, 0.12],
  [1.43, 0.002, 0.165, 0.1],
  [1.475, -0.006, 0.1, 0.075],
];

/** Пластины брони поверх тела: дают силуэт и ловят контурный свет. */
function sculptArmor(b, J, z, w) {
  const d = 0.6 + 0.4 * w;
  const { PI } = Math;
  const torso = (y, a, lift) => {
    let i = 0;
    while (i < TORSO.length - 2 && TORSO[i + 1][0] < y) i++;
    const [p, q] = [TORSO[i], TORSO[i + 1]];
    let t = Math.min(1, Math.max(0, (y - p[0]) / (q[0] - p[0])));
    t = t * t * (3 - 2 * t);
    const at = (k) => p[k] + (q[k] - p[k]) * t;
    const e = 0.86;
    const c = Math.cos(a);
    const n = Math.sin(a);
    return V(
      Math.sign(c) * Math.abs(c) ** e * (at(2) * w + lift),
      y,
      at(1) + Math.sign(n) * Math.abs(n) ** e * (at(3) * d + lift),
    );
  };
  // Две половины нагрудника: грудь выпуклая, низ скошен к середине
  [1, -1].forEach((s) => {
    b.plate(
      (t, q, lift) => {
        const a = PI / 2 - s * (0.05 + q * (1.32 - 0.25 * t));
        const y = 1.272 + 0.03 * q - 0.03 * (1 - q) ** 2 + t * (0.15 - 0.02 * q);
        const bulge =
          Math.sin(PI * Math.min(1, t * 0.95 + 0.05)) *
          Math.sin(PI * Math.min(1, q * 0.8 + 0.12)) *
          0.026;
        return torso(y, a, lift + bulge);
      },
      B.Spine2,
      z.armor,
      z.trim,
      { ns: 8, nq: 12, lift: 0.012 },
    );
    // Лопатки
    b.plate(
      (t, q, lift) =>
        torso(1.27 + t * 0.15, -PI / 2 + s * (0.06 + q * 1.15), lift + 0.01 * Math.sin(PI * t)),
      B.Spine2,
      z.armor2,
      z.trim,
      { ns: 6, nq: 8 },
    );
    // Рёбра по бокам
    [0, 1].forEach((i) =>
      b.plate(
        (t, q, lift) =>
          torso(1.165 + i * 0.056 + t * 0.043 + 0.02 * q, PI / 2 - s * (0.72 + q * 0.95), lift),
        i ? B.Spine1 : B.Spine,
        z.armor2,
        null,
        { ns: 3, nq: 8, lift: 0.01 },
      ),
    );
    // Набедренная юбка
    b.plate(
      (t, q, lift) => {
        const p = torso(1.02 - t * 0.02, PI / 2 - s * (0.62 + q * 1.35), lift + t * 0.035);
        p.y -= t * (0.15 - 0.05 * Math.abs(q - 0.45));
        return p;
      },
      B.Hips,
      z.armor,
      z.trim,
      { ns: 5, nq: 9, lift: 0.016 },
    );
  });
  // Пресс: три ламели внахлёст
  [0, 1, 2].forEach((i) =>
    b.plate(
      (t, q, lift) =>
        torso(
          1.075 + i * 0.057 + t * 0.052 - 0.012 * Math.sin(PI * q),
          PI / 2 - 0.62 + q * 1.24,
          lift + 0.006 * (1 - t),
        ),
      i < 1 ? B.Spine : B.Spine1,
      i % 2 ? z.armor2 : z.armor,
      null,
      { ns: 4, nq: 10, lift: 0.011 },
    ),
  );
  // Передний щиток пояса
  b.plate(
    (t, q, lift) => {
      const p = torso(1.03 - t * 0.02, PI / 2 - 0.36 + q * 0.72, lift);
      p.y -= t * (0.17 - 0.13 * Math.abs(q - 0.5) * 2);
      p.x *= 1 - t * 0.25;
      p.z += t * 0.012;
      return p;
    },
    B.Hips,
    z.armor2,
    z.trim,
    { ns: 6, nq: 8, lift: 0.024 },
  );
  // Пояс и пряжка
  b.plate((t, q, lift) => torso(1.012 + t * 0.036, q * PI * 2, lift), B.Hips, z.dark, null, {
    ns: 3,
    nq: 32,
    lift: 0.019,
  });
  b.add(
    new THREE.OctahedronGeometry(0.034),
    mat4(0, 1.03, 0.142 * d, 1.1, 1.25, 0.55),
    z.glow,
    B.Hips,
  );

  [1, -1].forEach((s) => {
    const arm = s > 0 ? B.LeftArm : B.RightArm;
    const fore = s > 0 ? B.LeftForeArm : B.RightForeArm;
    const hand = s > 0 ? B.LeftHand : B.RightHand;
    const sx = J.LeftArm[0];
    // Рукав вдоль X: угол 0 смотрит вверх, четверть оборота — вперёд
    const sleeve = (dx, a, r) => V(s * (sx + dx), 1.425 + Math.cos(a) * r, Math.sin(a) * r);
    // Наплечник: три чешуи, верхняя самая широкая
    [2, 1, 0].forEach((i) =>
      b.plate(
        (t, q, lift) => {
          const a = (q - 0.5) * (3.7 - i * 0.3);
          const r =
            (0.082 - i * 0.002 + 0.016 * Math.sin(PI * (0.2 + 0.7 * t)) + (i ? 0 : 0.01)) * d;
          return sleeve(
            -0.045 + i * 0.052 + t * 0.075 - 0.02 * Math.cos(a),
            a,
            r + lift - t * 0.006 - i * 0.004,
          );
        },
        arm,
        i === 1 ? z.armor2 : z.armor,
        z.trim,
        { ns: 6, nq: 14, lift: 0.014 - i * 0.003 },
      ),
    );
    // Наруч с раструбом у локтя и щиток на кисти
    b.plate(
      (t, q, lift) =>
        sleeve(
          0.335 + t * 0.165,
          (q - 0.5) * 5.2,
          (0.06 - t * 0.017 + 0.012 * (1 - t) ** 3) * d + lift,
        ),
      fore,
      z.armor,
      z.trim,
      { ns: 6, nq: 16, lift: 0.006 },
    );
    b.plate(
      (t, q, lift) =>
        V(
          s * (sx + 0.54 + t * 0.065),
          1.425 + (0.034 + 0.004 * Math.sin(PI * q)) * d + lift,
          0.004 + (q - 0.5) * 0.086 * (1 - t * 0.1),
        ),
      hand,
      z.armor,
      z.trim,
      { ns: 3, nq: 6, lift: 0.006, trim: 0.0035 },
    );
    b.add(
      new THREE.SphereGeometry(1, 14, 10),
      mat4(s * (sx + 0.275), 1.43, -0.028 * d, 0.04 * d, 0.036 * d, 0.034 * d),
      z.trim,
      fore,
    );

    const thigh = s > 0 ? B.LeftUpLeg : B.RightUpLeg;
    const shin = s > 0 ? B.LeftLeg : B.RightLeg;
    const foot = s > 0 ? B.LeftFoot : B.RightFoot;
    const toe = s > 0 ? B.LeftToeBase : B.RightToeBase;
    const lx = s * J.LeftUpLeg[0];
    const lw = 0.72 + 0.28 * w;
    const leg = (y, a, r, zc) => V(lx + s * Math.cos(a) * r, y, zc + Math.sin(a) * r * 1.08);
    // Набедренник смотрит вперёд и наружу
    b.plate(
      (t, q, lift) => {
        const y = 0.6 + t * 0.21 + 0.03 * Math.sin(PI * q) * (t - 0.5) * 2;
        return leg(y, -0.35 + q * 2.3, (0.072 + t * 0.029) * lw + lift, 0.012 - t * 0.006);
      },
      thigh,
      z.armor,
      z.trim,
      { ns: 7, nq: 11, lift: 0.012 },
    );
    // Наколенник клином
    b.plate(
      (t, q, lift) => {
        const k = 1 - Math.abs(q - 0.5) * 2;
        return leg(
          0.455 + t * 0.105 + (t - 0.5) * 0.04 * k,
          0.55 + q * 2.05,
          0.064 * lw + lift + 0.02 * k * Math.sin(PI * t),
          0.01,
        );
      },
      shin,
      z.trim,
      null,
      { ns: 5, nq: 8, lift: 0.012 },
    );
    // Поножь: сзади открыта, видна икра
    b.plate(
      (t, q, lift) => {
        const k = 1 - Math.abs(q - 0.5) * 2;
        return leg(
          0.13 + t * 0.3 + 0.025 * k * t,
          -0.35 + q * 3.84,
          (0.044 + 0.023 * Math.sin(PI * (0.08 + 0.62 * t))) * lw + lift + 0.01 * k ** 3,
          -0.01,
        );
      },
      shin,
      z.armor,
      z.trim,
      { ns: 8, nq: 13, lift: 0.01 },
    );
    // Сапог: щиток на подъёме и носок
    b.plate(
      (t, q, lift) =>
        V(
          lx + (q - 0.5) * 0.105,
          0.129 - t * 0.047 - (q - 0.5) ** 2 * 0.15 + lift,
          0.005 + t * 0.09,
        ),
      foot,
      z.armor,
      z.trim,
      { ns: 4, nq: 7, lift: 0.006, trim: 0.004 },
    );
    b.plate(
      (t, q, lift) =>
        V(
          lx + (q - 0.5) * 0.112 * (1 - t * 0.35),
          0.088 - t * 0.03 - (q - 0.5) ** 2 * 0.14 + lift,
          0.1 + t * 0.092,
        ),
      toe,
      z.armor,
      null,
      { ns: 4, nq: 7, lift: 0.004 },
    );
  });
  // Горжет закрывает шею
  b.plate(
    (t, q, lift) => {
      const a = q * PI * 2 + PI / 2;
      const r = 0.1 - t * 0.026;
      return V(
        Math.cos(a) * (r * d + lift),
        1.452 + t * 0.078 - 0.02 * Math.max(0, Math.sin(a)),
        -0.004 + Math.sin(a) * (r * 0.92 * d + lift),
      );
    },
    B.Spine2,
    z.armor2,
    z.trim,
    { ns: 4, nq: 22, lift: 0.006 },
  );

  // Маска: скулы, надбровье с гребнем и два раскосых глаза
  const face = (y, a, lift) => {
    const k = (y - 1.68) / 0.12;
    const r = Math.sqrt(Math.max(0.05, 1 - k * k * 0.8));
    return V(Math.cos(a) * (0.084 * r + lift), y, 0.01 + Math.sin(a) * (0.102 * r + lift));
  };
  [1, -1].forEach((s) => {
    b.plate(
      (t, q, lift) =>
        face(1.585 + t * (0.075 - 0.02 * q) + 0.028 * q, PI / 2 - s * (0.1 + q * 1.25), lift),
      B.Head,
      z.armor,
      null,
      { ns: 5, nq: 9, lift: 0.018 },
    );
    b.plate(
      (t, q, lift) =>
        face(1.694 + q * 0.02 + t * 0.034, PI / 2 - s * q * 1.45, lift + 0.004 * (1 - t)),
      B.Head,
      z.trim,
      null,
      { ns: 3, nq: 9, lift: 0.017 },
    );
    b.plate(
      (t, q, lift) =>
        face(1.669 + q * 0.012 + t * 0.017 * (1 - q * 0.55), PI / 2 - s * (0.12 + q * 0.62), lift),
      B.Head,
      z.glow,
      null,
      { ns: 2, nq: 7, lift: 0.009 },
    );
  });
}

/** Приметы бойца: по ним его узнают в силуэте. */
const DECOR = {
  grape(b, J, z, R, w) {
    const ball = (x, y, zz, r, bone, zone) =>
      b.add(new THREE.SphereGeometry(r, 14, 10), mat4(x, y, zz), zone, bone);
    [1, -1].forEach((s) => {
      const bone = s > 0 ? B.LeftArm : B.RightArm;
      for (let i = 0; i < 13; i++) {
        const a = i * 2.4;
        const k = Math.sqrt(i / 13);
        ball(
          s * (J.LeftArm[0] + 0.03 + 0.072 * k * Math.cos(a)),
          1.505 - k * 0.028 + R() * 0.01,
          0.092 * k * Math.sin(a) * w,
          0.037 + R() * 0.012,
          bone,
          i % 4 ? z.armor : z.suit2,
        );
      }
    });
    for (let i = 0; i < 26; i++) {
      const a = i * 2.4;
      const y = i / 26;
      const r = 0.086 * Math.sqrt(1 - (y * 0.94) ** 2);
      ball(
        r * Math.cos(a),
        1.715 + y * 0.105,
        -0.016 + r * 1.1 * Math.sin(a),
        0.031,
        B.Head,
        i % 3 ? z.armor : z.suit2,
      );
    }
    b.add(
      new THREE.CylinderGeometry(0.007, 0.011, 0.09, 6),
      mat4(0.01, 1.86, -0.02, 1, 1, 1, 0.3),
      z.wood,
      B.Head,
    );
    leaf(b, z.leaf, V(0.0, 1.85, -0.02), V(0.09, 1.9, -0.07), B.Head);
    leaf(b, z.leaf, V(0.0, 1.85, -0.02), V(-0.08, 1.88, -0.09), B.Head);
  },
  cola(b, J, z, R) {
    // Пена волной назад
    for (let i = 0; i < 26; i++) {
      const k = i / 26;
      const a = i * 2.4;
      const r = 0.05 * (1 - k * 0.45);
      b.add(
        new THREE.SphereGeometry(0.026 + 0.022 * (1 - k) * (0.6 + R() * 0.5), 12, 9),
        mat4(
          r * Math.cos(a),
          1.775 + 0.05 * Math.sin(k * 3) + r * 0.4 * Math.sin(a),
          0.035 - k * 0.24,
        ),
        i % 5 ? z.cream : z.armor,
        B.Head,
      );
    }
    [1, -1].forEach((s) => {
      for (let i = 0; i < 5; i++) {
        b.add(
          new THREE.SphereGeometry(0.012 + R() * 0.014, 10, 8),
          mat4(s * (0.03 + R() * 0.1), 1.24 + R() * 0.2, 0.118 + R() * 0.012),
          z.glow,
          B.Spine2,
        );
      }
    });
  },
  nova(b, J, z) {
    // Корона из световых граней
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * 2.5;
      const len = 0.2 - Math.abs(i - 4) * 0.026;
      const dir = V(Math.sin(a) * 0.8, Math.cos(a), -0.5).normalize();
      const from = V(Math.sin(a) * 0.07, 1.7 + Math.cos(a) * 0.08, -0.03);
      shard(b, i % 2 ? z.trim : z.glow, from, from.clone().addScaledVector(dir, len), 0.03, B.Head);
    }
    [1, -1].forEach((s) => {
      const bone = s > 0 ? B.LeftArm : B.RightArm;
      [0, 1, 2].forEach((i) => {
        const p = V(s * (J.LeftArm[0] + 0.02 + i * 0.03), 1.5, -0.02 - i * 0.02);
        shard(
          b,
          i === 1 ? z.glow : z.trim,
          p,
          p.clone().add(V(s * (0.07 + i * 0.03), 0.16 - i * 0.045, -0.07)),
          0.034,
          bone,
        );
      });
    });
    b.add(new THREE.IcosahedronGeometry(0.036, 0), mat4(0, 1.365, 0.135), z.glow, B.Spine2);
  },
  star(b, J, z) {
    // Гребень кометы: длинные лучи назад
    for (let i = 0; i < 11; i++) {
      const k = i / 10;
      const from = V(
        (i % 2 ? 1 : -1) * 0.018 * (1 - k),
        1.64 + Math.sin(k * 2.6) * 0.15,
        0.05 - k * 0.14,
      );
      const to = from
        .clone()
        .add(V(((i % 3) - 1) * 0.04, 0.12 - k * 0.16, -0.17 - 0.14 * Math.sin(k * 3)));
      shard(b, i % 3 === 0 ? z.glow : i % 3 === 1 ? z.armor : z.trim, from, to, 0.034, B.Head);
    }
    const star = new THREE.OctahedronGeometry(0.05);
    b.add(star, mat4(0, 1.36, 0.126, 1.1, 1.5, 0.5), z.glow, B.Spine2);
    [1, -1].forEach((s) => {
      const bone = s > 0 ? B.LeftArm : B.RightArm;
      const p = V(s * (J.LeftArm[0] + 0.03), 1.49, 0);
      shard(b, z.trim, p, p.clone().add(V(s * 0.16, 0.1, -0.05)), 0.045, bone);
      shard(b, z.armor, p, p.clone().add(V(s * 0.1, 0.13, -0.11)), 0.04, bone);
    });
  },
  needle(b, J, z, R) {
    const spike = (from, dir, len, r, bone, zone = z.armor) =>
      b.add(
        new THREE.ConeGeometry(0.5, 1, 7),
        between(from, from.clone().addScaledVector(dir.normalize(), len), r * 2),
        zone,
        bone,
      );
    for (let i = 0; i < 34; i++) {
      const a = (i * 2.4) % 6.283;
      const k = i / 34;
      const dir = V(
        Math.cos(a) * 0.7 * (1 - k * 0.5),
        0.45 + k * 0.8,
        -0.35 + Math.sin(a) * 0.5 * (1 - k),
      );
      const from = V(
        Math.cos(a) * 0.075 * (1 - k * 0.8),
        1.71 + k * 0.08,
        -0.02 + Math.sin(a) * 0.085 * (1 - k * 0.8),
      );
      spike(from, dir, 0.1 + R() * 0.08, 0.013, B.Head, i % 4 ? z.armor : z.trim);
    }
    [1, -1].forEach((s) => {
      const fore = s > 0 ? B.LeftForeArm : B.RightForeArm;
      const arm = s > 0 ? B.LeftArm : B.RightArm;
      for (let i = 0; i < 6; i++) {
        spike(
          V(s * (J.LeftArm[0] + 0.33 + i * 0.03), 1.45, -0.03),
          V(s * -0.5, 0.5, -1),
          0.13 - i * 0.01,
          0.012,
          fore,
          i % 2 ? z.trim : z.armor,
        );
        spike(
          V(s * (J.LeftArm[0] + 0.0 + i * 0.018), 1.49, -0.03 + (i % 3) * 0.03),
          V(s * 0.5, 1, -0.4 + (i % 3) * 0.3),
          0.12 + R() * 0.05,
          0.013,
          arm,
        );
      }
    });
    for (let i = 0; i < 10; i++) {
      spike(
        V(((i % 2) - 0.5) * 0.1, 1.42 - i * 0.032, -0.1),
        V(((i % 2) - 0.5) * 0.6, 0.5, -1),
        0.15,
        0.014,
        i < 5 ? B.Spine2 : B.Spine1,
      );
    }
  },
  forest(b, J, z, R, w) {
    const branch = (pts, r, bone) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const k = 1 - i / pts.length;
        b.add(
          new THREE.CylinderGeometry(0.4 * k + 0.1, 0.5 * k + 0.2, 1, 7),
          between(pts[i], pts[i + 1], r * 2),
          z.wood,
          bone,
        );
      }
    };
    [1, -1].forEach((s) => {
      branch(
        [
          V(s * 0.05, 1.74, 0),
          V(s * 0.13, 1.84, -0.02),
          V(s * 0.15, 1.96, 0.02),
          V(s * 0.22, 2.05, 0),
        ],
        0.018,
        B.Head,
      );
      branch(
        [V(s * 0.13, 1.84, -0.02), V(s * 0.23, 1.87, 0.03), V(s * 0.28, 1.94, 0.05)],
        0.013,
        B.Head,
      );
      branch([V(s * 0.15, 1.95, 0.02), V(s * 0.09, 2.03, 0.05)], 0.01, B.Head);
      const bone = s > 0 ? B.LeftArm : B.RightArm;
      // Моховые наплечники
      for (let i = 0; i < 15; i++) {
        const a = i * 2.4;
        const k = Math.sqrt(i / 15);
        b.add(
          new THREE.IcosahedronGeometry(0.036 + R() * 0.02, 1),
          mat4(
            s * (J.LeftArm[0] + 0.03 + 0.085 * k * Math.cos(a)),
            1.5 - k * 0.03,
            0.105 * k * Math.sin(a) * w,
          ),
          i % 3 ? z.armor : z.leaf,
          bone,
        );
      }
      branch(
        [
          V(s * (J.LeftArm[0] + 0.03), 1.5, -0.03),
          V(s * (J.LeftArm[0] + 0.1), 1.62, -0.07),
          V(s * (J.LeftArm[0] + 0.09), 1.72, -0.05),
        ],
        0.016,
        bone,
      );
    });
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4;
      const k = Math.sqrt(i / 14);
      b.add(
        new THREE.IcosahedronGeometry(0.034 + R() * 0.014, 1),
        mat4(0.075 * k * Math.cos(a), 1.79 - k * 0.05, -0.012 + 0.085 * k * Math.sin(a)),
        i % 4 ? z.armor : z.leaf,
        B.Head,
      );
    }
    const berry = { ...z.glow, glow: 1.2 };
    for (let i = 0; i < 7; i++) {
      b.add(
        new THREE.SphereGeometry(0.017, 10, 8),
        mat4((R() - 0.5) * 0.24 * w, 1.42 + R() * 0.05, 0.1 + R() * 0.02),
        berry,
        B.Spine2,
      );
    }
  },
  raspberry(b, J, z, R) {
    const drupe = (n, c, rx, ry, rz, r, bone, from = 0) => {
      for (let i = from; i < n; i++) {
        const y = 1 - (i / (n - 1)) * 1.55;
        const rr = Math.sqrt(Math.max(0, 1 - y * y));
        const a = i * 2.39996;
        b.add(
          new THREE.SphereGeometry(r * (0.92 + R() * 0.16), 10, 8),
          mat4(c.x + rx * rr * Math.cos(a), c.y + ry * y, c.z + rz * rr * Math.sin(a)),
          i % 5 ? z.armor : z.suit2,
          bone,
        );
      }
    };
    drupe(62, V(0, 1.71, -0.022), 0.082, 0.1, 0.092, 0.021, B.Head);
    [1, -1].forEach((s) =>
      drupe(
        24,
        V(s * (J.LeftArm[0] + 0.03), 1.475, 0),
        0.075,
        0.058,
        0.078,
        0.024,
        s > 0 ? B.LeftArm : B.RightArm,
      ),
    );
    [-1, 0, 1].forEach((i) =>
      leaf(b, z.leaf, V(0, 1.8, -0.02), V(i * 0.1, 1.87, -0.07 + Math.abs(i) * 0.03), B.Head),
    );
  },
  ice(b, J, z, R) {
    // Пучок волос из льда и яблочный хвостик
    b.add(new THREE.SphereGeometry(0.062, 16, 12), mat4(0, 1.815, -0.055), z.armor, B.Head);
    b.add(
      new THREE.SphereGeometry(0.095, 18, 12),
      mat4(0, 1.71, -0.022, 1, 0.92, 1.08),
      z.cream,
      B.Head,
    );
    b.add(new THREE.CylinderGeometry(0.006, 0.009, 0.06, 6), mat4(0, 1.89, -0.055), z.wood, B.Head);
    leaf(b, z.leaf, V(0, 1.88, -0.055), V(0.08, 1.91, -0.08), B.Head);
    [1, -1].forEach((s) => {
      const bone = s > 0 ? B.LeftArm : B.RightArm;
      for (let i = 0; i < 7; i++) {
        const p = V(s * (J.LeftArm[0] + 0.0 + R() * 0.07), 1.48, (R() - 0.5) * 0.13);
        shard(
          b,
          z.ice,
          p,
          p.clone().add(V(s * (0.04 + R() * 0.1), 0.09 + R() * 0.12, (R() - 0.6) * 0.1)),
          0.04,
          bone,
        );
      }
    });
    for (let i = 0; i < 5; i++) {
      const p = V((i - 2) * 0.03, 1.48, -0.085);
      shard(
        b,
        z.ice,
        p,
        p.clone().add(V((i - 2) * 0.055, 0.13 - Math.abs(i - 2) * 0.03, -0.08)),
        0.045,
        B.Spine2,
      );
    }
  },
  orange(b, J, z) {
    const slice = (m, bone, r) => {
      b.add(new THREE.CylinderGeometry(r, r, 0.024, 28), m, z.armor, bone);
      b.add(new THREE.CylinderGeometry(r * 0.88, r * 0.88, 0.03, 28), m, z.trim, bone);
      for (let i = 0; i < 8; i++) {
        const seg = new THREE.CylinderGeometry(
          r * 0.8,
          r * 0.8,
          0.036,
          6,
          1,
          false,
          (i / 8) * 6.283 + 0.06,
          0.66,
        );
        b.add(seg, m, z.armor, bone);
      }
    };
    [1, -1].forEach((s) =>
      slice(
        mat4(s * (J.LeftArm[0] + 0.06), 1.51, 0, 1, 1, 1, 0, 0, s * -0.75),
        s > 0 ? B.LeftArm : B.RightArm,
        0.115,
      ),
    );
    slice(mat4(0, 1.36, 0.125, 1, 1, 1, 1.45), B.Spine2, 0.058);
    // Гребень из долек
    for (let i = 0; i < 6; i++) {
      const a = 0.5 - i * 0.42;
      b.add(
        new THREE.CylinderGeometry(0.085, 0.085, 0.026, 12, 1, false, 0, 3.14),
        mat4(
          0,
          1.725 + Math.cos(a) * 0.055,
          -0.02 + Math.sin(a) * 0.085,
          1,
          1,
          1,
          0,
          0,
          1.5708,
        ).premultiply(new THREE.Matrix4()),
        i % 2 ? z.trim : z.armor,
        B.Head,
      );
    }
  },
  lemon(b, J, z) {
    const lemon = (m, bone, zone = z.armor) => {
      const pts = [];
      for (let i = 0; i <= 14; i++) {
        const t = i / 14;
        const nub = Math.exp(-((t - 0.02) ** 2) * 300) + Math.exp(-((t - 0.98) ** 2) * 300);
        pts.push(
          new THREE.Vector2(
            Math.sin(t * Math.PI) ** 0.8 * 0.78 + nub * 0.14 * (i % 14 ? 1 : 0),
            (t - 0.5) * 2.3,
          ),
        );
      }
      const g = new THREE.LatheGeometry(pts, 20);
      g.computeVertexNormals();
      b.add(g, m, zone, bone);
    };
    lemon(mat4(0, 1.735, -0.03, 0.105, 0.11, 0.105, -0.95), B.Head);
    [1, -1].forEach((s) =>
      lemon(
        mat4(s * (J.LeftArm[0] + 0.045), 1.485, 0, 0.092, 0.092, 0.092, 0, 0, s * -1.15),
        s > 0 ? B.LeftArm : B.RightArm,
      ),
    );
    leaf(b, z.leaf, V(0, 1.82, -0.13), V(0.1, 1.86, -0.16), B.Head);
    leaf(b, z.leaf, V(0, 1.82, -0.13), V(-0.07, 1.89, -0.17), B.Head);
    b.add(
      new THREE.OctahedronGeometry(0.045),
      mat4(0, 1.36, 0.128, 0.7, 1.4, 0.5),
      z.glow,
      B.Spine2,
    );
  },
  cherry(b, J, z, R) {
    const cherry = (c, r, bone, spikes = 16) => {
      b.add(new THREE.SphereGeometry(r, 20, 14), mat4(c.x, c.y, c.z), z.armor, bone);
      for (let i = 0; i < spikes; i++) {
        const y = 1 - ((i + 0.5) / spikes) * 1.7;
        const rr = Math.sqrt(Math.max(0, 1 - y * y));
        const a = i * 2.4;
        const d = V(rr * Math.cos(a), y, rr * Math.sin(a));
        const from = c.clone().addScaledVector(d, r * 0.9);
        b.add(
          new THREE.ConeGeometry(0.5, 1, 6),
          between(from, c.clone().addScaledVector(d, r * 1.55), r * 0.3),
          z.dark,
          bone,
        );
      }
    };
    [1, -1].forEach((s) =>
      cherry(V(s * (J.LeftArm[0] + 0.045), 1.5, 0), 0.092, s > 0 ? B.LeftArm : B.RightArm),
    );
    cherry(V(0, 1.735, -0.02), 0.098, B.Head, 0);
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * 2.6;
      const d = V(0, Math.cos(a), Math.sin(a) - 0.35).normalize();
      const from = V(0, 1.74, -0.02).addScaledVector(d, 0.085);
      b.add(
        new THREE.ConeGeometry(0.5, 1, 6),
        between(from, from.clone().addScaledVector(d, 0.1 + R() * 0.03), 0.04),
        z.dark,
        B.Head,
      );
    }
    leaf(b, z.leaf, V(0.02, 1.82, -0.06), V(0.13, 1.88, -0.1), B.Head);
  },
  mango(b, J, z) {
    // Сливочный завиток и крупные чешуи манго
    for (let i = 0; i < 34; i++) {
      const k = i / 33;
      const a = k * 13;
      const r = 0.088 * (1 - k) ** 0.7;
      b.add(
        new THREE.SphereGeometry(0.034 * (1 - k * 0.55), 12, 9),
        mat4(r * Math.cos(a), 1.74 + k * 0.16, -0.02 + r * Math.sin(a)),
        i % 6 < 4 ? z.cream : z.armor,
        B.Head,
      );
    }
    [1, -1].forEach((s) =>
      [0, 1, 2].forEach((i) =>
        b.add(
          new THREE.SphereGeometry(1, 16, 12),
          mat4(
            s * (J.LeftArm[0] + 0.02 + i * 0.045),
            1.488 - i * 0.022,
            0,
            0.055,
            0.045,
            0.092,
            0,
            0,
            s * -0.5,
          ),
          i % 2 ? z.cream : z.armor,
          s > 0 ? B.LeftArm : B.RightArm,
        ),
      ),
    );
    b.add(new THREE.TorusGeometry(0.05, 0.015, 8, 22), mat4(0, 1.36, 0.128), z.cream, B.Spine2);
    b.add(new THREE.SphereGeometry(0.03, 14, 10), mat4(0, 1.36, 0.128), z.glow, B.Spine2);
  },
  galaxy(b, J, z, R, w) {
    // Корона осколков и разбитое кольцо за плечами
    for (let i = 0; i < 13; i++) {
      const a = (i / 12 - 0.5) * 3.0;
      const len = 0.26 - Math.abs(i - 6) * 0.022;
      const from = V(Math.sin(a) * 0.08, 1.71 + Math.cos(a) * 0.07, -0.03);
      shard(
        b,
        i % 2 ? z.armor : z.glow,
        from,
        from.clone().add(V(Math.sin(a) * len * 0.75, Math.cos(a) * len, -0.07)),
        0.034,
        B.Head,
      );
    }
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      if (i === 14 || i === 15) continue;
      const r = 0.4 + (i % 3) * 0.018;
      const c = V(Math.cos(a) * r, 1.46 + Math.sin(a) * r, -0.2);
      const tan = V(-Math.sin(a), Math.cos(a), 0).multiplyScalar(0.062);
      shard(
        b,
        i % 4 === 0 ? z.glow : z.armor,
        c.clone().sub(tan),
        c.clone().add(tan),
        0.05,
        B.Spine2,
      );
    }
    [1, -1].forEach((s) => {
      const bone = s > 0 ? B.LeftArm : B.RightArm;
      for (let i = 0; i < 6; i++) {
        const p = V(s * (J.LeftArm[0] + 0.0 + i * 0.02), 1.5, ((i % 3) - 1) * 0.055 * w);
        shard(
          b,
          i % 3 ? z.armor : z.glow,
          p,
          p.clone().add(V(s * (0.09 + R() * 0.09), 0.15 - i * 0.012, ((i % 3) - 1) * 0.05)),
          0.05,
          bone,
        );
      }
    });
    b.add(new THREE.IcosahedronGeometry(0.055, 0), mat4(0, 1.36, 0.135), z.glow, B.Spine2);
  },
};

function shard(b, zone, from, to, width, bone) {
  const g = new THREE.OctahedronGeometry(0.5);
  const p = g.attributes.position;
  // Острие смещено к концу: кристалл, а не веретено
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getY(i)) < 0.01) p.setY(i, -0.2);
  g.computeVertexNormals();
  b.add(g, between(from, to, width), zone, bone);
}

function leaf(b, zone, from, to, bone) {
  const g = new THREE.SphereGeometry(0.5, 10, 8);
  const m = between(from, to, 0.05);
  m.multiply(new THREE.Matrix4().makeScale(1, 1, 0.22));
  b.add(g, m, zone, bone);
}

/**
 * Запасной боец: тот же скелет и те же узлы оружия, что у GLB, только геометрия из кода.
 * @returns {THREE.Group} корень в позе T, лицом к +Z
 */
export function createFallbackBody(look, uniforms) {
  const J = joints(look.build);
  const bones = BONES.map((name) => {
    const bone = new THREE.Bone();
    bone.name = name;
    return bone;
  });
  bones.forEach((bone, i) => {
    const p = J[BONES[i]];
    const q = PARENT[i] < 0 ? [0, 0, 0] : J[BONES[PARENT[i]]];
    bone.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (PARENT[i] >= 0) bones[PARENT[i]].add(bone);
  });
  const root = new THREE.Group();
  root.add(bones[0]);
  root.updateMatrixWorld(true);

  const b = new MeshBuilder();
  const z = zones(look);
  sculptBody(b, J, z, look.build);
  sculptArmor(b, J, z, look.build);
  DECOR[look.decor]?.(b, J, z, rng(look.decor.length * 977 + 5), look.build);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  patchRim(mat, uniforms, 1, vertexMaterialPatch);
  const mesh = new THREE.SkinnedMesh(b.build(), mat);
  mesh.name = 'body';
  root.add(mesh);
  mesh.bind(new THREE.Skeleton(bones));
  addWeapons(look, z, uniforms, bones[B.RightHand], bones[B.LeftHand]);
  return root;
}
