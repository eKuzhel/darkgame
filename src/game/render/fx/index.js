/**
 * Все эффекты боя в одном месте. Наружу — удар, блок, отбив, приземление, спецприёмы;
 * внутри — общие пачки частиц, вспышек и осколков, поэтому число вызовов отрисовки
 * не растёт с числом искр.
 */
import * as THREE from 'three';
import { Particles } from './particles.js';
import { Flashes } from './flashes.js';
import { Blobs, Cracks, Debris } from './ground.js';
import { Crystals, Shell, Vines, Vortex } from './shapes.js';
import { ProjectileViews } from './projectiles.js';
import { REFLECT_LAYER } from '../arena.js';
import { disposeTree } from '../util.js';

const _p = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const STEEL = new THREE.Color(0.86, 0.92, 1);
const STONE = new THREE.Color(0.6, 0.63, 0.7);
/** Сколько секунд полёта у новых искр уже позади. */
const SPREAD = 0.016;

const linear = (hex) => new THREE.Color(hex);

/** Палитра эффектов бойца, уже в линейном цвете. */
export function paletteOf(look) {
  return {
    accent: linear(look.accent),
    trim: linear(look.trim),
    body: linear(look.glow).lerp(linear(look.accent), 0.45),
    core: linear(look.core),
    juice: linear(look.juice),
    second: linear(look.accent2 || look.trim),
  };
}

export class Fx {
  /** hooks: { shock, flash, aberration, trauma, punch, pulse } — экран и камера */
  constructor(scene, lighting, noise, tier, hooks) {
    this.scene = scene;
    this.lighting = lighting;
    this.hooks = hooks;
    /** Общая яркость всего, что складывается со сценой. */
    this.gain = { value: 1 };
    this.sparks = new Particles(900, 'add', noise, this.gain);
    this.embers = new Particles(420, 'add', noise, this.gain);
    this.wisps = new Particles(700, 'add', noise, this.gain);
    this.drops = new Particles(420, 'drop', noise, this.gain);
    this.dust = new Particles(170, 'puff', noise, this.gain);
    this.flashes = new Flashes(this.gain);
    this.cracks = new Cracks();
    this.debris = new Debris();
    this.blobs = new Blobs();
    this.shells = [new Shell(noise, this.gain), new Shell(noise, this.gain)];
    this.shellNext = 0;
    this.vortex = new Vortex(noise);
    this.vines = new Vines(noise);
    this.crystals = new Crystals();
    this.views = new ProjectileViews(scene, noise, REFLECT_LAYER, this.gain);

    this.sparks.drag = 1.8;
    this.sparks.bounce = 0.42;
    this.embers.gravity = -2.6;
    this.embers.drag = 1.3;
    this.embers.sway = 2;
    this.wisps.cooling = false;
    this.wisps.gravity = 1.3;
    this.wisps.drag = 2.2;
    this.wisps.floor = -9;
    this.drops.drag = 0.7;
    this.drops.gravity = -10.5;
    this.drops.bounce = 0;
    this.dust.gravity = 0.25;
    this.dust.drag = 3.4;
    this.dust.floor = -9;
    this.dust.grow = 1.9;
    this.dust.alpha = 0.34;

    const glowing = [
      this.sparks,
      this.embers,
      this.wisps,
      this.drops,
      this.vortex,
      this.vines,
      this.crystals,
      ...this.shells,
    ];
    glowing.forEach((x) => x.mesh.layers.enable(REFLECT_LAYER));
    this.debris.mesh.layers.enable(REFLECT_LAYER);
    this.group = new THREE.Group();
    this.group.add(
      this.blobs.mesh,
      this.cracks.mesh,
      this.debris.mesh,
      this.dust.mesh,
      this.flashes.mesh,
      ...glowing.map((x) => x.mesh),
    );
    scene.add(this.group);

    this.R = this.sparks.rand;
    this.light = { peak: 0, tau: 0.12 };
    this.glowLevel = 0;
    this.setTier(tier);
  }

  setTier(tier) {
    this.k = tier.particles;
    // Без HDR слои света складываются уже после цветокоррекции и упираются в белый
    this.gain.value = tier.post ? 1 : 0.36;
    this.blobs.uniforms.uK.value = tier.shadow ? 0.5 : 0.85;
  }

  /** Число частиц с поправкой на качество. */
  n(count) {
    return Math.max(1, Math.round(count * this.k));
  }

  pulse(p, color, power, tau = 0.12) {
    const l = this.lighting.spark;
    if (l.intensity > power) return;
    l.position.set(p.x, p.y, 0.75);
    l.color.copy(color);
    l.intensity = power;
    this.light.tau = tau;
  }

  /** Конус искр: dir по X, spread в радианах. */
  spray(set, p, dir, count, spread, speed, life, width, stretch, color, gain, lift = 0.2) {
    const { R } = this;
    for (let i = this.n(count); i > 0; i--) {
      const a = (R() - 0.5) * 2 * spread;
      const b = (R() - 0.5) * 2 * spread * 0.8;
      const s = speed * (0.25 + 0.75 * R() ** 0.8);
      const c = Math.cos(b);
      const vx = dir * Math.cos(a) * c * s;
      const vy = (Math.sin(a) * c + lift) * s;
      const vz = Math.sin(b) * s;
      set.spawn(
        // Искры рождаются уже разлетевшимися: десятки в одной точке слились бы в белый шар
        p.x + vx * SPREAD + (R() - 0.5) * 0.05,
        p.y + vy * SPREAD + (R() - 0.5) * 0.05,
        p.z + vz * SPREAD + (R() - 0.5) * 0.05,
        vx,
        vy,
        vz,
        life * (0.35 + 0.65 * R()),
        width * (0.6 + 0.8 * R()),
        stretch,
        color.r * gain,
        color.g * gain,
        color.b * gain,
      );
    }
  }

  puffs(x, y, z, count, speed, size, life, tone = 0.09, color = STONE, spreadY = 0.35) {
    const { R } = this;
    for (let i = this.n(count); i > 0; i--) {
      const a = R() * 6.283;
      const s = speed * (0.3 + 0.7 * R());
      const g = tone * (0.7 + 0.6 * R());
      this.dust.spawn(
        x + Math.cos(a) * 0.12,
        y + R() * 0.08,
        z + Math.sin(a) * 0.12,
        Math.cos(a) * s,
        R() * s * spreadY,
        Math.sin(a) * s * 0.6,
        life * (0.6 + 0.6 * R()),
        size * (0.6 + 0.7 * R()),
        0.02,
        color.r * g,
        color.g * g,
        color.b * g,
      );
    }
  }

  // ------------------------------------------------------------ удары

  /**
   * Попадание: искры цвета нападающего и капли цвета того, кого ударили. Вспышка маленькая
   * и короткая: в момент удара игрок обязан видеть обоих бойцов.
   */
  hit(p, dir, power, pal, victim) {
    this.spray(this.sparks, p, dir, 30 * power, 0.85, 8.5, 0.32, 0.0085, 0.026, pal.body, 3);
    this.spray(this.sparks, p, dir, 7 * power, 0.55, 7, 0.42, 0.013, 0.04, pal.core, 2.4);
    this.spray(
      this.drops,
      p,
      dir,
      13 * power,
      0.95,
      4.6,
      0.7,
      0.019,
      0.012,
      victim.juice,
      0.85,
      0.35,
    );
    if (power > 1.2) {
      this.spray(this.embers, p, dir, 16 * power, 1.4, 3.2, 1.3, 0.008, 0.016, pal.body, 3);
      this.flashes.fire(p, 5 * power, pal.body, 0.6, 0.16, { streak: true });
      this.hooks.shock(p, 0.13 * power, 0.012 * power, 0.26);
    }
    this.flashes.fire(p, 0.55 + 0.32 * power, pal.body, 2, 0.1 + 0.02 * power, {
      rays: 0.5 + power * 0.3,
      spin: this.R() * 1.5,
    });
    this.pulse(p, pal.body, 2 + 2 * power, 0.08);
  }

  block(p, dir, pal) {
    this.spray(this.sparks, p, dir, 20, 1.0, 6, 0.24, 0.006, 0.022, STEEL, 2.4);
    this.flashes.fire(p, 0.6, STEEL, 1.5, 0.1, { rays: 0.35, spin: 0.785 });
    this.puffs(p.x, p.y - 0.1, 0, 3, 0.8, 0.13, 0.4, 0.12);
    this.pulse(p, pal.core, 3.5, 0.07);
  }

  /**
   * Отбив — главный эффект боя: звон стали, веер игл и волна по воздуху. Экран не белеет:
   * сразу после отбива игрок бьёт в ответ и обязан видеть раскрытие.
   */
  parry(p, dir, pal) {
    this.spray(this.sparks, p, 1, 45, 0.7, 11, 0.34, 0.0065, 0.022, STEEL, 3.2, 0.3);
    this.spray(this.sparks, p, -1, 45, 0.7, 11, 0.34, 0.0065, 0.022, STEEL, 3.2, 0.3);
    this.spray(this.sparks, p, dir, 18, 1.2, 8.5, 0.5, 0.014, 0.05, pal.body, 3, 0.4);
    this.spray(this.embers, p, dir, 46, 2.4, 3.6, 1.8, 0.0085, 0.018, pal.body, 3, 0.7);
    this.flashes.fire(p, 1.15, STEEL, 2.4, 0.13, { rays: 0.9, spin: 0.4 });
    this.flashes.fire(p, 9, STEEL, 0.5, 0.24, { streak: true });
    this.puffs(p.x, p.y, 0, 5, 1, 0.18, 0.5, 0.1);
    this.pulse(p, STEEL, 5, 0.1);
    this.hooks.shock(p, 0.3, 0.03, 0.34);
    this.hooks.aberration(1);
    this.hooks.pulse(0.45);
  }

  guardBreak(p, dir, pal, victim) {
    this.hit(p, dir, 1.7, pal, victim);
    this.spray(this.sparks, p, dir, 45, 1.5, 9, 0.5, 0.01, 0.03, STEEL, 2.8);
    this.debris.burst(p.x, 0.1, this.n(12), 0.9);
    this.hooks.shock(p, 0.24, 0.026, 0.32);
    this.hooks.aberration(0.7);
  }

  land(x, heavy, pal) {
    if (!heavy) {
      this.puffs(x, 0.04, 0.05, 7, 1.5, 0.15, 0.5, 0.1);
      return;
    }
    this.puffs(x, 0.05, 0.05, 20, 2.6, 0.24, 0.85, 0.12);
    this.cracks.add(x, 0.05, 2.1, pal.body, 0.35);
    this.debris.burst(x, 0.05, this.n(12), 0.75);
    this.spray(
      this.drops,
      _p.set(x, 0.12, 0),
      0.2,
      12,
      1.5,
      2.6,
      0.5,
      0.016,
      0.01,
      pal.juice,
      0.8,
      0.7,
    );
  }

  step(x) {
    this.puffs(x, 0.02, 0.05, 2, 0.6, 0.09, 0.4, 0.07);
  }

  ko(p, dir, pal, victim) {
    this.hit(p, dir, 1.7, pal, victim);
    this.spray(this.drops, p, dir, 60, 1.3, 6.5, 1, 0.024, 0.014, victim.juice, 0.9, 0.5);
    this.flashes.fire(p, 14, pal.body, 0.7, 0.4, { streak: true });
    this.flashes.fire(p, 1.5, pal.body, 0.9, 0.22, { rays: 1.6, spin: 0.2 });
    this.hooks.shock(p, 0.5, 0.04, 0.5);
    this.hooks.flash(0.06, pal.core);
    this.hooks.aberration(1.4);
    this.hooks.pulse(1);
  }

  // ------------------------------------------------------------ спецприёмы

  /** Заряд на замахе: частицы стягиваются к оружию. */
  charge(from, pal, dt, k) {
    const { R } = this;
    for (let i = Math.floor(dt * 170 * this.k * k + R()); i > 0; i--) {
      const a = R() * 6.283;
      const r = 0.45 + R() * 0.55;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const s = 5.4;
      this.wisps.spawn(
        from.x + x,
        from.y + y,
        from.z + (R() - 0.5) * 0.5,
        -x * s,
        -y * s,
        0,
        0.17,
        0.011 + R() * 0.01,
        0.04,
        pal.body.r * 2.6,
        pal.body.g * 2.6,
        pal.body.b * 2.6,
      );
    }
  }

  specialStart(p, pal) {
    this.flashes.fire(p, 1.3, pal.body, 2.2, 0.24, { rays: 0.9, spin: 0.785 });
    this.flashes.fire(p, 9, pal.body, 0.7, 0.36, { streak: true });
    this.hooks.pulse(0.3);
  }

  /** Момент, когда приём срабатывает. */
  release(kind, type, x, y, dir, radius, pal, hand) {
    const { R } = this;
    _p.set(x, y + 1, 0);
    if (kind === 'burst') this.burst(type, x, y, radius, pal);
    else if (kind === 'dash') {
      this.puffs(
        x,
        0.05,
        0.05,
        14,
        2.4,
        0.22,
        0.7,
        type === 'foam' ? 0.22 : 0.12,
        type === 'foam' ? pal.core : STONE,
      );
      if (type === 'rock') {
        this.cracks.add(x, 0.05, 1.6, pal.body, 0.7);
        this.debris.burst(x, 0.05, this.n(10), 0.8);
      }
    } else if (kind === 'pull') this.vines.fire(pal.accent, pal.core);
    else if (kind === 'trap') {
      this.cracks.add(x + dir * 0.45, 0.05, 1.5, pal.body, 0.8);
      this.puffs(x + dir * 0.45, 0.05, 0.1, 10, 2, 0.2, 0.7);
      this.hooks.trauma(0.25);
    } else if (kind === 'wave') {
      this.puffs(x + dir * 0.5, 0.08, 0.05, 12, 2, 0.2, 0.7, 0.25, pal.second);
      // Дорожка льда начинается прямо у ног
      for (let i = 0; i < 9; i++)
        this.crystals.add(
          x + dir * (0.3 + i * 0.07),
          (R() - 0.5) * 0.5,
          0.25 + i * 0.07 + R() * 0.2,
          0.1 + R() * 0.07,
          (R() - 0.5) * 0.6,
          -dir * R() * 0.6,
          i * 0.008,
        );
      this.spray(
        this.sparks,
        _a.set(x + dir * 0.4, 0.15, 0.05),
        dir,
        30,
        0.9,
        7,
        0.4,
        0.008,
        0.025,
        pal.second,
        2.4,
        0.5,
      );
    } else {
      this.flashes.fire(hand, 0.95, pal.body, 2.2, 0.15, { rays: 0.8, spin: 0.3 });
      this.spray(this.sparks, hand, dir, 26, 0.6, 7, 0.3, 0.008, 0.025, pal.body, 3.6);
    }
    this.pulse(_p, pal.body, kind === 'burst' ? 7 : 5, 0.16);
  }

  /** flash — засветка всего экрана: одна на приём и едва заметная. */
  burst(type, x, y, radius, pal, flash = 0.05) {
    const { R } = this;
    _p.set(x, y + 0.95, 0);
    const shell = this.shells[this.shellNext++ % this.shells.length];
    if (type === 'whirl') {
      this.vortex.fire(_p, radius * 0.88, pal.accent, pal.second, 0.85);
      for (let i = this.n(70); i > 0; i--) {
        const a = R() * 6.283;
        const r = 0.5 + R() * radius * 0.6;
        const s = 5 + R() * 4;
        const c = R() < 0.6 ? pal.second : pal.accent;
        this.drops.spawn(
          x + Math.cos(a) * r,
          0.1 + R() * 0.8,
          Math.sin(a) * r,
          -Math.sin(a) * s,
          3.5 + R() * 4.5,
          Math.cos(a) * s,
          0.8 + R() * 0.4,
          0.018 + R() * 0.022,
          0.01,
          c.r,
          c.g,
          c.b,
        );
      }
      this.puffs(x, 0.1, 0, 12, 3, 0.24, 0.8, 0.2, pal.second);
      this.hooks.shock(_p, 0.3, 0.02, 0.45);
      this.hooks.trauma(0.4);
      return;
    }
    const jag = type === 'shock' ? 0.55 : 0.28;
    shell.fire(_p, radius * 1.02, pal.body, pal.core, type === 'galaxy' ? 0.7 : 0.5, jag);
    // В середине стоит сам боец: ярче — и его лицо с грудью пропадают в белом
    this.flashes.fire(_p, Math.min(1.5, radius * 0.8), pal.body, 0.6, 0.16, {
      rays: 1.2,
      spin: 0.6,
    });
    this.flashes.fire(_p, 14, pal.body, 0.35, 0.4, { streak: true });
    for (let i = this.n(type === 'galaxy' ? 150 : 110); i > 0; i--) {
      const a = R() * 6.283;
      const b = Math.asin(R() * 1.6 - 0.6);
      const s = (5 + R() * 9) * (radius / 1.7);
      const c = R() < 0.3 ? pal.core : R() < 0.5 ? pal.second : pal.body;
      const dx = Math.cos(a) * Math.cos(b);
      const dy = Math.sin(b);
      const dz = Math.sin(a) * Math.cos(b) * 0.7;
      // Летят от оболочки, а не из середины: в середине стоят бойцы
      const r = radius * (0.35 + 0.25 * R());
      this.sparks.spawn(
        x + dx * r,
        _p.y + dy * r,
        dz * r,
        dx * s,
        dy * s,
        dz * s,
        0.25 + R() * 0.35,
        0.008 + R() * 0.012,
        0.035,
        c.r * 3,
        c.g * 3,
        c.b * 3,
      );
    }
    this.spray(this.embers, _p, 0.2, 50, 3.1, 3.4, 1.9, 0.01, 0.018, pal.body, 2.6, 0.8);
    if (type === 'shock')
      this.spray(this.drops, _p, 0.3, 46, 3, 7, 0.9, 0.022, 0.014, pal.juice, 0.95, 0.4);
    if (type === 'galaxy') this.swirl(_p, radius, pal);
    this.cracks.add(x, 0.05, radius * 2, pal.body, 1);
    this.debris.burst(x, 0.05, this.n(22), 1.25, 1.2);
    this.puffs(x, 0.08, 0.05, 20, 4, 0.3, 0.9, 0.14);
    this.hooks.shock(_p, 0.46, 0.036, 0.5);
    this.hooks.flash(flash, pal.core);
    this.hooks.aberration(1);
    this.hooks.trauma(0.65);
    this.hooks.pulse(0.9);
  }

  /** Рукава галактики: звёзды расходятся по спирали. */
  swirl(p, radius, pal) {
    const { R } = this;
    for (let i = this.n(170); i > 0; i--) {
      const arm = i % 3;
      const t = R();
      const a = arm * 2.094 + t * 4.2 + R() * 0.35;
      const r = 0.2 + t * radius * 1.1;
      const c = R() < 0.35 ? pal.core : pal.second;
      const s = 3.2 * (1.1 - t);
      this.wisps.spawn(
        p.x + Math.cos(a) * r,
        p.y + (R() - 0.5) * 0.25 + Math.sin(a) * r * 0.35,
        Math.sin(a) * r * 0.7,
        -Math.sin(a) * s + Math.cos(a) * 1.6,
        (R() - 0.3) * 0.5 + Math.cos(a) * s * 0.35,
        Math.cos(a) * s,
        0.7 + R() * 0.8,
        0.008 + R() * 0.014,
        0.03,
        c.r * 3.4,
        c.g * 3.4,
        c.b * 3.4,
      );
    }
  }

  /** Шлейф рывка, каждый кадр, пока боец летит. */
  dashTrail(x, y, type, dir, pal, dt) {
    const { R } = this;
    const foam = type === 'foam';
    for (let i = Math.floor(dt * 260 * this.k + R()); i > 0; i--) {
      const h = y + 0.15 + R() * 1.5;
      const c = foam && R() < 0.7 ? pal.core : pal.accent;
      if (foam)
        this.drops.spawn(
          x - dir * R() * 0.4,
          h,
          (R() - 0.5) * 0.5,
          -dir * (0.5 + R() * 2),
          0.6 + R() * 1.6,
          (R() - 0.5) * 1.4,
          0.35 + R() * 0.4,
          0.014 + R() * 0.03,
          0.004,
          c.r * 0.9,
          c.g * 0.9,
          c.b * 0.9,
        );
      this.wisps.spawn(
        x - dir * R() * 0.3,
        h,
        (R() - 0.5) * 0.4,
        -dir * (2 + R() * 4),
        0,
        0,
        0.18 + R() * 0.16,
        0.012,
        0.11,
        pal.body.r * 1.7,
        pal.body.g * 1.7,
        pal.body.b * 1.7,
      );
    }
    if (R() < dt * 34)
      this.puffs(
        x - dir * 0.2,
        0.05,
        0.05,
        2,
        1,
        0.2,
        0.55,
        foam ? 0.2 : 0.12,
        foam ? pal.core : STONE,
      );
    if (!foam && R() < dt * 26) {
      this.spray(
        this.sparks,
        _a.set(x, 0.05, 0.1),
        -dir,
        8,
        0.7,
        5,
        0.35,
        0.008,
        0.026,
        pal.body,
        3,
        0.5,
      );
      this.debris.burst(x, 0.1, 1, 0.6);
    }
  }

  /** Шлейфы снарядов, раз в тик. */
  projectileTrail(p, x, y, pal) {
    const { R } = this;
    const dir = p.vx < 0 ? -1 : 1;
    if (p.type === 'ice') {
      if (p.age % 2 === 0) {
        const h = 0.75 + R() * 0.7;
        this.crystals.add(
          x + (R() - 0.5) * 0.1,
          (R() - 0.5) * 0.4,
          h,
          0.17 + R() * 0.1,
          (R() - 0.5) * 0.4,
          -dir * (0.2 + R() * 0.4),
        );
        for (let i = 0; i < 3; i++)
          this.crystals.add(
            x + (R() - 0.5) * 0.3,
            (R() - 0.5) * 0.8,
            h * (0.3 + R() * 0.35),
            0.1 + R() * 0.06,
            (R() - 0.5) * 0.9,
            (R() - 0.5) * 1.1,
            R() * 0.05,
          );
        this.puffs(x, 0.1, 0.05, 2, 0.9, 0.2, 0.7, 0.22, pal.second);
        this.spray(
          this.sparks,
          _a.set(x, 0.3, 0.05),
          dir,
          4,
          1.4,
          3,
          0.4,
          0.006,
          0.016,
          pal.second,
          2.2,
          0.7,
        );
      }
    } else if (p.type === 'meteor' || p.type === 'comet') {
      this.spray(
        this.embers,
        _a.set(x, y + 0.1, 0),
        0.1,
        5,
        1.4,
        2.2,
        0.8,
        0.013,
        0.02,
        pal.body,
        3.6,
        0.4,
      );
      this.spray(this.wisps, _a, -dir * 0.3, 3, 0.8, 1.6, 0.4, 0.05, 0.01, pal.body, 0.7, 0.9);
    } else if (p.type === 'slice') {
      this.spray(
        this.drops,
        _a.set(x, y, 0),
        -dir,
        3,
        0.9,
        3,
        0.5,
        0.013,
        0.012,
        pal.juice,
        0.9,
        0.2,
      );
      this.spray(this.sparks, _a, -dir, 2, 0.6, 4, 0.25, 0.008, 0.03, pal.body, 3);
    } else {
      this.spray(
        this.wisps,
        _a.set(x - dir * 0.1, y, 0),
        -dir,
        2,
        0.5,
        1.6,
        0.3,
        0.014,
        0.02,
        pal.body,
        2.2,
        0,
      );
    }
    if (this.glowLevel <= 10) {
      const l = this.lighting.glow;
      l.position.set(x, Math.max(0.3, y), 0.5);
      l.color.copy(p.type === 'ice' ? pal.second : pal.body);
      this.glowLevel = p.type === 'meteor' || p.type === 'comet' ? 13 : 6;
    }
  }

  projectileEnd(x, y, type, dir, pal) {
    _b.set(x, y, 0);
    if (type === 'meteor' || type === 'comet') {
      _b.y = 0.25;
      this.shells[this.shellNext++ % this.shells.length].fire(
        _b,
        1.0,
        pal.body,
        pal.core,
        0.45,
        0.6,
      );
      this.flashes.fire(_b, 1.6, pal.body, 2, 0.2, { rays: 1, spin: 0.785 });
      this.flashes.fire(_b, 12, pal.body, 0.7, 0.36, { streak: true });
      this.spray(this.sparks, _b, 0.1, 80, 1.5, 11, 0.55, 0.011, 0.032, pal.body, 3.2, 0.8);
      this.spray(this.embers, _b, 0.1, 40, 1.5, 5, 1.7, 0.01, 0.02, pal.body, 3.4, 0.9);
      this.cracks.add(x, 0.05, 2.3, pal.body, 1.1);
      this.debris.burst(x, 0.05, this.n(20), 1.2, 1.3);
      this.puffs(x, 0.06, 0.05, 18, 3.4, 0.3, 0.95, 0.14);
      this.pulse(_b, pal.body, 8, 0.18);
      this.hooks.shock(_b, 0.36, 0.034, 0.42);
      this.hooks.trauma(0.7);
      this.hooks.pulse(0.7);
      return;
    }
    if (type === 'ice') {
      this.puffs(x, 0.15, 0.05, 10, 2, 0.24, 0.8, 0.25, pal.second);
      return;
    }
    this.spray(this.drops, _b, -dir, 14, 1.6, 4, 0.7, 0.018, 0.012, pal.juice, 0.9, 0.3);
    this.spray(this.sparks, _b, -dir, 20, 1.6, 6, 0.3, 0.008, 0.025, pal.body, 3.4);
    this.flashes.fire(_b, 0.7, pal.body, 2, 0.12, { rays: 0.6 });
  }

  /** Корни пробили пол. */
  rootsBurst(x, pal) {
    this.cracks.add(x, 0.05, 1.9, pal.body, 0.9);
    this.debris.burst(x, 0.05, this.n(16), 1, 1.2);
    this.puffs(x, 0.06, 0.05, 14, 2.4, 0.24, 0.8);
    this.spray(
      this.sparks,
      _a.set(x, 0.2, 0),
      0.1,
      26,
      1.5,
      6,
      0.5,
      0.009,
      0.024,
      pal.body,
      3,
      0.9,
    );
    this.hooks.trauma(0.4);
  }

  /** Жар второй фазы босса. */
  rage(x, y, pal, dt) {
    const { R } = this;
    for (let i = Math.floor(dt * 90 * this.k + R()); i > 0; i--) {
      const a = R() * 6.283;
      const r = 0.28 + R() * 0.24;
      const c = R() < 0.3 ? pal.core : pal.second;
      this.wisps.spawn(
        x + Math.cos(a) * r,
        y + 0.1 + R() * 1.9,
        Math.sin(a) * r,
        (R() - 0.5) * 0.5,
        0.7 + R() * 1.4,
        (R() - 0.5) * 0.5,
        0.5 + R() * 0.7,
        0.008 + R() * 0.012,
        0.05,
        c.r * 2.6,
        c.g * 2.6,
        c.b * 2.6,
      );
    }
  }

  phase2(p, pal) {
    this.burst('galaxy', p.x, 0, 2.4, pal, 0.12);
  }

  update(dt) {
    this.sparks.update(dt);
    this.embers.update(dt);
    this.wisps.update(dt);
    this.drops.update(dt);
    this.dust.update(dt);
    this.flashes.update(dt);
    this.cracks.update(dt);
    this.debris.update(dt);
    this.shells[0].update(dt);
    this.shells[1].update(dt);
    this.vortex.update(dt);
    this.crystals.update(dt);
    this.lighting.spark.intensity *= Math.exp(-dt / this.light.tau);
    if (this.lighting.spark.intensity < 0.02) this.lighting.spark.intensity = 0;
    this.glowLevel *= Math.exp(-dt / 0.06);
    this.lighting.glow.intensity = this.glowLevel < 0.02 ? 0 : this.glowLevel;
  }

  clear() {
    [
      this.sparks,
      this.embers,
      this.wisps,
      this.drops,
      this.dust,
      this.flashes,
      this.cracks,
      this.debris,
      this.vortex,
      this.vines,
      this.crystals,
      ...this.shells,
    ].forEach((x) => x.clear());
    this.lighting.spark.intensity = 0;
    this.glowLevel = 0;
    this.views.clear();
  }

  /** Убрать модели снарядов прошлого боя. */
  releaseViews() {
    this.views.takeAll().forEach((o) => {
      o.removeFromParent();
      disposeTree(o);
    });
  }

  dispose() {
    this.clear();
    this.releaseViews();
    this.group.removeFromParent();
    disposeTree(this.group);
    this.cracks.tex.dispose();
  }
}
