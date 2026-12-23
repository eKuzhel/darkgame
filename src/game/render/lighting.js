import * as THREE from 'three';
import { REFLECT_LAYER } from './arena.js';
import { breath } from './util.js';

/** Откуда светит затмение: сзади, слева, высоко. */
export const KEY_DIR = new THREE.Vector3(-0.5, 0.74, -0.9).normalize();

/** Программы материалов собираются в фоне, страница не ждёт. */
async function prebuild(renderer, scene) {
  const probe = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  renderer.setRenderTarget(probe);
  const ready = renderer.compileAsync(scene, new THREE.PerspectiveCamera());
  renderer.setRenderTarget(null);
  await ready.catch(() => {});
  probe.dispose();
}

/**
 * Снимок комнаты для отражений. То же, что PMREMGenerator.fromScene, но по частям с паузами: у нового
 * игрока программы генератора ещё не собраны, и одним куском он замораживал страницу на треть секунды.
 */
async function capture(renderer, room, sigma, alive) {
  await prebuild(renderer, room);
  if (!alive()) return null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  // Внутренний рисовальщик генератора. В другой версии three.js его может не быть, тогда всё одним куском
  const painter = pmrem._cubeMapGenerator;
  const later = [];
  if (painter?.render)
    painter.render = (target, lod, material) => {
      const values = Object.entries(material.uniforms).map(([key, u]) => [key, u.value]);
      later.push({ target, lod, material, values });
    };
  const target = pmrem.fromScene(room, sigma);
  if (later.length) {
    delete painter.render;
    const box = new THREE.BoxGeometry();
    const stage = new THREE.Scene();
    new Set(later.map((step) => step.material)).forEach((m) => stage.add(new THREE.Mesh(box, m)));
    await prebuild(renderer, stage);
    box.dispose();
  }
  for (const step of later) {
    // eslint-disable-next-line no-await-in-loop
    await breath();
    if (!alive()) break;
    step.values.forEach(([key, value]) => {
      step.material.uniforms[key].value = value;
    });
    painter.render(step.target, step.lod, step.material);
  }
  renderer.setRenderTarget(null);
  pmrem.dispose();
  return target;
}

/** Серая «студия» для отражений в металле и стекле: чёрная комната с полосами света. */
async function createEnvironment(renderer, alive) {
  const room = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const wall = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({ color: 0x15171b, side: THREE.BackSide }),
  );
  wall.scale.set(20, 12, 20);
  room.add(wall);
  const mats = [];
  const strip = (x, y, z, sx, sy, sz, k) => {
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.93, 0.965, 1).multiplyScalar(k),
    });
    const s = new THREE.Mesh(box, m);
    s.position.set(x, y, z);
    s.scale.set(sx, sy, sz);
    mats.push(m);
    room.add(s);
  };
  strip(-6, 4, -8, 7, 3, 0.2, 9);
  strip(7, 3, -8, 2, 6, 0.2, 5);
  strip(0, 5.8, 0, 10, 0.2, 4, 2.2);
  strip(-3, 2.5, 9, 5, 4, 0.2, 1.1);
  strip(6, 1.5, 8, 1, 5, 0.2, 1.6);
  strip(-9.5, 1, 2, 0.2, 4, 3, 1.4);
  const target = await capture(renderer, room, 0.03, alive);
  box.dispose();
  wall.material.dispose();
  mats.forEach((m) => m.dispose());
  return target;
}

export class Lighting {
  constructor(renderer, scene, tier) {
    this.renderer = renderer;
    this.scene = scene;
    this.key = new THREE.DirectionalLight(0xe6eeff, 2.5);
    const cam = this.key.shadow.camera;
    cam.left = -4.2;
    cam.right = 4.2;
    cam.top = 4.4;
    cam.bottom = -3;
    cam.near = 1;
    cam.far = 26;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.025;
    this.key.shadow.radius = 3.5;
    this.front = new THREE.DirectionalLight(0xdfe5f2, 0.75);
    this.front.position.set(2.5, 3.2, 6);
    this.hemi = new THREE.HemisphereLight(0xb9c2d4, 0x26282e, 0.5);
    // Искры и спецприёмы. Всегда в сцене с нулевой силой: иначе шейдеры пересобираются
    this.spark = new THREE.PointLight(0xffffff, 0, 11, 1.7);
    this.spark.position.set(0, 1.2, 1);
    this.glow = new THREE.PointLight(0xffffff, 0, 7, 1.8);
    this.glow.position.set(0, 1.2, 1);
    this.all = [this.key, this.front, this.hemi, this.spark, this.glow];
    this.all.forEach((l) => {
      l.layers.enable(REFLECT_LAYER);
      scene.add(l);
    });
    scene.add(this.key.target);
    this.setTier(tier);
    /** Снимок окружения готов. До этого материалы собирать рано: программы вышли бы другими. */
    this.ready = this.rebuildEnvironment();
  }

  /**
   * После потери контекста снимок рисуем заново: содержимое текстур-мишеней не восстанавливается.
   * Старый при этом не освобождаем — он пропал вместе с прежним контекстом.
   */
  async rebuildEnvironment() {
    const env = await createEnvironment(this.renderer, () => !this.dead);
    if (this.dead) {
      env?.dispose();
      return;
    }
    this.env = env;
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.5;
  }

  setTier(tier) {
    const on = tier.shadow > 0;
    this.key.castShadow = on;
    this.renderer.shadowMap.enabled = on;
    if (on && this.key.shadow.mapSize.x !== tier.shadow) {
      this.key.shadow.mapSize.set(tier.shadow, tier.shadow);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
  }

  /** Тень едет за серединой боя шагами в пиксель карты, поэтому не дрожит. */
  follow(x) {
    const step = 8.4 / (this.key.shadow.mapSize.x || 1024);
    const sx = Math.round(x / step) * step;
    this.key.target.position.set(sx, 0.9, 0);
    this.key.position.copy(this.key.target.position).addScaledVector(KEY_DIR, 13);
    this.key.target.updateMatrixWorld();
  }

  dispose() {
    this.all.forEach((l) => {
      l.removeFromParent();
      l.dispose?.();
    });
    this.key.target.removeFromParent();
    this.dead = true;
    this.env?.dispose();
    this.scene.environment = null;
  }
}
