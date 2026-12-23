import * as THREE from 'three';
import { CLIP_EVENTS, animsUrl, loadGLB, remember } from './assets.js';
import { airTime } from './grounded.js';
import { B } from './rig.js';

/** Имя действия в бою → имя клипа из контракта. */
export const CLIP_OF = {
  intro: 'intro',
  idle: 'idle',
  walkF: 'walk_f',
  walkB: 'walk_b',
  jump: 'jump',
  land: 'jump',
  light1: 'light1',
  light2: 'light2',
  light3: 'light3',
  heavy: 'heavy',
  air: 'air',
  special: 'special',
  special2: 'special',
  block: 'block',
  blockHit: 'block_hit',
  parry: 'parry',
  hit: 'hit',
  hitHeavy: 'hit_heavy',
  stagger: 'stagger',
  launch: 'knockdown',
  down: 'knockdown',
  getup: 'getup',
  ko: 'ko',
  win: 'win',
  lose: 'lose',
};

const cleanName = (n) => n.replace(/^.*\//, '').replace(/^mixamorig[:_]?/i, '');

/** Поза T скелета, на котором записаны движения: повороты костей и их родителей в осях модели. */
export function restOf(scene) {
  scene.updateMatrixWorld(true);
  const inv = scene.matrixWorld.clone().invert();
  const rest = new Map();
  const m = new THREE.Matrix4();
  const s = new THREE.Vector3();
  scene.traverse((o) => {
    if (!o.parent || o === scene) return;
    const e = {
      rot: new THREE.Quaternion(),
      parentRot: new THREE.Quaternion(),
      pos: new THREE.Vector3(),
      parentMatrix: new THREE.Matrix4(),
    };
    m.multiplyMatrices(inv, o.matrixWorld).decompose(e.pos, e.rot, s);
    e.parentMatrix.multiplyMatrices(inv, o.parent.matrixWorld);
    e.parentMatrix.decompose(new THREE.Vector3(), e.parentRot, s);
    rest.set(cleanName(o.name), e);
  });
  return rest;
}

/** Библиотеки движений по стилям. Одна загрузка на стиль за жизнь рендера. */
export class ClipLibrary {
  constructor() {
    this.styles = new Map();
  }

  async load(style, onProgress) {
    const clips = await remember(this.styles, style, async () => {
      const gltf = await loadGLB(animsUrl(style), onProgress);
      const map = new Map();
      const rest = gltf ? restOf(gltf.scene) : null;
      gltf?.animations.forEach((clip) => {
        // Экспорт из Blender иногда добавляет к имени клипа имя арматуры
        const name = clip.name.replace(/^.*\|/, '');
        // Удар ногой в прыжке спецприёмом не годится: пока такой клип, работает поза из кода
        if (name === 'special' && airTime(gltf.scene, clip) > 0.3) return;
        const info = CLIP_EVENTS[style]?.[name] || {};
        map.set(name, {
          clip,
          rest,
          dur: clip.duration || info.dur || 1,
          contact: info.contact > 0 && info.contact < 1 ? info.contact : 0.35,
        });
      });
      return map;
    });
    // Не загрузилось — бой идёт на позах из кода
    return clips || new Map();
  }
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();

/**
 * Проигрывает клипы на скелете бойца: по времени, которое задаёт бой, а не часы.
 *
 * Клип записан на своём скелете, у бойца оси костей и рост могут быть другими. Поворот
 * переносится как отличие от позы T в осях модели: это пара постоянных множителей на кость.
 */
export class ClipSampler {
  constructor(rig, clips) {
    this.clips = new Map();
    this.hipsRest = rig.restPos[B.Hips].clone();
    this.parentInv = rig.hipsParentInv;
    const index = new Map(rig.all.map((b, i) => [b ? cleanName(b.name) : `-${i}`, i]));
    clips?.forEach(({ clip, dur, contact, rest }, name) => {
      const rot = [];
      let hips = null;
      clip.tracks.forEach((track) => {
        const dot = track.name.lastIndexOf('.');
        const bone = cleanName(track.name.slice(0, dot));
        const kind = track.name.slice(dot + 1);
        const src = rest?.get(bone);
        if (!src) return;
        if (kind === 'quaternion' && index.has(bone)) {
          const i = index.get(bone);
          const buf = new Float32Array(4);
          rot.push({
            at: i * 4,
            buf,
            it: track.createInterpolant(buf),
            pre: rig.allParentInv[i].clone().multiply(src.parentRot),
            post: src.rot.clone().invert().multiply(rig.allRest[i]),
          });
        } else if (kind === 'position' && bone === 'Hips') {
          const buf = new Float32Array(3);
          hips = {
            buf,
            it: track.createInterpolant(buf),
            toModel: src.parentMatrix,
            rest: src.pos,
            // Рост разный: высота таза и шаг меняются в той же пропорции
            scale: this.hipsRest.y / (src.pos.y || 1),
          };
        }
      });
      if (rot.length) this.clips.set(name, { rot, hips, dur, contact });
    });
  }

  get(name) {
    return this.clips.get(name) || null;
  }

  /** Кадр клипа в доле p пишется в буфер локальных поворотов и в положение таза. */
  sample(c, p, outRot, outHips) {
    const t = Math.max(0, Math.min(1, p)) * c.dur;
    for (let i = 0; i < c.rot.length; i++) {
      const r = c.rot[i];
      r.it.evaluate(t);
      _q.fromArray(r.buf).premultiply(r.pre).multiply(r.post).toArray(outRot, r.at);
    }
    if (c.hips) {
      c.hips.it.evaluate(t);
      _p.fromArray(c.hips.buf).applyMatrix4(c.hips.toModel).sub(c.hips.rest);
      outHips.copy(this.hipsRest).addScaledVector(_p, c.hips.scale).applyMatrix4(this.parentInv);
    } else outHips.copy(this.hipsRest).applyMatrix4(this.parentInv);
  }
}
