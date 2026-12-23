import * as THREE from 'three';
import { flameMaterial, Roots } from './shapes.js';
import { patchRim } from '../materials.js';
import { UNIT, worldX, worldY, saturate } from '../util.js';
import { getFighter } from '../../core/index.js';

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
const easeBack = (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

function solid(color, uniforms, { rough = 0.25, metal = 0.1, glow = 0 } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  m.emissive.set(color).multiplyScalar(glow);
  patchRim(m, uniforms, 1);
  return m;
}

/** Модели снарядов. Каждая смотрит вдоль +Z, поворот по скорости делает общий код. */
const MODELS = {
  grape(pal, noise, uniforms, gain) {
    const g = new THREE.Group();
    const m = solid(pal.accent, uniforms, { rough: 0.16, glow: 0.35 });
    const geo = new THREE.SphereGeometry(1, 22, 16);
    const main = new THREE.Mesh(geo, m);
    main.scale.setScalar(0.15);
    g.add(main);
    // Пара ягод поменьше кружит рядом
    [0, 1].forEach((i) => {
      const s = new THREE.Mesh(geo, m);
      s.scale.setScalar(0.07);
      s.userData.orbit = i * Math.PI;
      g.add(s);
    });
    g.userData.spin = 9;
    tail(g, noise, pal, gain, 0.14, 0.85);
    return g;
  },
  needle(pal, noise, uniforms, gain) {
    const g = new THREE.Group();
    const m = solid(pal.accent, uniforms, { rough: 0.2, metal: 0.4, glow: 0.4 });
    const tip = solid(pal.trim, uniforms, { rough: 0.2, glow: 1.5 });
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.62, 8), m);
    body.rotation.x = Math.PI / 2;
    const point = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.3, 8), tip);
    point.rotation.x = Math.PI / 2;
    point.position.z = 0.22;
    g.add(body, point);
    tail(g, noise, pal, gain, 0.05, 0.95);
    return g;
  },
  slice(pal, noise, uniforms, gain) {
    const g = new THREE.Group();
    const disc = new THREE.Group();
    const rind = solid(pal.accent, uniforms, { rough: 0.35, glow: 0.35 });
    const pith = solid(pal.trim, uniforms, { rough: 0.5, glow: 0.15 });
    const add = (geo, m) => {
      const o = new THREE.Mesh(geo, m);
      o.rotation.x = Math.PI / 2;
      disc.add(o);
    };
    add(new THREE.CylinderGeometry(0.25, 0.25, 0.03, 36), rind);
    add(new THREE.CylinderGeometry(0.225, 0.225, 0.036, 36), pith);
    const seg = [];
    for (let i = 0; i < 9; i++)
      seg.push(new THREE.CylinderGeometry(0.205, 0.205, 0.044, 6, 1, false, i * 0.698 + 0.05, 0.6));
    seg.forEach((s) => add(s, rind));
    const teeth = new THREE.ConeGeometry(0.022, 0.07, 4);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const t = new THREE.Mesh(teeth, pith);
      t.position.set(Math.cos(a) * 0.262, Math.sin(a) * 0.262, 0);
      t.rotation.z = a - 0.5;
      disc.add(t);
    }
    // Диск летит ребром к полу и чуть наклонён к камере: видно дольки
    disc.rotation.y = 0.35;
    g.add(disc);
    g.userData.wheel = disc;
    g.userData.flat = true;
    tail(g, noise, pal, gain, 0.17, 0.7);
    return g;
  },
  ice() {
    // Сама волна — кристаллы и пар, их рисуют общие системы
    return new THREE.Group();
  },
  meteor(pal, noise, uniforms, gain) {
    const g = new THREE.Group();
    const geo = new THREE.IcosahedronGeometry(0.26, 1);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = 0.82 + 0.3 * Math.abs(Math.sin(p.getX(i) * 31 + p.getY(i) * 17 + p.getZ(i) * 23));
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
    }
    geo.computeVertexNormals();
    // Грани от остывшего камня до раскалённого: одним цветом метеор был бы плоским пятном
    const tint = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const face = Math.floor(i / 3);
      const heat = Math.abs(Math.sin(face * 12.9898)) ** 5;
      new THREE.Color(0.05, 0.03, 0.025).lerp(pal.accent, heat).toArray(tint, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(tint, 3));
    const rock = solid(pal.accent, uniforms, { rough: 0.6, glow: 0.05 });
    rock.color.set(0xffffff);
    rock.vertexColors = true;
    rock.flatShading = true;
    g.add(new THREE.Mesh(geo, rock));
    g.userData.spin = 6;
    tail(g, noise, pal, gain, 0.32, 2.3);
    tail(g, noise, pal, gain, 0.2, 1.5);
    return g;
  },
};
MODELS.comet = MODELS.meteor;

function tail(g, noise, pal, gain, r, len) {
  const geo = new THREE.CylinderGeometry(r * 0.06, r, 1, 14, 8, true);
  geo.translate(0, 0.5, 0);
  const m = new THREE.Mesh(geo, flameMaterial(noise, pal.body, pal.core, gain));
  m.rotation.x = -Math.PI / 2;
  m.scale.set(1, len, 1);
  m.renderOrder = 8;
  m.userData.tail = true;
  g.add(m);
}

/** Показывает снаряды и ловушки из состояния боя. Сами они живут в ядре. */
export class ProjectileViews {
  constructor(scene, noise, layer, gain) {
    this.scene = scene;
    this.gain = gain;
    this.noise = noise;
    this.layer = layer;
    this.pools = new Map();
    this.live = new Map();
    this.roots = [];
    this.time = 0;
  }

  /** Готовит модели заранее, чтобы первый спецприём не дёргал кадр. */
  prepare(slug, side, pal, uniforms) {
    const def = getFighter(slug);
    [def.special, def.special2].forEach((spec) => {
      if (!spec) return;
      const make = MODELS[spec.type];
      if (make) {
        const list = [];
        for (let i = 0; i < Math.max(2, spec.count || 1); i++) {
          const o = make(pal, this.noise, uniforms, this.gain);
          o.visible = false;
          o.traverse((c) => {
            c.layers.enable(this.layer);
            c.frustumCulled = false;
          });
          this.scene.add(o);
          list.push(o);
        }
        this.pools.set(`${side}:${spec.type}`, list);
      }
      if (spec.kind === 'trap') {
        const r = new Roots(
          this.noise,
          new THREE.Color('#4a2c22'),
          pal.body.clone().multiplyScalar(0.7),
        );
        r.mesh.visible = false;
        r.mesh.layers.enable(this.layer);
        this.scene.add(r.mesh);
        this.roots.push({ side, r, id: -1, grow: 0, arm: spec.arm, seen: false });
      }
    });
  }

  /**
   * @param onMove (вид, снаряд, x, y, свежий ли тик) — шлейфы частиц
   */
  update(state, alpha, dt, newTick, onMove) {
    this.time += dt;
    this.live.forEach((v) => {
      v.seen = false;
    });
    const a = state && state.hitstop > 0 ? 1 : alpha;
    if (state) {
      for (let i = 0; i < state.projectiles.length; i++) {
        const p = state.projectiles[i];
        let v = this.live.get(p.id);
        if (!v) {
          const o = this.pools.get(`${p.owner}:${p.type}`)?.find((x) => !x.visible);
          if (!o) continue;
          o.visible = true;
          v = { o, seen: true };
          this.live.set(p.id, v);
        }
        v.seen = true;
        const x = worldX((p.x - p.vx * (1 - a)) / UNIT);
        const y = Math.max(0, worldY((p.y - p.vy * (1 - a)) / UNIT));
        v.o.position.set(x, y, 0);
        this.pose(v.o, p);
        onMove(p, x, y, newTick);
      }
      for (let i = 0; i < this.roots.length; i++) this.updateRoots(this.roots[i], state, alpha, dt);
    }
    this.live.forEach((v, id) => {
      if (v.seen) return;
      v.o.visible = false;
      this.live.delete(id);
    });
  }

  pose(o, p) {
    const d = o.userData;
    if (d.flat) {
      o.rotation.set(0, p.vx > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
      d.wheel.rotation.set(0, Math.PI / 2 - 0.45, 0);
      d.wheel.rotateZ(-this.time * 34);
    } else if (p.vx || p.vy) {
      _v.set(p.vx, p.vy, 0).normalize();
      o.quaternion.setFromUnitVectors(FORWARD, _v);
    }
    for (let i = 0; i < o.children.length; i++) {
      const c = o.children[i];
      if (c.userData.tail) c.material.uniforms.uTime.value = this.time + i * 0.7;
      else if (c.userData.orbit !== undefined) {
        const a = this.time * 17 + c.userData.orbit;
        c.position.set(Math.cos(a) * 0.19, Math.sin(a) * 0.19, Math.sin(a * 0.7) * 0.08);
      } else if (d.spin) c.quaternion.copy(_q.setFromAxisAngle(UP, this.time * d.spin));
    }
  }

  updateRoots(slot, state, alpha, dt) {
    const trap = state.traps.find((t) => t.owner === slot.side);
    const { u } = slot.r;
    if (trap) {
      const age = trap.age + (state.hitstop > 0 ? 0 : alpha);
      slot.r.mesh.position.set(worldX(trap.x / UNIT), 0, 0);
      const k = (age - slot.arm + 3) / 5;
      slot.grow =
        k < 0 ? saturate(age / slot.arm) * 0.07 : Math.min(1, 0.07 + easeBack(saturate(k)) * 0.93);
    } else slot.grow = Math.max(0, slot.grow - dt * 2.6);
    u.uGrow.value = slot.grow;
    u.uTime.value += dt;
    slot.r.mesh.visible = slot.grow > 0.001;
  }

  clear() {
    this.live.forEach((v) => {
      v.o.visible = false;
    });
    this.live.clear();
    this.roots.forEach((s) => {
      s.grow = 0;
      s.r.mesh.visible = false;
    });
  }

  /** Все модели прошлого боя: их убирает и освобождает владелец. */
  takeAll() {
    this.clear();
    const all = [];
    this.pools.forEach((l) => all.push(...l));
    this.roots.forEach((s) => all.push(s.r.mesh));
    this.pools.clear();
    this.roots = [];
    return all;
  }
}
