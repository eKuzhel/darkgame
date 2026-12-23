import * as THREE from 'three';
import logoSvg from '@/assets/images/logo.svg?raw';

/** Логотип: крупное DARKGAME сверху и мелкое WORLD под ним, в точках его viewBox. */
const VIEW = { w: 363 };
/** Первые восемь контуров — DARKGAME, остальные — WORLD. */
const LETTERS = 8;
/** WORLD на камне увеличиваем: в родном размере с арены её не прочитать. */
const WORLD = { y: 60, zoom: 1.25, top: 62 };
/** Высота знака относительно ширины. */
export const WORDMARK_RATIO = 0.33;

/**
 * Текстура знака: R — чёткие буквы, G — близкое свечение, B — широкое.
 * Рисуется из логотипа сайта, поэтому не разойдётся с шапкой.
 */
export function createWordmarkTexture(width = 1024) {
  const pad = 0.11;
  const w = width;
  const h = Math.round(w * WORDMARK_RATIO);
  const paths = [...logoSvg.matchAll(/<path[^>]*?>/g)].map((m) => ({
    d: m[0].match(/\sd="([^"]+)"/)[1],
    rule: /evenodd/.test(m[0]) ? 'evenodd' : 'nonzero',
  }));
  const scale = (w * (1 - pad * 2)) / VIEW.w;
  const layer = (blur) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    const draw = (dx) => {
      const fill = (list) => list.forEach((p) => g.fill(new Path2D(p.d), p.rule));
      g.fillStyle = '#fff';
      g.save();
      g.translate(dx + w * pad, h * 0.22);
      g.scale(scale, scale);
      fill(paths.slice(0, LETTERS));
      g.translate((VIEW.w / 2) * (1 - WORLD.zoom), WORLD.top - WORLD.y * WORLD.zoom);
      g.scale(WORLD.zoom, WORLD.zoom);
      fill(paths.slice(LETTERS));
      g.restore();
    };
    if (!blur) draw(0);
    else {
      // Размытие тенью: ctx.filter не работает в Safari
      g.shadowColor = '#fff';
      g.shadowBlur = blur;
      g.shadowOffsetX = w * 2;
      draw(-w * 2);
    }
    return g.getImageData(0, 0, w, h).data;
  };
  const sharp = layer(0);
  const near = layer(w * 0.014);
  const wide = layer(w * 0.07);
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const t = ((h - 1 - y) * w + x) * 4;
      data[t] = sharp[s + 3];
      data[t + 1] = near[s + 3];
      data[t + 2] = wide[s + 3];
      data[t + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.userData.shared = true;
  tex.needsUpdate = true;
  return tex;
}
