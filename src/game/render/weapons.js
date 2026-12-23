import * as THREE from 'three';
import { MeshBuilder, between, mat4, vertexMaterialPatch } from './meshBuilder.js';
import { patchRim } from './materials.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Клинок ромбовидного сечения вдоль +Z. */
function blade(b, zone, edge, z0, z1, wide, thick, curve = 0) {
  const n = 12;
  const rings = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const taper = t > 0.82 ? (1 - t) / 0.18 : 1;
    rings.push({
      c: V(0, curve * t * t, z0 + (z1 - z0) * t),
      u: V(0, wide * Math.max(0.02, taper) * (1 - t * 0.18), 0),
      v: V(thick * Math.max(0.05, taper), 0, 0),
      w: [[0, 1]],
      z: zone,
    });
  }
  b.loft(rings, 4);
  if (edge) {
    const line = rings.map((r, i) => ({
      ...r,
      c: r.c.clone().add(V(0, r.u.y * 0.96, 0)),
      u: V(0, 0.006 * (i === n ? 0.2 : 1), 0),
      v: V(0.006 * (i === n ? 0.2 : 1), 0, 0),
      z: edge,
    }));
    b.loft(line, 5);
  }
}

const rod = (b, zone, from, to, r0, r1 = r0, seg = 10) =>
  b.add(new THREE.CylinderGeometry(r1 * 2, r0 * 2, 1, seg), between(from, to, 0.5), zone, 0);

function spiky(b, z, c, r, n = 18, spike = z.dark) {
  b.add(new THREE.SphereGeometry(r, 20, 14), mat4(c.x, c.y, c.z), z.armor, 0);
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const rr = Math.sqrt(1 - y * y);
    const d = V(rr * Math.cos(i * 2.4), y, rr * Math.sin(i * 2.4));
    b.add(
      new THREE.ConeGeometry(0.5, 1, 6),
      between(
        c.clone().addScaledVector(d, r * 0.88),
        c.clone().addScaledVector(d, r * 1.5),
        r * 0.34,
      ),
      spike,
      0,
    );
  }
}

/** Каждое оружие собрано вдоль +Z от кулака. tip — точка конца следа, base — его начала. */
const BUILD = {
  flail(b, z) {
    rod(b, z.wood, V(0, 0, -0.16), V(0, 0, 0.44), 0.017, 0.02);
    [-0.13, 0.12, 0.42].forEach((t) =>
      b.add(new THREE.TorusGeometry(0.023, 0.007, 6, 14), mat4(0, 0, t), z.trim, 0),
    );
    for (let i = 0; i < 6; i++) {
      b.add(
        new THREE.TorusGeometry(0.019, 0.0055, 6, 12),
        mat4(0, -i * 0.004, 0.46 + i * 0.03, 1, 1, 1, 0, i % 2 ? 1.57 : 0.3, 0),
        z.trim,
        0,
      );
    }
    for (let i = 0; i < 26; i++) {
      const y = 1 - (i / 25) * 2;
      const r = Math.sqrt(1 - y * y) * (0.105 + y * -0.02);
      b.add(
        new THREE.SphereGeometry(0.044, 14, 10),
        mat4(r * Math.cos(i * 2.4), r * Math.sin(i * 2.4), 0.76 - y * 0.12),
        i % 4 ? z.armor : { ...z.glow, glow: 0.7 },
        0,
      );
    }
    return { base: 0.45, tip: 0.86 };
  },
  blades(b, z) {
    const glass = { color: z.armor.color, rough: 0.08, metal: 0.25, glow: 0.35 };
    rod(b, z.dark, V(0, 0, -0.07), V(0, 0, 0.07), 0.016);
    b.add(new THREE.OctahedronGeometry(0.04), mat4(0, 0, 0.085, 0.8, 1.6, 0.5), z.trim, 0);
    blade(b, glass, z.glow, 0.09, 0.66, 0.036, 0.011, 0.03);
    return { base: 0.12, tip: 0.66 };
  },
  saber(b, z) {
    const light = { color: '#BFF1FF', rough: 0.3, glow: 3.4 };
    rod(b, z.dark, V(0, 0, -0.12), V(0, 0, 0.1), 0.018);
    [-0.1, -0.04, 0.02, 0.08].forEach((t) =>
      b.add(new THREE.TorusGeometry(0.021, 0.006, 6, 14), mat4(0, 0, t), z.trim, 0),
    );
    blade(b, light, null, 0.12, 1.02, 0.026, 0.014);
    return { base: 0.16, tip: 1.02 };
  },
  spear(b, z) {
    rod(b, z.dark, V(0, 0, -0.72), V(0, 0, 0.86), 0.0145);
    [-0.7, -0.2, 0.3, 0.8].forEach((t) =>
      b.add(new THREE.TorusGeometry(0.018, 0.007, 6, 14), mat4(0, 0, t), z.trim, 0),
    );
    blade(b, z.trim, z.glow, 0.86, 1.24, 0.06, 0.016);
    for (let i = 0; i < 5; i++) {
      const a = i * 1.2566;
      const f = V(Math.cos(a) * 0.02, Math.sin(a) * 0.02, 0.86);
      b.add(
        new THREE.ConeGeometry(0.5, 1, 5),
        between(f, f.clone().add(V(Math.cos(a) * 0.09, Math.sin(a) * 0.09, -0.16)), 0.032),
        z.glow,
        0,
      );
    }
    return { base: 0.7, tip: 1.24 };
  },
  spikes(b, z) {
    rod(b, z.dark, V(0, 0, -0.06), V(0, 0, 0.06), 0.017);
    b.add(new THREE.TorusGeometry(0.034, 0.008, 6, 16), mat4(0, 0, 0.07), z.trim, 0);
    b.add(
      new THREE.ConeGeometry(0.5, 1, 8),
      between(V(0, 0, 0.07), V(0, 0, 0.62), 0.052),
      z.armor,
      0,
    );
    b.add(
      new THREE.ConeGeometry(0.5, 1, 6),
      between(V(0, 0, 0.4), V(0, 0, 0.66), 0.022),
      z.glow,
      0,
    );
    b.add(
      new THREE.ConeGeometry(0.5, 1, 6),
      between(V(0, 0, -0.06), V(0, 0, -0.2), 0.03),
      z.armor,
      0,
    );
    return { base: 0.1, tip: 0.66 };
  },
  club(b, z) {
    const pts = [
      [-0.3, 0.02],
      [0, 0.024],
      [0.3, 0.032],
      [0.55, 0.052],
      [0.78, 0.085],
      [0.95, 0.095],
      [1.04, 0.06],
    ];
    b.loft(
      pts.map(([t, r], i) => ({
        c: V(Math.sin(i * 1.7) * 0.014, Math.cos(i * 2.1) * 0.014, t),
        u: V(r, 0, 0),
        v: V(0, r, 0),
        w: [[0, 1]],
        z: z.wood,
        sq: (i % 3) * 0.2,
      })),
      9,
    );
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const t = 0.56 + i * 0.042;
      const d = V(Math.cos(a), Math.sin(a), 0.25);
      b.add(
        new THREE.ConeGeometry(0.5, 1, 6),
        between(
          d.clone().multiplyScalar(0.06).setZ(t),
          d
            .clone()
            .multiplyScalar(0.18)
            .setZ(t + 0.03),
          0.045,
        ),
        z.wood,
        0,
      );
      if (i % 2)
        b.add(
          new THREE.IcosahedronGeometry(0.03, 1),
          mat4(Math.cos(a + 1) * 0.075, Math.sin(a + 1) * 0.075, t),
          z.armor,
          0,
        );
      if (i % 4 === 0)
        b.add(
          new THREE.SphereGeometry(0.02, 10, 8),
          mat4(Math.cos(a + 2) * 0.09, Math.sin(a + 2) * 0.09, t),
          z.glow,
          0,
        );
    }
    return { base: 0.5, tip: 1.04 };
  },
  sabre(b, z) {
    rod(b, z.dark, V(0, 0, -0.1), V(0, 0, 0.08), 0.0165);
    b.add(
      new THREE.TorusGeometry(0.075, 0.009, 6, 20, 3.4),
      mat4(0, -0.03, 0, 1, 1, 1, 0, 1.5708, 1.4),
      z.trim,
      0,
    );
    blade(b, { ...z.trim, metal: 0.8 }, z.glow, 0.09, 0.94, 0.034, 0.009, 0.13);
    return { base: 0.14, tip: 0.94, y: 0.12 };
  },
  staff(b, z) {
    rod(b, z.trim, V(0, 0, -0.66), V(0, 0, 0.74), 0.015, 0.02);
    b.add(
      new THREE.SphereGeometry(0.062, 18, 14),
      mat4(0, 0, 0.84),
      { ...z.armor, rough: 0.12, glow: 0.5 },
      0,
    );
    for (let i = 0; i < 7; i++) {
      const a = i * 0.8976;
      const f = V(Math.cos(a) * 0.03, Math.sin(a) * 0.03, 0.74);
      const t = V(Math.cos(a) * 0.1, Math.sin(a) * 0.1, 0.94 + (i % 2) * 0.1);
      const g = new THREE.OctahedronGeometry(0.5);
      g.computeVertexNormals();
      b.add(g, between(f, t, 0.042), z.ice, 0);
    }
    return { base: 0.5, tip: 1.0 };
  },
  discs(b, z) {
    const r = 0.2;
    const m = mat4(0, 0, 0.12, 1, 1, 1, 0, 0, 1.5708);
    b.add(new THREE.CylinderGeometry(r, r, 0.022, 36), m, z.armor, 0);
    b.add(new THREE.CylinderGeometry(r * 0.9, r * 0.9, 0.027, 36), m, z.trim, 0);
    for (let i = 0; i < 9; i++) {
      b.add(
        new THREE.CylinderGeometry(r * 0.83, r * 0.83, 0.033, 6, 1, false, i * 0.698 + 0.05, 0.6),
        m,
        { ...z.armor, glow: 0.5 },
        0,
      );
    }
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const d = V(0, Math.sin(a), Math.cos(a));
      const f = d
        .clone()
        .multiplyScalar(r * 0.97)
        .add(V(0, 0, 0.12));
      b.add(
        new THREE.ConeGeometry(0.5, 1, 4),
        between(
          f,
          f
            .clone()
            .addScaledVector(d, 0.045)
            .add(V(0, Math.cos(a) * 0.02, -Math.sin(a) * 0.02)),
          0.03,
        ),
        z.trim,
        0,
      );
    }
    return { base: 0.1, tip: 0.36 };
  },
  knuckles(b, z) {
    b.add(new THREE.BoxGeometry(0.05, 0.095, 0.11), mat4(0, 0, 0.015), z.dark, 0);
    for (let i = 0; i < 4; i++) {
      b.add(
        new THREE.OctahedronGeometry(0.026),
        mat4(0, 0.045 - i * 0.03, 0.09, 0.9, 0.8, 1.9),
        i % 2 ? z.glow : z.trim,
        0,
      );
    }
    return { base: 0.0, tip: 0.17 };
  },
  maces(b, z) {
    rod(b, z.leaf, V(0, 0, -0.12), V(0, 0, 0.5), 0.0125, 0.016);
    b.add(new THREE.TorusGeometry(0.02, 0.007, 6, 14), mat4(0, 0, -0.1), z.trim, 0);
    spiky(b, z, V(0, 0, 0.6), 0.105, 20);
    return { base: 0.4, tip: 0.72 };
  },
  whip(b, z) {
    rod(b, z.dark, V(0, 0, -0.1), V(0, 0, 0.12), 0.018);
    b.add(new THREE.SphereGeometry(0.028, 12, 10), mat4(0, 0, -0.11), z.trim, 0);
    // Лента: спиральный изгиб, шире к концу
    const n = 26;
    const rings = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const amp = 0.085 * t;
      const wide = 0.022 + 0.03 * Math.sin(t * Math.PI) + 0.012 * t;
      rings.push({
        c: V(Math.sin(t * 9) * amp * 0.5, Math.cos(t * 9) * amp - amp, 0.12 + t * 0.98),
        u: V(0, wide, 0),
        v: V(0.007, 0, 0),
        w: [[0, 1]],
        z: i % 5 < 3 ? z.cream : z.armor,
        sq: 0.4,
      });
    }
    b.loft(rings, 8);
    return { base: 0.4, tip: 1.1 };
  },
  greatsword(b, z) {
    rod(b, z.dark, V(0, 0, -0.26), V(0, 0, 0.14), 0.02);
    b.add(new THREE.OctahedronGeometry(0.045), mat4(0, 0, -0.29), z.glow, 0);
    [1, -1].forEach((s) =>
      b.add(
        new THREE.ConeGeometry(0.5, 1, 5),
        between(V(0, 0, 0.14), V(0, s * 0.2, 0.2), 0.055),
        z.armor,
        0,
      ),
    );
    const core = { color: '#6C4BFF', rough: 0.2, metal: 0.3, glow: 1.1 };
    blade(b, core, z.glow, 0.16, 1.36, 0.075, 0.018);
    for (let i = 0; i < 8; i++) {
      const s = i % 2 ? 1 : -1;
      const t = 0.3 + i * 0.12;
      const g = new THREE.OctahedronGeometry(0.5);
      g.computeVertexNormals();
      b.add(g, between(V(0, s * 0.055, t), V(0, s * 0.125, t + 0.12), 0.036), z.armor, 0);
    }
    return { base: 0.3, tip: 1.36 };
  },
};

const DUAL = new Set(['blades', 'spikes', 'discs', 'knuckles', 'maces']);

function make(kind, z, uniforms) {
  const b = new MeshBuilder();
  const { base, tip, y = 0 } = BUILD[kind](b, z);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  patchRim(mat, uniforms, 1, vertexMaterialPatch);
  const mesh = new THREE.Mesh(b.build(false), mat);
  return { mesh, base, tip, y };
}

/** Вешает оружие и метки следа под именами из контракта. */
export function addWeapons(look, z, uniforms, right, left) {
  const attach = (hand, side) => {
    const { mesh, base, tip, y } = make(look.weapon, z, uniforms);
    const s = side === 'R' ? -1 : 1;
    // Кулак чуть дальше кости кисти
    mesh.position.set(s * 0.065, -0.004, 0.006);
    mesh.name = `weapon_${side}`;
    hand.add(mesh);
    const mark = (name, at, k) => {
      const o = new THREE.Object3D();
      o.name = `${name}_${side}`;
      o.position.set(s * 0.065, y * k, at);
      hand.add(o);
    };
    mark('trail_base', base, 0);
    mark('trail_tip', tip, 1);
  };
  attach(right, 'R');
  if (DUAL.has(look.weapon)) attach(left, 'L');
}
