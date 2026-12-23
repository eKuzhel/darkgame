import * as THREE from 'three';
import { clamp, damp, lerp, saturate, smooth } from './util.js';

const { degToRad } = THREE.MathUtils;

/** Настройки кадра. feet — на какой высоте экрана стоят ступни (−1 низ, 1 верх). */
const SHOT = {
  landscape: { fov: 31, azimuth: 0.13, height: 1.3, feet: -0.74, margin: 1.35, minView: 2.95 },
  portrait: { fov: 40, azimuth: 0.3, height: 1.75, feet: -0.5, margin: 0.66, minView: 3.4 },
};

/**
 * Верх кадра под интерфейсом. В альбоме полоски здоровья лежат поверх холста, в портрете
 * холст начинается под ними, но верхние 12% страница растворяет в чёрном.
 */
const safeTop = (w, h) => (w < h ? h * 0.12 : clamp(55 + h * 0.02, 62, 78));

/** С какой стороны камера снимает победителя, радианы. Боец в fighter.js доворачивается к ней. */
export const WIN_AZIMUTH = 0.5;

/** Макушка с гребнем или шипами у бойца обычного роста, метры. */
const CROWN = 2.12;

/**
 * Камера сбоку с небольшим углом: держит в кадре обоих, наезжает на больших моментах,
 * в конце показывает победителя крупно.
 */
export class CameraRig {
  constructor() {
    this.camera = new THREE.PerspectiveCamera(31, 1, 0.1, 160);
    this.camera.layers.enable(1);
    this.portrait = false;
    this.width = 1280;
    this.tall = 720;
    this.ceiling = 0.85;
    this.calm = false;
    this.t = 0;
    this.x = 0;
    this.dist = 8;
    this.az = 0.13;
    this.height = 1.3;
    this.trauma = 0;
    this.zoom = 0;
    this.zoomTo = 0;
    this.zoomHold = 0;
    this.focusX = 0;
    this.kick = 0;
    this.high = 0;
    this.close = 0;
    this.cut = true;
  }

  get shot() {
    return this.portrait ? SHOT.portrait : SHOT.landscape;
  }

  /** top — сколько точек экрана сверху занято полосками здоровья: головы туда не заходят. */
  setSize(w, h, top = safeTop(w, h)) {
    this.portrait = w < h;
    this.width = w;
    this.tall = h;
    this.ceiling = 1 - (2 * top) / h;
    // Сменилась только чёткость: кадр тот же, камере прыгать незачем
    if (Math.abs(this.camera.aspect - w / h) > 1e-3) this.cut = true;
    this.camera.aspect = w / h;
    this.camera.fov = this.shot.fov;
    this.camera.updateProjectionMatrix();
  }

  shake(k) {
    this.trauma = Math.min(1, this.trauma + k * (this.calm ? 0.12 : 1));
  }

  /** Короткий наезд: сила, точка по X, сколько держать. */
  pushIn(k, x, hold) {
    if (k * (this.calm ? 0.4 : 1) < this.zoomTo && this.zoomHold > 0) return;
    this.zoomTo = k * (this.calm ? 0.4 : 1);
    this.focusX = x;
    this.zoomHold = hold;
  }

  /** Рывок поля зрения на ударе. */
  punch(k) {
    if (!this.calm) this.kick = Math.max(this.kick, k);
  }

  /** Обычный бой. a и b — бойцы, intro 0..1 — сколько вступления уже прошло. */
  fight(dt, a, b, intro, winner) {
    const s = this.shot;
    this.t += dt;
    const tan = Math.tan(degToRad(s.fov / 2));
    const gap = Math.abs(a.x - b.x);
    // Чем дальше бойцы, тем шире запас: у копейщика нога отставлена почти на метр
    const wide = (gap / 2) * Math.cos(s.azimuth) + s.margin + gap * 0.055;
    // Босс выше остальных: без запаса его голова уходит под полоски здоровья
    const tall = Math.max(1, Math.max(a.look.scale, b.look.scale) / 1.08);
    let dist = Math.max(wide / (tan * this.camera.aspect), (s.minView * tall * tall) / 2 / tan);
    let x = (a.x + b.x) / 2;
    let az = s.azimuth + (this.calm ? 0 : Math.sin(this.t * 0.23) * 0.022);
    let { height, feet } = s;
    feet -= (tall - 1) * 0.6;
    // Прыжок: отъезжаем и опускаем пол к краю кадра, чтобы голова прыгуна осталась видна.
    // Целимся сразу в верхнюю точку прыжка, иначе камера опаздывает
    const peak = Math.max(a.apex, b.apex);
    this.high += (peak - this.high) * damp(peak > this.high ? 16 : 4, dt);
    const { high } = this;
    const lift = saturate(high / 1.6);
    feet = lerp(feet, this.portrait ? -0.6 : -0.88, lift);
    // Самая высокая макушка остаётся под полосками здоровья
    const crown = high + CROWN * Math.max(a.look.scale, b.look.scale);
    dist = Math.max(dist, crown / (this.ceiling - feet) / tan);
    let rate = peak > 0.3 ? 13 : 7;

    // Вступление: камера выезжает из-за плеча соперника и садится на место
    const u = 1 - smooth(saturate(intro));
    if (u > 0 && !this.calm) {
      az += u * 0.75;
      dist *= 1 - u * 0.3;
      height = lerp(height, 0.75, u);
      x += u * (this.portrait ? 0.4 : 0.9);
      rate = 16;
    }

    // Победитель крупно, снизу и в три четверти
    this.close += ((winner ? 1 : 0) - this.close) * damp(winner ? 2.6 : 9, dt);
    if (this.close > 0.002 && (winner || this.last)) {
      const w = winner || this.last;
      this.last = w;
      const k = smooth(saturate(this.close));
      const box = w.winBox();
      const ground = this.portrait ? -0.42 : -0.86;
      const across = tan * this.camera.aspect * 0.94;
      // Поднятые руки и оружие остаются под полосками здоровья, а в узком кадре и между краями
      const fit = Math.max(
        this.portrait ? 1.6 : 1.25,
        (box.top * 0.98) / (this.ceiling - ground),
        ((box.right - box.left) / 2 / across) * tan,
      );
      const side = this.portrait ? (box.left + box.right) / 2 / Math.cos(WIN_AZIMUTH) : 0.35;
      x = lerp(x, w.x + w.facing * side, k);
      dist = lerp(dist, fit / tan, k);
      az = lerp(az, w.facing * WIN_AZIMUTH, k);
      height = lerp(height, 0.95, k);
      feet = lerp(feet, ground, k);
    }

    this.zoomHold -= dt;
    if (this.zoomHold <= 0) this.zoomTo = 0;
    this.zoom += (this.zoomTo - this.zoom) * damp(this.zoomTo > this.zoom ? 17 : 4.5, dt);
    // Кадр теснее — пол уходит ниже, чтобы голова не срезалась
    feet -= Math.max(0.95, crown / (dist * tan) / (1 - this.zoom)) * this.zoom;
    dist *= 1 - this.zoom;
    x = lerp(x, this.focusX, Math.min(0.75, this.zoom * 2.4));
    this.apply(dt, x, dist, az, height, feet, rate, tan);
  }

  /** Витрина на экране выбора. box — сколько места занимает боец с оружием, метры. */
  preview(dt, box) {
    const s = this.shot;
    this.t += dt;
    const tan = Math.tan(degToRad(s.fov / 2));
    // Внизу витрины имя бойца, в узком холсте оно в две строки: ступни стоят над ним
    const sign = this.width < 340 ? 108 : 72 + (this.tall < 500 ? 0 : 34);
    const feet = Math.min(-0.3, (sign / this.tall) * 2 - 0.94);
    // Оружие ближе к камере самого бойца и на экране крупнее: берём с запасом
    // Бока холста страница в альбоме растворяет в чёрном (маска в GPreview.vue)
    const half = ((box.right - box.left) * 0.56 + 0.06) / 0.85;
    const high = (Math.max(2, box.top) * 1.04) / ((this.tall < 500 ? 0.88 : 0.76) - feet);
    const dist = Math.max(high / tan, half / (tan * this.camera.aspect));
    const az = this.calm ? 0 : Math.sin(this.t * 0.3) * 0.05;
    this.close = 0;
    this.zoom = 0;
    this.apply(dt, (box.left + box.right) / 2, dist, az, 1.15, feet, 4, tan);
  }

  apply(dt, x, dist, az, height, feet, rate, tan) {
    const k = this.cut ? 1 : damp(rate, dt);
    this.cut = false;
    this.x += (x - this.x) * k;
    this.dist += (dist - this.dist) * (this.zoomTo > 0 ? Math.max(k, damp(18, dt)) : k * 0.85);
    this.az += (az - this.az) * k;
    this.height += (height - this.height) * k;
    this.feet = this.feet === undefined ? feet : this.feet + (feet - this.feet) * k;

    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    this.kick *= Math.exp(-dt / 0.1);
    const q = this.trauma * this.trauma;
    const n1 = Math.sin(this.t * 47 + 1) * 0.6 + Math.sin(this.t * 108 + 3) * 0.4;
    const n2 = Math.sin(this.t * 53 + 2) * 0.6 + Math.sin(this.t * 122 + 6) * 0.4;
    const n3 = Math.sin(this.t * 37 + 4) * 0.6 + Math.sin(this.t * 85 + 12) * 0.4;

    const cam = this.camera;
    const d = clamp(this.dist, 2.2, 34);
    const sway = this.calm ? 0 : Math.sin(this.t * 0.6) * 0.012;
    cam.position.set(
      this.x + Math.sin(this.az) * d + n1 * q * 0.02 * d,
      Math.max(0.35, this.height + sway + n2 * q * 0.016 * d),
      Math.cos(this.az) * d,
    );
    // Наклон такой, чтобы ступни оказались ровно на заданной высоте экрана
    const pitch = -Math.atan2(this.height, d) + Math.atan(-this.feet * tan);
    cam.rotation.set(pitch + n2 * q * 0.012, this.az + n1 * q * 0.01, n3 * q * 0.035, 'YXZ');
    const fov = this.shot.fov - this.kick * 2.6;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }
}
