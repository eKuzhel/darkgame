import * as THREE from 'three';

const STEPS = 14;
/** Выше этого самая низкая кость уже не стоит на полу, метры. */
const LIFT = 0.15;

/**
 * Какую долю клипа боец висит над полом. Наземный приём с прыжком внутри выглядит полётом:
 * по правилам боя боец всё это время стоит.
 */
export function airTime(scene, clip) {
  // Скелет без сетки загрузчик костями не помечает: берём тех, кого двигает сам клип
  const names = new Set(clip.tracks.map((t) => t.name.slice(0, t.name.lastIndexOf('.'))));
  const bones = [];
  scene.traverse((o) => {
    if (names.has(o.name)) bones.push(o);
  });
  const mixer = new THREE.AnimationMixer(scene);
  mixer.clipAction(clip).play();
  let air = 0;
  for (let i = 0; i < STEPS; i++) {
    mixer.setTime((clip.duration * (i + 0.5)) / STEPS);
    scene.updateMatrixWorld(true);
    const low = Math.min(...bones.map((o) => o.matrixWorld.elements[13]));
    if (low > LIFT) air += 1 / STEPS;
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  return air;
}
