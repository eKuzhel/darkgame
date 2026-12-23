import * as THREE from 'three';
import { REFLECT_LAYER } from './arena.js';
import { Animator, INTRO, startupOf } from './animator.js';
import { createFallbackBody } from './fallbackBody.js';
import { ClothSet, clothAnchor } from './cloth.js';
import { LID_OFF, createFighterUniforms, patchRim } from './materials.js';
import { lookOf, tailsOf } from './fighterLooks.js';
import { paletteOf } from './fx/index.js';
import { Trail } from './fx/trail.js';
import { WIN_AZIMUTH } from './cameraRig.js';
import { Footing } from './footing.js';
import { B, Rig } from './rig.js';
import { PHYSICS } from '../core/config.js';
import { UNIT, damp, disposeTree, lerp, saturate, worldX, worldY } from './util.js';

/** Модель 1.8 м, на сцене боец 1.9 м. */
const HEIGHT = 1.9 / 1.8;
/** Боец чуть развёрнут к камере: видно грудь и лицо. */
const OPEN_YAW = 0.2;
/** Насколько подошва может утонуть в полу: меньше глаз не видит, метры. */
const SINK = 0.008;
/** Куда смотрит грудь победителя, радианы от оси Z: почти в камеру. */
const WIN_YAW = 0.35;
/** Клип победы меряем через столько секунд и столько раз. */
const WIN_STEP = 0.1;
const WIN_SHOTS = 40;
/** На каком расстоянии считаем перспективу в этих замерах, метры. */
const WIN_DIST = 4.2;
/** Лежащий после нокаута откатывается вглубь сцены, чтобы не закрывать ноги победителя, метры. */
const FALL_BACK = 1;
/** Через сколько тиков после полёта сбитый нокаутом уже лежит. */
const SETTLE = 14;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();

const ATTACKS = { light1: 1, light2: 1, light3: 1, heavy: 1, air: 1, special: 1, special2: 1 };

/**
 * Один боец на сцене: модель (или запасная из кода), анимация, ткань, следы оружия и вспышки.
 * Состояние боя только читает.
 */
export class Fighter {
  /**
   * @param source { gltf, clips } — что удалось загрузить
   * @param side 0 — игрок слева, 1 — соперник справа
   */
  constructor(slug, side, source, noise, tier) {
    this.slug = slug;
    this.side = side;
    this.facing = side ? -1 : 1;
    this.look = lookOf(slug);
    this.pal = paletteOf(this.look);
    this.uniforms = createFighterUniforms(this.pal.body);
    const model = source.gltf || createFallbackBody(this.look, this.uniforms);
    this.isFallback = !source.gltf;
    if (source.gltf) {
      model.traverse((o) => {
        if (o.isMesh) patchRim(o.material, this.uniforms, 1);
      });
    }
    this.rig = new Rig(model);
    this.footing = new Footing(model, this.look.thigh);
    const node = (n) => model.getObjectByName(n) || null;
    const dir = (s) => {
      const a = node(`trail_base_${s}`);
      const b = node(`trail_tip_${s}`);
      if (!a || !b || this.look.grip === 'fist') return null;
      const inv = _m.copy(model.matrixWorld).invert();
      return new THREE.Vector3()
        .subVectors(
          _v.setFromMatrixPosition(b.matrixWorld),
          _w.setFromMatrixPosition(a.matrixWorld),
        )
        .transformDirection(inv);
    };
    this.animator = new Animator(
      this.rig,
      this.look,
      slug,
      source.clips,
      {
        r: dir('R') || (this.look.grip === 'fist' ? null : new THREE.Vector3(0, 0, 1)),
        l: dir('L') || (this.look.grip === 'fist' ? null : new THREE.Vector3(0, 0, 1)),
      },
      HEIGHT * this.look.scale,
    );
    this.holds = ['R', 'L']
      .map((s) => ({ s, node: node(`weapon_${s}`), angle: 0 }))
      .filter((h) => h.node && this.look.hold)
      .map((h) => ({ ...h, rest: h.node.quaternion.clone() }));
    // Полотна запасного тела висят на костях, у модели из файла — только на её собственных пустышках
    this.cloth = new ClothSet(
      this.isFallback ? this.look.cloth : tailsOf(this.look),
      (s) => clothAnchor(this.rig, s.anchor ? node(s.anchor) : this.rig.bones[B[s.bone]]),
      this.uniforms,
    );

    this.root = new THREE.Group();
    this.flip = new THREE.Group();
    this.yaw = new THREE.Group();
    this.root.add(this.flip);
    this.flip.add(this.yaw);
    this.yaw.add(model);
    this.scale = HEIGHT * this.look.scale;
    this.model = model;

    // Сборка моделей кладёт обе пустышки всем подряд: рука без оружия следа не оставляет
    const armed = (s) => {
      let mesh = !node(`weapon_${s}`);
      node(`weapon_${s}`)?.traverse((o) => {
        if (o.isMesh) mesh = true;
      });
      return mesh || this.look.grip === 'fist';
    };
    this.trails = ['R', 'L']
      .filter(armed)
      .map((s) => ({ base: node(`trail_base_${s}`), tip: node(`trail_tip_${s}`) }))
      .filter((t) => t.base && t.tip)
      .map((t) => ({
        ...t,
        trail: new Trail(...(this.look.trail || [this.pal.body, this.pal.core]), noise),
        a: new THREE.Vector3(),
        b: new THREE.Vector3(),
      }));
    this.holder = new THREE.Group();
    this.holder.add(this.root, this.cloth.mesh, ...this.trails.map((t) => t.trail.mesh));
    this.depth = {};
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      o.layers.enable(REFLECT_LAYER);
      // Общий материал тени three.js пересобирает при каждой смене «со скелетом / без», а ещё он
      // помнит картинку прошлого бойца и заливает её в видеопамять снова, когда она уже отдана
      const kind = o.isSkinnedMesh ? 'skinned' : 'rigid';
      this.depth[kind] ||= new THREE.MeshDepthMaterial();
      o.customDepthMaterial = this.depth[kind];
    });
    this.cloth.mesh.layers.enable(REFLECT_LAYER);
    this.trails.forEach((t) => t.trail.mesh.layers.enable(REFLECT_LAYER));

    const ball = (bone, r, dy = 0, dz = 0) => ({
      bone: this.rig.bones[B[bone]],
      r,
      dy,
      dz,
      c: new THREE.Vector3(),
    });
    const k = 0.6 + 0.4 * this.look.build;
    this.cloth.spheres = [
      ball('Hips', 0.17 * k),
      ball('Spine1', 0.155 * k),
      ball('Spine2', 0.18 * k, 0.02),
      ball('Head', 0.13, 0.08),
      ball('LeftUpLeg', 0.12 * k, -0.18),
      ball('RightUpLeg', 0.12 * k, -0.18),
    ].filter((s) => s.bone);

    /** «Вперёд» груди в осях её кости. */
    this.chestAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(
      this.rig.restRot[B.Spine2].clone().invert(),
    );

    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.prevX = 0;
    this.prevY = 0;
    this.apex = 0;
    this.curX = 0;
    this.curY = 0;
    this.prevTick = 0;
    this.curTick = 0;
    this.stateTick = -1;
    this.serial = -1;
    this.action = '';
    /** Сдвиг картинки от места в ядре: см. spacing.js */
    this.shift = 0;
    this.slide = 0;
    this.shake = 0;
    this.flash = 0;
    this.aura = 0;
    this.auraTo = 0;
    this.turn = 0;
    this.chest = new THREE.Vector3(0, 1.3, 0);
    this.hand = new THREE.Vector3(0, 1.2, 0);
    this.lHand = new THREE.Vector3(0, 1.2, 0);
    this.head = new THREE.Vector3(0, 1.7, 0);
    this.setTier(tier);
  }

  setTier(tier) {
    this.cloth.mesh.visible = tier.cloth;
    this.cloth.iterations = tier.clothIterations || 2;
    this.useCloth = tier.cloth;
    this.cloth.reset();
    // Без HDR слои света складываются уже после цветокоррекции и горят вдвое ярче
    this.trails.forEach((t) => {
      t.trail.uniforms.uK.value = tier.post ? 1 : 0.5;
    });
  }

  /** Запоминает новый тик, чтобы между тиками двигаться плавно. */
  read(state, f) {
    if (state.tick === this.stateTick) return false;
    const steps =
      this.stateTick < 0 || state.tick < this.stateTick ? 0 : state.tick - this.stateTick;
    const x = worldX(f.x / UNIT);
    const y = worldY(f.y / UNIT);
    const jump = steps === 0 || Math.abs(x - this.curX) > 1.2;
    // За один кадр могло пройти несколько тиков: сглаживаем только последний
    this.prevX = jump ? x : x - (x - this.curX) / steps;
    this.prevY = jump ? y : y - (y - this.curY) / steps;
    this.curX = x;
    this.curY = y;
    /** Докуда долетит: по этой высоте камера заранее отъезжает. */
    this.apex = f.vy > 0 ? y + (f.vy * f.vy) / (2 * PHYSICS.gravity) / UNIT / 100 : y;
    const fresh =
      f.action !== this.action || f.serial !== this.serial || f.actionTick < this.curTick;
    if (fresh) {
      this.serial = f.serial;
      this.action = f.action;
      this.animator.begin(f.action, jump && steps !== 1);
      this.prevTick = Math.max(0, f.actionTick - 1);
    } else this.prevTick = f.actionTick > this.curTick ? f.actionTick - 1 : f.actionTick;
    this.curTick = f.actionTick;
    this.stateTick = state.tick;
    if (jump) {
      this.cloth.reset();
      this.trails.forEach((t) => t.trail.clear());
    }
    return fresh;
  }

  /** Где боец по правилам боя между двумя тиками, метры. */
  coreX(alpha) {
    return lerp(this.prevX, this.curX, alpha);
  }

  /** Докуда тело дотягивается в сторону точки x: от неё до ближайшей кости, со знаком side. */
  nearest(x, side) {
    let near = Infinity;
    const { all } = this.rig;
    for (let i = 0; i < all.length; i++) {
      if (all[i]) near = Math.min(near, (all[i].matrixWorld.elements[12] - x) * side);
    }
    return near;
  }

  update(state, f, alpha, dt, time, wind) {
    const frozen = state.hitstop > 0;
    this.facing = f.facing;
    const a = frozen ? 1 : alpha;
    const x = this.coreX(a) + this.shift;
    const y = lerp(this.prevY, this.curY, a);
    const tick = lerp(this.prevTick, this.curTick, frozen ? 1 : alpha);
    const moved = (x - this.x) * this.facing;
    this.x = x;
    this.y = y;
    // Дрожь того, кого ударили, пока держится стоп-кадр
    this.shake *= Math.exp(-dt * 13);
    const jitter = Math.sin(time * 118) * this.shake;
    // Из нокаута выходят только в новый раунд: там боец сразу на линии боя
    if (f.action === 'ko') this.z += (-FALL_BACK * this.look.scale - this.z) * damp(3, dt);
    else this.z = 0;
    this.root.position.set(x + jitter, y, this.z);
    this.turnToCamera(f.action === 'win', dt);
    this.applyFacing(OPEN_YAW + this.turn);

    this.animator.update(f, tick, dt, Math.abs(moved) > 0.5 ? 0 : moved, frozen);
    this.holdWeapon(f.action, dt);

    const su = startupOf(f.action);
    const attacking = ATTACKS[f.action] === 1;
    const charging = (f.action === 'special' || f.action === 'special2') && tick < su;
    this.charge = charging ? saturate(tick / su) : 0;
    this.auraTo = charging ? 0.4 + 0.6 * this.charge : f.phase2 ? 0.3 : 0;
    const tail = f.action === 'heavy' ? 7 : f.action === 'air' ? 12 : 6;
    this.swinging = attacking && tick > su - 4 && tick < su + tail + (f.mark ? f.mark - su : 0);
    // Замедленного льдом видно по холодной кромке
    if (f.slow > 0 && !charging) {
      this.uniforms.uAuraColor.value.setRGB(0.55, 0.85, 1);
      this.auraTo = Math.max(this.auraTo, 0.4);
    } else this.uniforms.uAuraColor.value.copy(f.phase2 ? this.pal.second : this.pal.body);
    if (this.look.lid) {
      const { uLid } = this.uniforms;
      // Ткань опадает, когда тело уже на полу
      if (f.action !== 'ko') uLid.value = LID_OFF;
      else if (tick > f.actionLen + SETTLE) {
        const from = Math.min(uLid.value, 1.6);
        uLid.value = from + (this.look.lid - from) * damp(9, dt);
      }
    }
    this.finish(dt, time, wind);
  }

  /** Победитель доворачивается лицом к зрителю, в какую бы сторону ни закончился его клип. */
  turnToCamera(on, dt) {
    if (!on) {
      this.turn *= Math.exp(-dt * 9);
      return;
    }
    const m = this.rig.bones[B.Spine2].matrixWorld;
    _v.copy(this.chestAxis).transformDirection(m);
    // Угол груди от направления на камеру; зеркальный боец крутится в обратную сторону
    const off = Math.atan2(_v.x, _v.z) - this.facing * WIN_YAW;
    const wrapped = Math.atan2(Math.sin(off), Math.cos(off));
    this.turn += wrapped * this.facing * damp(3.2, dt);
  }

  /** Доворачивает оружие в кисти вокруг взгляда зрителя: готовый клип держит его перед лицом. */
  holdWeapon(action, dt) {
    if (!this.holds.length) return;
    const to = this.look.hold[action];
    this.holds.forEach((h) => {
      h.angle += ((to?.[h.s] || 0) - h.angle) * damp(to ? 6 : 26, dt);
      h.node.quaternion.copy(h.rest);
      if (Math.abs(h.angle) < 0.002) return;
      h.node.parent.updateWorldMatrix(true, false);
      _v.set(this.facing * Math.sin(WIN_YAW), 0, Math.cos(WIN_YAW));
      _v.transformDirection(_m.copy(h.node.parent.matrixWorld).invert());
      h.node.quaternion.premultiply(_q.setFromAxisAngle(_v, -h.angle));
    });
  }

  /**
   * Сколько места победитель занимает в кадре с минуты победы: рамка на каждые WIN_STEP секунд.
   * Меряем за бойца, смотрящего вправо; для смотрящего влево left и right — зеркало.
   */
  measureWin() {
    const sin = Math.sin(WIN_AZIMUTH);
    const cos = Math.cos(WIN_AZIMUTH);
    const look = (p) => {
      const k = WIN_DIST / (WIN_DIST - p.x * sin - p.z * cos);
      return p.set((p.x * cos - p.z * sin) * k, 1 + (p.y - 1) * k, 0);
    };
    const f = { actionLen: 0 };
    this.facing = 1;
    this.root.position.set(0, 0, 0);
    this.animator.begin('idle', true);
    this.animator.update(f, 0, 0, 0, false);
    this.animator.begin('win');
    this.winBoxes = [];
    for (let i = 0; i < WIN_SHOTS; i++) {
      for (let j = 0; j < 3; j++) {
        this.applyFacing(OPEN_YAW + this.turn);
        this.root.updateMatrixWorld(true);
        this.turnToCamera(true, WIN_STEP / 3);
        this.animator.update(f, (i + j / 3) * WIN_STEP * 60, WIN_STEP / 3, 0, false);
        this.holdWeapon('win', WIN_STEP / 3);
      }
      this.applyFacing(OPEN_YAW + this.turn);
      this.root.updateMatrixWorld(true);
      const box = { left: 0, right: 0, top: 0 };
      this.footing.extend(box, look);
      this.winBoxes.push(box);
    }
    this.facing = this.side ? -1 : 1;
    this.turn = 0;
    this.animator.first = true;
    this.animator.action = '';
    this.holds.forEach((h) => {
      h.angle = 0;
      h.node.quaternion.copy(h.rest);
    });
  }

  /** Рамка победителя сейчас и на ближайшую секунду: камера отъезжает раньше, чем поднимутся руки. */
  winBox() {
    const now = Math.floor(this.curTick / 60 / WIN_STEP);
    const last = WIN_SHOTS - 1;
    const box = { left: 0, right: 0, top: 0 };
    for (let i = Math.max(0, now - 2); i <= now + 9; i++) {
      const b = this.winBoxes[Math.min(i, last)];
      box.left = Math.min(box.left, b.left);
      box.right = Math.max(box.right, b.right);
      box.top = Math.max(box.top, b.top);
    }
    return box;
  }

  /**
   * Сколько места боец с оружием занимает на витрине: idle — в стойке при всех поворотах,
   * intro — вместе со вступительным взмахом. Позы после этого начинаются заново.
   */
  measureShowcase(yaws) {
    const empty = () => ({ left: 0, right: 0, top: 0 });
    const box = { intro: empty(), idle: empty() };
    const look = (to, time, yaw) => {
      this.showcase(0.2, time, yaw);
      this.footing.extend(to);
    };
    for (let t = 0; t < INTRO; t += INTRO / 7) look(box.intro, t, yaws[1]);
    for (let i = 0; i < 6; i++) look(box.idle, INTRO + 1 + i * 0.4, yaws[i % yaws.length]);
    this.animator.first = true;
    this.animator.action = '';
    this.cloth.reset();
    this.trails.forEach((t) => t.trail.clear());
    return box;
  }

  /** Витрина на экране выбора: боец один, лицом к зрителю. */
  showcase(dt, time, yaw) {
    this.x = 0;
    this.y = 0;
    this.root.position.set(0, 0, 0);
    this.flip.scale.set(this.scale, this.scale, this.scale);
    this.yaw.rotation.y = yaw;
    this.animator.showcase(dt, time);
    this.swinging = time > 0.5 && time < 1;
    this.charge = 0;
    this.auraTo = 0;
    this.facing = 1;
    this.finish(dt, time, 0.6);
  }

  applyFacing(open) {
    // Соперник справа — зеркало: оружие у обоих со стороны камеры, силуэты читаются одинаково
    this.flip.scale.set(this.scale * this.facing, this.scale, this.scale);
    this.yaw.rotation.y = Math.PI / 2 - open;
  }

  finish(dt, time, wind) {
    this.flash *= Math.exp(-dt / 0.055);
    this.aura += (this.auraTo - this.aura) * damp(this.auraTo > this.aura ? 14 : 5, dt);
    const u = this.uniforms;
    u.uFlash.value = this.flash < 0.01 ? 0 : this.flash;
    u.uAura.value = this.aura;
    u.uClock.value = time;
    u.uGlow.value = 1 + this.aura * 0.9 + 0.12 * Math.sin(time * 3.1 + this.side * 2);

    this.root.updateMatrixWorld(true);
    const low = this.footing.lowest();
    if (low < -SINK) {
      this.root.position.y -= low + SINK;
      this.root.updateMatrixWorld(true);
    }
    const { bones } = this.rig;
    this.chest.setFromMatrixPosition(bones[B.Spine2].matrixWorld);
    this.head.setFromMatrixPosition(bones[B.Head].matrixWorld);
    this.hand.setFromMatrixPosition(bones[B.RightHand].matrixWorld);
    this.lHand.setFromMatrixPosition(bones[B.LeftHand].matrixWorld);
    for (let i = 0; i < this.trails.length; i++) {
      const t = this.trails[i];
      t.a.setFromMatrixPosition(t.base.matrixWorld);
      t.b.setFromMatrixPosition(t.tip.matrixWorld);
      t.trail.emitting = this.swinging;
      t.trail.update(dt, t.a, t.b);
    }
    if (this.useCloth) {
      for (let i = 0; i < this.cloth.spheres.length; i++) {
        const s = this.cloth.spheres[i];
        s.c.setFromMatrixPosition(s.bone.matrixWorld);
        s.c.y += s.dy;
      }
      this.cloth.update(dt, time + this.side * 7, -this.facing, wind);
    }
  }

  /** Точка, из которой сверкает оружие. */
  weaponPoint(out) {
    const t = this.trails[0];
    return t ? out.lerpVectors(t.a, t.b, 0.7) : out.copy(this.hand);
  }

  hurt(power, color) {
    this.flash = Math.max(this.flash, Math.min(0.7, 0.3 + power * 0.2));
    this.uniforms.uFlashColor.value.copy(color);
    this.shake = Math.max(this.shake, 0.022 + 0.02 * power);
  }

  dispose() {
    this.holder.removeFromParent();
    // Геометрия и текстуры GLB общие с кэшем: их освобождает владелец кэша
    if (this.isFallback) disposeTree(this.root);
    else {
      this.root.traverse((o) => {
        if (o.skeleton) o.skeleton.dispose();
        if (o.isMesh)
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      });
    }
    Object.values(this.depth).forEach((m) => m.dispose());
    disposeTree(this.cloth.mesh);
    this.trails.forEach((t) => disposeTree(t.trail.mesh));
  }
}
