import * as THREE from 'three';
import { MOVES, SPECIAL, getFighter } from '../core/index.js';
import { B } from './rig.js';
import { F, PoseSolver } from './poseSolver.js';
import { PoseBook } from './poses.js';
import { CLIP_OF, ClipSampler } from './clips.js';
import { clipsOf } from './fighterLooks.js';
import { saturate } from './util.js';

const TICK = 1 / 60;
/** Сколько секунд на витрине длится вступительный взмах. */
export const INTRO = 1.4;
/**
 * Сколько метров боец роста 1.8 м проходит за один круг клипа ходьбы. Замерено по опорной стопе:
 * с другим числом ноги скользят. Короткий шаг назад у fast чуть растянут, иначе ноги мельтешат.
 */
const STRIDE = {
  fast: { walkF: 0.93, walkB: 0.76 },
  mid: { walkF: 1.57, walkB: 1.45 },
  heavy: { walkF: 1.5, walkB: 1.35 },
};
/** Контакт в позах из кода всегда стоит на этой доле. */
const POSE_CONTACT = 0.35;

/** Сколько секунд перетекать в действие. Удары и попадания обязаны читаться сразу. */
const FADE = {
  hit: 0.03,
  hitHeavy: 0.03,
  parry: 0.03,
  stagger: 0.05,
  launch: 0.05,
  ko: 0.05,
  light1: 0.05,
  light2: 0.05,
  light3: 0.05,
  heavy: 0.07,
  air: 0.06,
  special: 0.07,
  special2: 0.07,
  block: 0.06,
  blockHit: 0.03,
  down: 0.08,
  land: 0.05,
  win: 0.25,
  lose: 0.25,
  idle: 0.16,
};

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** Замах приёма в тиках: на нём сидит контакт. 0 — это не атака. */
export function startupOf(action) {
  if (action === 'special' || action === 'special2') return SPECIAL.startup;
  return MOVES[action]?.startup || 0;
}

/**
 * Переводит действие боя в позу скелета. Время берётся из actionTick, поэтому стоп-кадр
 * и ускоренные приёмы видны сами собой, а контакт всегда попадает на первый активный тик.
 */
export class Animator {
  /** @param scale во сколько раз боец на сцене крупнее своей модели */
  constructor(rig, look, slug, clips, weaponDir, scale) {
    this.rig = rig;
    this.stride = STRIDE[clipsOf(look)];
    this.scale = scale;
    this.def = getFighter(slug);
    this.poses = new PoseBook(look.style, look.grip, this.def.special.kind);
    this.solver = new PoseSolver(rig, weaponDir);
    this.clips = new ClipSampler(rig, clips);
    const n = rig.all.length * 4;
    this.target = new Float32Array(n);
    this.shown = new Float32Array(n);
    this.from = new Float32Array(n);
    this.shown.set(rig.idleLocal);
    this.hipsTarget = new THREE.Vector3();
    this.hipsShown = new THREE.Vector3();
    this.hipsFrom = new THREE.Vector3();
    this.vec = new Float32Array(F.SIZE);
    this.action = '';
    this.serial = -1;
    this.tick = 0;
    this.fade = 1;
    this.fadeLen = 0.1;
    this.clock = Math.random() * 3;
    this.phase = 0;
    /** Круги ходьбы: вперёд растут, назад убывают. */
    this.steps = 0;
    this.creep = 0;
    this.first = true;
  }

  /** Начать новое действие с плавным переходом от того, что сейчас на экране. */
  begin(action, instant) {
    this.from.set(this.shown);
    this.hipsFrom.copy(this.hipsShown);
    this.fade = instant || this.first ? 1 : 0;
    this.fadeLen = FADE[action] ?? 0.1;
    this.action = action;
    this.creep = 0;
    this.first = false;
  }

  /** Доля клипа для атаки: замах сжат до контакта, остальное до конца приёма. */
  warp(tick, len, contact, mark) {
    const { action } = this;
    const s = startupOf(action);
    if (action === 'air') {
      return tick < s ? (tick / s) * contact : contact + (1 - contact) * saturate((tick - s) / 14);
    }
    const kind = action === 'special' ? this.def.special.kind : '';
    if (kind === 'dash' && tick >= s) {
      // Рывок держит позу контакта, пока не долетит; mark — тик касания
      if (!mark) return contact * (1 + 0.04 * Math.sin(tick * 0.8));
      return contact + (1 - contact) * saturate((tick - mark) / Math.max(1, len - mark));
    }
    if (kind === 'pull' && tick >= s) {
      const gap = this.def.special.gap || 14;
      const second = Math.min(0.62, contact + 0.3);
      const t = tick - s;
      if (t < gap) return contact + (second - contact) * (t / gap);
      return second + (1 - second) * saturate((t - gap) / Math.max(1, len - s - gap));
    }
    if (tick < s) return contact * (tick / s);
    return contact + (1 - contact) * saturate((tick - s) / Math.max(1, len - s));
  }

  progress(tick, len, contact, dur, mark) {
    const { action } = this;
    switch (action) {
      case 'block':
        return saturate(tick / 6);
      case 'launch':
        return saturate(tick / Math.max(1, len));
      case 'ko': {
        // Полёт занимает первую часть клипа, дальше тело доезжает по полу
        const fly = Math.max(10, len);
        const hit = contact > 0.4 ? contact : 0.55;
        return tick < fly ? (tick / fly) * hit : hit + (1 - hit) * saturate((tick - fly) / 34);
      }
      case 'win':
      case 'lose':
        return saturate((tick * TICK) / dur);
      case 'land':
        return saturate(tick / Math.max(1, len));
      default:
        if (startupOf(action)) return this.warp(tick, len, contact, mark);
        return len > 0 ? saturate(tick / len) : saturate((tick * TICK) / dur);
    }
  }

  /**
   * @param f боец из состояния боя
   * @param tick тик действия вместе с долей кадра
   * @param moved сколько метров прошёл вперёд с прошлого кадра
   */
  update(f, tick, dt, moved, slowmo) {
    this.clock += dt;
    this.phase += moved * 5.2;
    const stride = this.stride[this.action];
    if (stride) this.steps += moved / (stride * this.scale);
    // На стоп-кадре движение не замирает совсем, а ползёт
    this.creep = slowmo ? Math.min(0.6, this.creep + dt * 5) : this.creep * Math.exp(-dt * 20);
    const t = tick + this.creep;
    this.pose(this.action, t, f.actionLen, f.mark || 0);
    this.blend(dt);
  }

  pose(action, tick, len, mark) {
    const clip = this.clips.get(CLIP_OF[action]);
    if (clip) {
      let p;
      if (action === 'idle') p = (this.clock / clip.dur) % 1;
      else if (action === 'walkF' || action === 'walkB') {
        // Клип шага назад сам идёт назад: чем дальше отошёл, тем дальше по клипу
        const circle = (action === 'walkB' ? -this.steps : this.steps) % 1;
        p = circle < 0 ? circle + 1 : circle;
      } else if (action === 'land') p = 0.8 + 0.2 * this.progress(tick, len, 0, 1);
      else if (action === 'jump') p = 0.12 + 0.68 * this.progress(tick, len, 0, 1);
      else if (action === 'launch') p = clip.contact * this.progress(tick, len, 0, 1);
      else if (action === 'down')
        p =
          clip.contact +
          (1 - clip.contact) * saturate(tick / Math.max(1, Math.min(len, clip.dur * 30)));
      else p = this.progress(tick, len, clip.contact, clip.dur, mark);
      this.target.set(this.rig.idleLocal);
      this.clips.sample(clip, p, this.target, this.hipsTarget);
      return;
    }
    if (action === 'idle') this.poses.idle(this.clock, this.vec);
    else if (action === 'walkF') this.poses.walk(this.phase, 1, this.vec);
    else if (action === 'walkB') this.poses.walk(this.phase, -1, this.vec);
    else {
      const p = this.progress(tick, len, POSE_CONTACT, action === 'win' ? 0.9 : 0.8, mark);
      this.poses.sample(action, p, this.vec);
      if (action === 'win' || action === 'lose') {
        this.vec[F.hips + 1] += Math.sin(this.clock * 2) * 0.008;
        this.vec[F.spine + 1] += Math.sin(this.clock * 2) * 0.03;
      }
    }
    this.target.set(this.rig.idleLocal);
    this.solver.solve(this.vec, this.target, this.hipsTarget);
  }

  blend(dt) {
    const { rig, target, shown, from } = this;
    if (this.fade < 1) this.fade = Math.min(1, this.fade + dt / this.fadeLen);
    const k = this.fade * this.fade * (3 - 2 * this.fade);
    for (let i = 0; i < rig.all.length; i++) {
      const b = rig.all[i];
      if (!b) continue;
      const o = i * 4;
      if (k < 1) {
        _qa.fromArray(from, o);
        _qa.slerp(_qb.fromArray(target, o), k);
      } else _qa.fromArray(target, o);
      _qa.toArray(shown, o);
      b.quaternion.copy(_qa);
    }
    _v.copy(this.hipsTarget);
    if (k < 1) _v.lerpVectors(this.hipsFrom, this.hipsTarget, k);
    this.hipsShown.copy(_v);
    rig.bones[B.Hips]?.position.copy(_v);
  }

  /** Витрина: стойка, а в начале короткая демонстрация длиной INTRO. */
  showcase(dt, time) {
    this.clock += dt;
    if (time < INTRO) {
      if (this.action !== 'intro') this.begin('intro', true);
      this.pose('intro', time / TICK, 84, 0);
    } else {
      if (this.action !== 'idle') this.begin('idle');
      this.pose('idle', 0, 0, 0);
    }
    this.blend(dt);
  }
}
