import * as THREE from 'three';
import { REFLECT_LAYER } from './arena.js';

const _t = new THREE.Vector3();
const _d = new THREE.Vector3();

/**
 * Отражение бойцов и искр в мокром полу. Рисуется только слой REFLECT_LAYER
 * в уменьшенную текстуру камерой, отражённой относительно пола (приём Reflector из three.js).
 */
export class Reflection {
  constructor(renderer, scene, uniforms) {
    this.renderer = renderer;
    this.scene = scene;
    this.uniforms = uniforms;
    this.empty = uniforms.texture.value;
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(REFLECT_LAYER);
    this.target = null;
    this.scale = 0;
  }

  setTier(tier, w, h) {
    this.scale = tier.reflection;
    this.target?.dispose();
    this.target = null;
    this.uniforms.texture.value = this.empty;
    this.uniforms.strength.value = 0;
    if (!this.scale || !w) return;
    this.target = new THREE.WebGLRenderTarget(
      Math.max(2, Math.round(w * this.scale)),
      Math.max(2, Math.round(h * this.scale)),
      {
        type: THREE.HalfFloatType,
        samples: 0,
        // Уменьшенные копии — это и есть размытие в шершавом камне
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      },
    );
    this.uniforms.texture.value = this.target.texture;
    this.uniforms.strength.value = 1;
  }

  /** Контекст потерян, и мишень вместе с ним: освобождать нечего. */
  forget() {
    this.target = null;
  }

  render(main) {
    if (!this.target) return;
    const cam = this.camera;
    main.getWorldDirection(_d);
    cam.position.set(main.position.x, -main.position.y, main.position.z);
    cam.up.set(0, 1, 0).applyQuaternion(main.quaternion);
    cam.up.y *= -1;
    // Второе отражение, по вертикали экрана, возвращает обычный порядок обхода вершин
    cam.up.negate();
    _t.copy(cam.position).add(_d.set(_d.x, -_d.y, _d.z));
    cam.lookAt(_t);
    cam.projectionMatrix.copy(main.projectionMatrix);
    cam.projectionMatrixInverse.copy(main.projectionMatrixInverse);
    cam.updateMatrixWorld();
    this.uniforms.matrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);
    // Пол читает эту же текстуру, но его слоя отражённая камера не видит
    this.renderer.setRenderTarget(this.target);
    this.renderer.clear();
    this.renderer.render(this.scene, cam);
  }

  dispose() {
    this.target?.dispose();
    this.target = null;
  }
}
