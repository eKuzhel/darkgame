/**
 * Рендер «Турнира легенд». Контракт: src/game/SPEC.md, раздел 4.
 * Состояние боя только читает: на ход боя ничего отсюда не влияет.
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { getFighter } from '../core/index.js';
import { Arena } from './arena.js';
import { fighterUrl, loadGLB, remember } from './assets.js';
import { CameraRig } from './cameraRig.js';
import { ClipLibrary } from './clips.js';
import { INTRO, startupOf } from './animator.js';
import { Fighter } from './fighter.js';
import { clipsOf, lookOf, sameHue } from './fighterLooks.js';
import { Fx } from './fx/index.js';
import { Lighting } from './lighting.js';
import { installToneMapping, Post } from './post.js';
import { QualityGovernor, TIERS, nextTierDown, recallQuality, rememberQuality } from './quality.js';
import { Reflection } from './reflection.js';
import { slideTo, spread } from './spacing.js';
import { UNIT, breath, damp, disposeTree, lerp, worldX, worldY } from './util.js';

const WHITE = new THREE.Color(1, 1, 1);
/** Сколько моделей держать в памяти: двое бойцов и пара просмотренных на выборе. */
const CACHE = 4;
/** Сколько секунд ступень ждёт паузы или конца раунда, прежде чем смениться посреди боя. */
const TIER_PATIENCE = 4;
/** Какой стороной предмет рисуется в тень: так же решает three.js. */
const SHADOW_SIDE = {
  [THREE.FrontSide]: THREE.BackSide,
  [THREE.BackSide]: THREE.FrontSide,
  [THREE.DoubleSide]: THREE.DoubleSide,
};
/** Витрина: боец качается вокруг угла at на swing радиан. */
const TURN = { at: 0.55, swing: 0.4, speed: 0.35 };
/** Холст может достаться следующему бою: помним, кто им владеет сейчас. */
const owners = new WeakMap();

const _p = new THREE.Vector3();
const _h = new THREE.Vector3();

export function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch (e) {
    return false;
  }
}

/** Файл загрузился, но бойца в нём нет: скелет другой или пропала сетка. Тогда тоже тело из кода. */
function usable(scene) {
  let skin = false;
  scene.traverse((o) => {
    skin = skin || !!o.isSkinnedMesh;
  });
  const ok =
    skin &&
    ['Hips', 'Spine2', 'Head', 'LeftHand', 'RightHand'].every((n) => scene.getObjectByName(n));
  if (!ok) console.warn('[game] в файле бойца нет скелета, беру запасное тело');
  return ok;
}

class Renderer {
  constructor({ canvas, quality = 'auto', onContext }) {
    installToneMapping();
    this.canvas = canvas;
    this.onContext = onContext;
    this.auto = !TIERS[quality];
    const start = this.auto ? recallQuality() : { tier: quality };
    this.tier = TIERS[start.tier];
    this.gl = new THREE.WebGLRenderer({
      canvas,
      // На mid и high сцена сглаживается в своей мишени, второе сглаживание холста — пустая трата
      antialias: !this.tier.post,
      powerPreference: 'high-performance',
      stencil: false,
    });
    owners.set(canvas, this);
    const { gl } = this;
    gl.info.autoReset = false;
    gl.setClearColor(0x000000, 1);
    gl.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.rig = new CameraRig();
    this.lighting = new Lighting(gl, this.scene, this.tier);
    this.arena = new Arena(this.scene, this.tier);
    this.post = new Post(gl, this.scene, this.rig.camera);
    this.reflection = new Reflection(gl, this.scene, this.arena.reflect);
    this.fx = new Fx(this.scene, this.lighting, this.arena.noise, this.tier, {
      shock: (p, size, amp, dur) => this.post.shock(p, size, amp, dur),
      flash: (k, color) => this.post.hitFlash(k, color),
      aberration: (k) => this.post.kickAberration(k),
      trauma: (k) => this.rig.shake(k),
      pulse: (k) => this.arena.flare(k),
    });
    this.library = new ClipLibrary();
    this.models = new Map();
    this.fighters = [];
    this.preview = null;
    this.previewTime = 0;
    this.governor = new QualityGovernor(start.limit);
    /** Снижение ступени, которое ждёт готовых шейдеров и удобной минуты. */
    this.pending = null;
    this.probing = false;
    this.time = 0;
    this.lastTick = -1;
    this.paused = false;
    this.lost = false;
    this.token = 0;
    this.warming = 0;
    /** Тень оружия и прочих сеток без скелета: только чтобы собрать программу заранее. */
    this.depth = new THREE.MeshDepthMaterial();
    this.size = { w: 2, h: 2, dpr: 1 };
    this.counts = { drawCalls: 0, triangles: 0 };
    this.onTrail = (p, x, y, fresh) => {
      if (fresh) this.fx.projectileTrail(p, x, y, this.fighters[p.owner].pal);
    };

    this.motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.onMotion = () => {
      const calm = !!this.motion?.matches;
      this.rig.calm = calm;
      this.post.calm = calm;
    };
    this.motion?.addEventListener?.('change', this.onMotion);
    this.onMotion();
    this.onLost = (e) => {
      e.preventDefault();
      this.lost = true;
      this.pending = null;
      this.onContext?.(true);
    };
    this.onRestored = async () => {
      // Обычные текстуры и буферы three.js зальёт сам, а мишени и снимок окружения — заново
      this.lost = false;
      this.post.forget();
      this.reflection.forget();
      this.lighting.ready = this.lighting.rebuildEnvironment();
      this.applySize();
      await this.warmUp();
      this.governor.reset();
      if (!this.dead && !this.lost) this.onContext?.(false);
    };
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.applyTier();
    this.resize(
      canvas.clientWidth || 300,
      canvas.clientHeight || 150,
      window.devicePixelRatio || 1,
    );
    this.arena.loadModel();
  }

  // ------------------------------------------------------------ загрузка

  /** Модель из файла: копия со своими материалами. Нет файла — null, тело соберёт код. */
  async model(slug, onProgress) {
    const job = remember(this.models, slug, () => loadGLB(fighterUrl(slug), onProgress));
    // Недавние в конец: первым вытеснится самый старый
    this.models.delete(slug);
    this.models.set(slug, job);
    const gltf = await job;
    if (!gltf || !usable(gltf.scene)) return null;
    const copy = cloneSkinned(gltf.scene);
    copy.traverse((o) => {
      if (!o.isMesh) return;
      o.material = Array.isArray(o.material)
        ? o.material.map((m) => m.clone())
        : o.material.clone();
    });
    return copy;
  }

  trimCache(keep) {
    [...this.models.keys()].forEach((slug) => {
      if (this.models.size <= CACHE || keep.includes(slug)) return;
      const job = this.models.get(slug);
      this.models.delete(slug);
      job.then((gltf) => gltf && disposeTree(gltf.scene));
    });
  }

  async source(slug, onProgress) {
    const parts = [0, 0];
    const report = (i) => (k) => {
      parts[i] = k;
      onProgress?.((parts[0] + parts[1]) / 2);
    };
    const [gltf, clips] = await Promise.all([
      this.model(slug, report(0)),
      this.library.load(clipsOf(lookOf(slug)), report(1)),
    ]);
    onProgress?.(1);
    return { gltf, clips };
  }

  async loadFight({ player, opponent, onProgress }) {
    this.token += 1;
    const { token } = this;
    const parts = [0, 0];
    const report = (i) => (k) => {
      parts[i] = Math.max(parts[i], k);
      // Последние 10% — сборка шейдеров
      onProgress?.(((parts[0] + parts[1]) / 2) * 0.9);
    };
    const sources = await Promise.all([
      this.source(player, report(0)),
      this.source(opponent, report(1)),
      this.arena.loadModel(),
    ]);
    if (token !== this.token || this.dead) return;
    this.clearFighters();
    this.fighters = [player, opponent].map((slug, i) => this.addFighter(slug, i, sources[i]));
    if (sameHue(player, opponent)) this.fighters[1].uniforms.uTwin.value = 1;
    this.fighters.forEach((f, i) => {
      f.measureWin();
      this.fx.views.prepare(f.slug, i, f.pal, f.uniforms);
    });
    this.trimCache([player, opponent]);
    await this.warmUp();
    this.governor.reset();
    this.rig.cut = true;
    onProgress?.(1);
  }

  async loadPreview(slug) {
    this.token += 1;
    const { token } = this;
    const source = await this.source(slug);
    // Пока грузили, игрок уже листнул дальше
    if (token !== this.token || this.dead) return;
    this.clearFighters();
    this.preview = this.addFighter(slug, 0, source);
    this.previewTime = 0;
    this.previewBox = this.preview.measureShowcase([-1, 0, 1].map((k) => TURN.at + k * TURN.swing));
    this.rig.cut = true;
    this.trimCache([slug]);
    await this.warmUp();
    this.governor.reset();
  }

  addFighter(slug, side, source) {
    const f = new Fighter(slug, side, source, this.arena.noise, this.tier);
    this.scene.add(f.holder);
    return f;
  }

  clearFighters() {
    this.fx.clear();
    this.fx.releaseViews();
    this.fighters.forEach((f) => f.dispose());
    this.preview?.dispose();
    this.fighters = [];
    this.preview = null;
    this.lastTick = -1;
  }

  /**
   * Собирает шейдеры до боя, чтобы первый удар не дёргал кадр. Всё мелкими шагами: у нового игрока
   * кеш видеодрайвера пуст, и сборка одним куском замораживала экран соперников на секунду-полторы.
   */
  async warmUp() {
    const { token } = this;
    this.warming += 1;
    try {
      await this.lighting.ready;
      if (this.dead || this.lost || token !== this.token) return;
      this.buildPrograms();
      if ((await this.settlePrograms()) && (await this.uploadTextures())) await this.dryRun();
    } finally {
      this.warming -= 1;
    }
  }

  /** Ставит в очередь видеодрайвера все программы кадра: сцену, тени и проходы постобработки. */
  buildPrograms() {
    const { gl, scene, rig, post } = this;
    scene.updateMatrixWorld();
    gl.setRenderTarget(post.main || null);
    gl.compile(scene, rig.camera);
    if (this.tier.shadow) {
      const swapped = [];
      scene.traverse((o) => {
        if (!o.castShadow || !o.isMesh) return;
        const look = [o.material].flat()[0];
        const depth = o.customDepthMaterial || this.depth;
        depth.side = look.shadowSide ?? SHADOW_SIDE[look.side];
        // Карта меняет программу, хотя в тень и не попадает
        depth.map = look.map;
        swapped.push([o, o.material]);
        o.material = depth;
        gl.compile(o, rig.camera, scene);
      });
      swapped.forEach(([o, material]) => {
        o.material = material;
      });
    }
    post.compile(this.tier);
    gl.setRenderTarget(null);
  }

  /**
   * Ждёт, пока драйвер соберёт программы, и принимает их по одной: первое обращение к каждой стоит
   * десятки миллисекунд даже у готовой.
   * @returns {Promise<boolean>} false — сцену тем временем сменили, греть нечего
   */
  async settlePrograms() {
    const { token } = this;
    const actual = () => !this.dead && !this.lost && token === this.token;
    const until = performance.now() + 6000;
    const { programs } = this.gl.info;
    let queue = [...programs];
    while (queue.length && actual()) {
      // Программу могли удалить вместе с прежним бойцом
      queue = queue.filter((program) => programs.includes(program));
      const i = queue.findIndex((program) => program.isReady());
      if (i >= 0) queue.splice(i, 1)[0].getUniforms();
      else if (performance.now() > until) break;
      // Ждём по очереди намеренно: в этом весь смысл
      // eslint-disable-next-line no-await-in-loop
      await breath(i < 0 ? 10 : 0);
    }
    return actual();
  }

  /**
   * Картинки уходят в видеокарту по одной за шаг: все разом заморозили бы экран соперников.
   * @returns {Promise<boolean>} false — сцену тем временем сменили, греть нечего
   */
  async uploadTextures() {
    const { token } = this;
    const list = new Set();
    this.scene.traverse((o) => {
      if (o.material)
        [o.material].flat().forEach((m) => {
          Object.values(m).forEach((v) => {
            if (v?.isTexture && v.image && !v.isRenderTargetTexture) list.add(v);
          });
        });
    });
    for (const texture of list) {
      if (this.dead || this.lost || token !== this.token) return false;
      this.gl.initTexture(texture);
      await breath();
    }
    return !this.dead && !this.lost && token === this.token;
  }

  /**
   * Невидимые кадры со всеми эффектами: видеодрайвер достраивает программы только при первой
   * отрисовке, и без этого первый спецприём дал бы рывок в сотни миллисекунд. Предметы сцены идут
   * порциями: драйвер задумался — порция снова маленькая, и страница успевает рисовать своё.
   */
  async dryRun() {
    const { token } = this;
    const list = [];
    this.scene.traverse((o) => {
      if (o.isMesh || o.isPoints || o.isLine || o.isSprite) list.push(o);
    });
    // Первый кадр пустой: в нём собирается одна постобработка
    let size = 0;
    for (let from = 0; from < list.length || !size; ) {
      if (this.dead || this.lost || token !== this.token) return;
      const start = performance.now();
      this.dryFrame(new Set(list.slice(from, from + size)));
      from += size;
      // eslint-disable-next-line no-await-in-loop
      await this.drained();
      size = size && performance.now() - start < 25 ? size * 2 : 1;
    }
  }

  /** Кадр, в котором видны только выбранные предметы. Он закрыт чёрным: игрок его не увидит. */
  dryFrame(shown) {
    const hidden = [];
    const masks = [];
    this.scene.traverse((o) => {
      if (!o.visible) {
        o.visible = true;
        hidden.push(o);
      }
      if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && !shown.has(o)) {
        masks.push([o, o.layers.mask]);
        o.layers.mask = 0;
      }
    });
    const { uFlash, uFlashColor } = this.post.final.uniforms;
    this.post.flash = 1;
    uFlashColor.value.setRGB(0, 0, 0);
    this.draw(0);
    uFlash.value = 0;
    this.post.flash = 0;
    masks.forEach(([o, mask]) => {
      o.layers.mask = mask;
    });
    hidden.forEach((o) => {
      o.visible = false;
    });
  }

  /** Видеокарта дорисовала всё отправленное. Страница в это время не стоит. */
  async drained() {
    const gl = this.gl.getContext();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const until = performance.now() + 2000;
    do {
      // eslint-disable-next-line no-await-in-loop
      await breath();
    } while (
      !this.dead &&
      !this.lost &&
      fence &&
      gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED &&
      performance.now() < until
    );
    if (fence) gl.deleteSync(fence);
  }

  // ------------------------------------------------------------ кадр

  frame(state, alpha = 0, dt = 0) {
    // Пока греются шейдеры, на холсте остаётся прошлый кадр: новый ждал бы их все сразу
    if (this.dead || this.lost || this.warming) return;
    const step = Math.min(dt, 0.1);
    this.watchQuality(state, dt);
    this.time += step;
    this.arena.update(step);

    if (state && this.fighters.length) this.fightFrame(state, alpha, step);
    else if (this.preview) {
      this.previewTime += step;
      const f = this.preview;
      f.showcase(
        step,
        this.previewTime,
        TURN.at + Math.sin(this.previewTime * TURN.speed) * TURN.swing,
      );
      this.fx.blobs.set(0, 0, 0, 1.5);
      this.fx.blobs.set(1, 0, 0, 0.0001);
      this.lighting.follow(0);
      const { intro, idle } = this.previewBox;
      this.rig.preview(step, this.previewTime < INTRO ? intro : idle);
    }
    this.fx.update(step);
    this.compose();
    this.draw(step);
  }

  /** Медленные кадры: сначала дешёвые меры, ступень — когда готовы шейдеры и бою это не мешает. */
  watchQuality(state, dt) {
    const { governor } = this;
    if (this.pending) {
      const { pending } = this;
      pending.wait += dt;
      if (pending.queue.length) this.compileNext();
      else if (pending.fresh.every((p) => p.isReady())) {
        const calm = this.paused || !dt || !state || state.phase !== 'fight';
        if (calm || pending.wait > TIER_PATIENCE) this.stepDown();
      }
      return;
    }
    if (this.paused) return;
    const advice = governor.push(dt);
    if (!advice || !this.auto || this.tier.name === 'low') return;
    if (advice === 'down') this.prepareTier(TIERS[nextTierDown(this.tier.name)]);
    this.probing = advice !== 'restore';
    this.applySize();
    if (advice === 'restore') rememberQuality(this.tier.name, governor.limit);
  }

  /**
   * Собирает шейдеры следующей ступени заранее, по одному предмету сцены за кадр. Смена тонального
   * отображения и теней — это новые программы для всех материалов: разом они дали бы рывок.
   */
  prepareTier(tier) {
    this.pending = { tier, wait: 0, queue: [this.post, ...this.scene.children], fresh: [] };
  }

  compileNext() {
    const { gl, scene, rig, post } = this;
    const { tier, queue, fresh } = this.pending;
    const part = queue.pop();
    const before = new Set(gl.info.programs);
    const build = (to) => {
      gl.toneMapping = to.post ? THREE.NoToneMapping : THREE.CustomToneMapping;
      this.lighting.setTier({ shadow: to.shadow ? this.tier.shadow : 0 });
    };
    build(tier);
    gl.setRenderTarget(tier.post ? post.main : null);
    if (part === post) post.compile(tier);
    else gl.compile(part, rig.camera, scene);
    gl.setRenderTarget(null);
    build(this.tier);
    fresh.push(...gl.info.programs.filter((p) => !before.has(p)));
  }

  stepDown() {
    this.tier = this.pending.tier;
    this.pending = null;
    this.probing = false;
    this.applyTier();
    this.governor.reset();
    rememberQuality(this.tier.name, this.governor.limit);
  }

  /** Раздвигает картинку, чтобы бойцы не стояли друг в друге. Правила боя этого не видят. */
  separate(state, alpha, dt) {
    const [a, b] = this.fighters;
    const k = state.hitstop > 0 ? 1 : alpha;
    const push = spread(Math.abs(b.coreX(k) - a.coreX(k)), (a.look.scale + b.look.scale) / 2) / 2;
    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i];
      const side = i ? 1 : -1;
      const to = slideTo(f.action, f.nearest(this.fighters[1 - i].x, side), f.slide);
      f.slide += (to - f.slide) * damp(to > f.slide ? 9 : 6, dt);
      f.shift = side * (push + f.slide);
    }
  }

  fightFrame(state, alpha, dt) {
    const { fighters, fx } = this;
    const fresh = state.tick !== this.lastTick;
    if (state.tick < this.lastTick) fx.clear();
    this.lastTick = state.tick;
    const wind = 0.75 + 0.35 * Math.sin(this.time * 0.6);
    for (let i = 0; i < 2; i++) {
      if (fighters[i].read(state, state.fighters[i])) fighters[i].released = false;
    }
    this.separate(state, alpha, dt);
    for (let i = 0; i < 2; i++) {
      const f = fighters[i];
      f.update(state, state.fighters[i], alpha, dt, this.time, wind);
      fx.blobs.set(
        i,
        f.x,
        f.y,
        1.25 * f.scale * (f.action === 'down' || f.action === 'ko' ? 1.5 : 1),
        f.z,
      );
    }
    for (let i = 0; i < 2; i++) this.specialFx(state, i, dt);
    fx.views.update(state, alpha, dt, fresh, this.onTrail);

    const a = fighters[0];
    const b = fighters[1];
    const over = state.phase === 'roundEnd' || state.phase === 'over';
    let winner = null;
    if (over && a.action === 'win') winner = a;
    else if (over && b.action === 'win') winner = b;
    const intro =
      state.phase === 'intro' ? (state.phaseTick + alpha) / (state.round > 1 ? 45 : 92) : 1;
    this.rig.fight(dt, a, b, intro, winner);
    this.lighting.follow((a.x + b.x) / 2);
  }

  specialFx(state, i, dt) {
    const f = this.fighters[i];
    const foe = this.fighters[1 - i];
    const s = state.fighters[i];
    const { fx } = this;
    fx.vines.update(i === this.vineOwner ? dt : 0, f.lHand, foe.chest);
    if (s.phase2 && s.action !== 'ko') fx.rage(f.x, f.y, f.pal, dt);
    if (s.action !== 'special' && s.action !== 'special2') return;
    const def = getFighter(s.slug);
    const spec = s.action === 'special2' ? def.special2 : def.special;
    f.weaponPoint(_h);
    if (f.charge > 0) fx.charge(_h, f.pal, dt, f.charge);
    if (!f.released && s.actionTick >= startupOf(s.action)) {
      f.released = true;
      if (spec.kind === 'pull') this.vineOwner = i;
      fx.release(spec.kind, spec.type, f.x, f.y, f.facing, (spec.radius || 100) / 100, f.pal, _h);
    }
    if (spec.kind === 'dash' && f.released && s.vx !== 0) {
      fx.dashTrail(f.x, f.y, spec.type, f.facing, f.pal, dt);
    }
    if (spec.kind === 'trap') {
      const trap = state.traps.find((t) => t.owner === i);
      if (trap && trap.age >= spec.arm - 2 && f.trapId !== trap.id) {
        f.trapId = trap.id;
        fx.rootsBurst(worldX(trap.x / UNIT), f.pal);
      }
    }
  }

  // ------------------------------------------------------------ события

  handleEvents(events) {
    if (this.dead || !this.fighters.length) return;
    for (let i = 0; i < events.length; i++) this.event(events[i]);
  }

  event(e) {
    const { fx, rig, fighters } = this;
    const f = fighters[e.who] || fighters[0];
    const by = fighters[e.by ?? 1 - e.who] || f;
    const dir = by.facing;
    const p = _p.set(worldX((e.x || 0) / UNIT), worldY((e.y || 0) / UNIT), 0.12);
    switch (e.t) {
      case 'hit': {
        const heavy = e.kind === 'heavy' || e.kind === 'special';
        const power =
          e.kind === 'special'
            ? 1.7
            : heavy
              ? 1.5
              : e.kind === 'air'
                ? 1.15
                : e.move === 'light3'
                  ? 1.05
                  : 0.75;
        // Контакт ближе к телу жертвы, чем к середине между бойцами
        p.x += (f.x - p.x) * 0.45;
        // Прыгун выше жертвы, но удар приходится по ней, а не по его груди
        if (e.kind === 'air') p.y = Math.min(p.y, f.y + 1.6 * f.look.scale);
        fx.hit(p, dir, power, by.pal, f.pal);
        f.hurt(power, WHITE);
        rig.shake(0.16 + power * 0.22);
        if (heavy) {
          rig.pushIn(0.09, p.x, 0.14);
          rig.punch(0.7);
          this.post.kickAberration(0.35);
        }
        break;
      }
      case 'block':
        p.x += (f.x - p.x) * 0.3;
        fx.block(p, dir, f.pal);
        rig.shake(e.kind === 'heavy' || e.kind === 'special' ? 0.3 : 0.12);
        break;
      case 'parry':
        p.x += (f.x - p.x) * 0.2;
        fx.parry(p, f.facing, f.pal);
        by.hurt(0.4, WHITE);
        rig.shake(0.45);
        rig.pushIn(0.18, p.x, 0.26);
        rig.punch(1.2);
        break;
      case 'guardBreak':
        fx.guardBreak(p, dir, by.pal, f.pal);
        f.hurt(1.4, WHITE);
        rig.shake(0.6);
        rig.pushIn(0.13, p.x, 0.25);
        break;
      case 'special':
        f.weaponPoint(_h);
        fx.specialStart(_h, f.pal);
        rig.pushIn(0.12, f.x + f.facing * 0.6, 0.2);
        break;
      case 'projectileEnd':
        fx.projectileEnd(p.x, p.y, e.type, f.facing, f.pal);
        break;
      case 'jump':
        fx.puffs(p.x + f.shift, 0.03, 0.05, 5, 1.1, 0.13, 0.45, 0.09);
        break;
      case 'land':
        fx.land(p.x + f.shift, e.kind === 'fall', f.pal);
        if (e.kind === 'fall') rig.shake(0.34);
        break;
      case 'step':
        fx.step(p.x + f.shift);
        break;
      case 'ko':
        p.set(f.x, f.chest.y, 0.12);
        fx.ko(p, by.facing, by.pal, f.pal);
        f.hurt(2, WHITE);
        rig.shake(0.9);
        rig.pushIn(rig.portrait ? 0.13 : 0.24, (f.x + by.x) / 2, 0.75);
        rig.punch(1.6);
        break;
      case 'phase2':
        fx.phase2(_p.set(f.x, 1, 0), f.pal);
        rig.shake(0.8);
        rig.pushIn(0.24, f.x, 0.6);
        break;
      case 'roundStart':
        fx.clear();
        break;
      case 'fight':
        this.arena.flare(0.35);
        break;
      default:
    }
  }

  // ------------------------------------------------------------ вывод

  /** Затмение всегда над серединой кадра: небо поворачивается вместе с основным углом камеры. */
  compose() {
    const { rig } = this;
    // На крупном плане победителя затмение едет за камерой, иначе за спиной пустота
    // Витрину камера снимает прямо, а не под углом боя
    const base = this.preview ? 0 : rig.shot.azimuth;
    const az = -(base + (rig.az - base) * rig.close * 0.85);
    if (rig.portrait) this.arena.setComposition(az, lerp(0.085, 0.2, rig.close), 0.118, 9.6);
    else
      this.arena.setComposition(
        az - 0.02,
        lerp(0.128, 0.2, rig.close),
        lerp(0.142, 0.19, rig.close),
        13.5,
      );
  }

  draw(dt) {
    const { gl } = this;
    this.scene.updateMatrixWorld();
    gl.info.reset();
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = this.tier.shadow > 0;
    this.reflection.render(this.rig.camera);
    this.post.render(dt);
    this.counts.drawCalls = gl.info.render.calls;
    this.counts.triangles = gl.info.render.triangles;
  }

  resize(w, h, dpr = 1) {
    if (this.dead || w < 1 || h < 1) return;
    this.size = { w, h, dpr };
    this.applySize();
  }

  applySize() {
    const { w, h, dpr } = this.size;
    const full = Math.min(dpr, this.tier.dpr, Math.sqrt(this.tier.maxPixels / (w * h)));
    // На пробе и в ожидании ступени пикселей вчетверо меньше: шейдеры для этого не нужны
    const ratio = this.probing ? full / 2 : full;
    this.gl.setPixelRatio(ratio);
    this.gl.setSize(w, h, false);
    const pw = this.canvas.width;
    const ph = this.canvas.height;
    this.rig.setSize(w, h);
    this.arena.setSize(ph);
    this.post.setSize(pw, ph);
    this.reflection.setTier(this.tier, pw, ph);
  }

  applyTier() {
    const { tier, gl } = this;
    gl.toneMapping = tier.post ? THREE.NoToneMapping : THREE.CustomToneMapping;
    this.lighting.setTier(tier);
    this.arena.setTier(tier);
    this.fx.setTier(tier);
    this.fighters.forEach((f) => f.setTier(tier));
    this.preview?.setTier(tier);
    this.post.setTier(tier);
    if (this.size.w > 2) this.applySize();
  }

  setPaused(on) {
    this.paused = !!on;
    if (!on) this.governor.reset();
  }

  stats() {
    return {
      fps: Math.round(this.governor.fps),
      quality: this.tier.name,
      drawCalls: this.counts.drawCalls,
      triangles: this.counts.triangles,
      lost: this.lost,
    };
  }

  dispose() {
    if (this.dead) return;
    this.clearFighters();
    this.dead = true;
    this.token += 1;
    this.models.forEach((job) => job.then((gltf) => gltf && disposeTree(gltf.scene)));
    this.models.clear();
    this.fx.dispose();
    this.arena.dispose();
    this.lighting.dispose();
    this.reflection.dispose();
    this.post.dispose();
    this.depth.dispose();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.motion?.removeEventListener?.('change', this.onMotion);
    this.gl.setRenderTarget(null);
    this.gl.resetState();
    this.gl.dispose();
    // Холст убрали со страницы и никто его не занял — контекст отдаём сразу, не ждём сборщика
    setTimeout(() => {
      if (owners.get(this.canvas) === this && !this.canvas.isConnected) this.gl.forceContextLoss();
    }, 500);
  }
}

/** @returns рендер с методами из контракта */
export function createRenderer(options) {
  const r = new Renderer(options);
  return {
    loadFight: (o) => r.loadFight(o),
    loadPreview: (slug) => r.loadPreview(slug),
    frame: (state, alpha, dt) => r.frame(state, alpha, dt),
    handleEvents: (events) => r.handleEvents(events),
    resize: (w, h, dpr) => r.resize(w, h, dpr),
    setPaused: (on) => r.setPaused(on),
    stats: () => r.stats(),
    dispose: () => r.dispose(),
  };
}
