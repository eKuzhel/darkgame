import * as THREE from 'three';
import { rng } from './util.js';

/**
 * Один бесшовный шум на всю сцену: небо, дым, камень, рябь. Считается на процессоре,
 * поэтому после потери контекста загружается в видеокарту сам.
 * R — крупные облака, G — мелкие, B — трещины (гребни), A — белый шум.
 */
export function createNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const R = rng(20261);
  const lattice = new Float32Array(64 * 64);
  for (let i = 0; i < lattice.length; i++) lattice[i] = R();
  const sample = (x, y, freq, off) => {
    const fx = (x / size) * freq;
    const fy = (y / size) * freq;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    let u = fx - x0;
    let v = fy - y0;
    u = u * u * u * (u * (u * 6 - 15) + 10);
    v = v * v * v * (v * (v * 6 - 15) + 10);
    const at = (ix, iy) =>
      lattice[((((iy % freq) + off * 7) & 63) << 6) | (((ix % freq) + off * 13) & 63)];
    const a = at(x0, y0);
    const b = at(x0 + 1, y0);
    const c = at(x0, y0 + 1);
    const d = at(x0 + 1, y0 + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let amp = 0.5;
      let f = 4;
      for (let o = 0; o < 5; o++) {
        r += sample(x, y, f, o + 1) * amp;
        g += sample(x, y, Math.min(64, f * 2), o + 9) * amp;
        b += (1 - Math.abs(sample(x, y, f, o + 17) * 2 - 1)) * amp;
        amp *= 0.5;
        f = Math.min(64, f * 2);
      }
      const i = (y * size + x) * 4;
      data[i] = Math.min(255, (r / 0.97) * 255);
      data[i + 1] = Math.min(255, (g / 0.97) * 255);
      data[i + 2] = Math.min(255, (b / 0.97) * 255);
      data[i + 3] = R() * 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.userData.shared = true;
  t.needsUpdate = true;
  return t;
}
