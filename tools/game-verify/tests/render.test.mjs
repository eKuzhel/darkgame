/** Части рендера, которым не нужен браузер: дистанция на экране, качество, клипы. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MOVES, PHYSICS } from '../../../src/game/core/config.js';
import { slideTo, spread } from '../../../src/game/render/spacing.js';
import {
  FrameWatch,
  QualityGovernor,
} from '../../../src/game/render/quality.js';
import { fetchBuffer, twice } from '../../../src/game/render/download.js';
import { airTime } from '../../../src/game/render/grounded.js';
import {
  LOOKS,
  clipsOf,
  sameHue,
  tailsOf,
} from '../../../src/game/render/fighterLooks.js';

const near = PHYSICS.minDist / 100;

test('дистанция: вплотную бойцы раздвинуты, издалека картинка совпадает с ядром', () => {
  assert.ok(near + spread(near) >= 1);
  assert.equal(spread(2.3), 0);
  // удар на пределе дальности не должен выглядеть промахом
  assert.ok(spread(MOVES.light1.range / 100) < 0.2);
  assert.ok(spread(MOVES.heavy.range / 100) < 0.1);
});

test('дистанция: ближе в ядре — ближе и на экране, без скачков', () => {
  [1, 1.14].forEach((size) => {
    let last = 0;
    for (let gap = near; gap < 2; gap += 0.01) {
      const drawn = gap + spread(gap, size);
      assert.ok(drawn > last, `${gap}`);
      if (last) assert.ok(drawn - last < 0.011);
      last = drawn;
    }
  });
});

test('дистанция: лежащий отъезжает из-под победителя и останавливается', () => {
  // тело тянется на метр в сторону победителя, центр в 0.6 м от него
  let slide = 0;
  for (let i = 0; i < 200; i += 1) {
    slide += (slideTo('ko', 0.6 - 1 + slide, slide) - slide) * 0.15;
  }
  assert.ok(0.6 - 1 + slide > 0.4);
  assert.ok(slide < 0.9);
  assert.equal(slideTo('idle', -1, 0.5), 0);
});

/** Кормит кадрами по fps(время) и записывает советы. */
function feed(governor, seconds, fps) {
  const out = [];
  for (let t = 0; t < seconds; ) {
    const dt = 1 / fps(t, out);
    const advice = governor.push(dt);
    if (advice) out.push(advice);
    t += dt;
  }
  return out;
}

test('качество: при 60 кадрах ничего не меняется', () => {
  assert.deepEqual(
    feed(new QualityGovernor(), 30, () => 60),
    [],
  );
});

test('качество: ограничение в 30 кадров не снижает ступень', () => {
  const governor = new QualityGovernor();
  assert.deepEqual(
    feed(governor, 60, () => 30),
    ['probe', 'restore'],
  );
  // порог передаётся следующему рендеру, и пробы больше нет
  assert.deepEqual(
    feed(new QualityGovernor(governor.limit), 60, () => 30),
    [],
  );
  // а настоящую просадку под ограничением он всё ещё видит
  assert.equal(
    feed(new QualityGovernor(governor.limit), 10, (t) =>
      Math.sin(t * 40) > 0 ? 24 : 14,
    )[0],
    'down',
  );
});

test('качество: ровные 30 кадров из-за нагрузки — ступень вниз', () => {
  const fps = (t, out) => (out.length ? 60 : 30);
  assert.deepEqual(feed(new QualityGovernor(), 12, fps), ['probe', 'down']);
});

test('качество: рваные медленные кадры — сразу ступень вниз', () => {
  const speeds = [22, 48, 30, 60, 26];
  let i = 0;
  const fps = () => {
    i += 1;
    return speeds[i % speeds.length];
  };
  assert.equal(feed(new QualityGovernor(), 8, fps)[0], 'down');
});

test('качество: свёрнутая вкладка не считается медленной', () => {
  const watch = new FrameWatch();
  for (let i = 0; i < 50; i += 1) assert.equal(watch.push(1), false);
  assert.equal(watch.fps, 60);
});

test('цвета: похожие пары узнаются, разные не трогаем', () => {
  [
    ['cherry-rocks', 'yagoda-malina'],
    ['falling-star', 'mango-lassi'],
    ['mango-lassi', 'darkgame-cola'],
    ['grape-core', 'superpupernova'],
  ].forEach(([a, b]) => assert.ok(sameHue(a, b) && sameHue(b, a), `${a} ${b}`));
  [
    ['cherry-rocks', 'supernova'],
    ['needls', 'supernova'],
    ['grape-core', 'lemonblast'],
    // мох на пальто не делает вишнёвого бойца зелёным: сравниваем главный цвет
    ['wild-forest', 'ice-granny'],
    ['bloody-orange', 'darkgame-cola'],
  ].forEach(([a, b]) => assert.ok(!sameHue(a, b), `${a} ${b}`));
  // босс фиолетовый, сливается только с GRAPE CORE
  Object.keys(LOOKS).forEach((slug) => {
    if (!['superpupernova', 'grape-core'].includes(slug))
      assert.ok(!sameHue(slug, 'superpupernova'), slug);
  });
});

/** Ответ сервера: куски приходят через заданные паузы, null — сеть молчит. */
const reply = (gaps, status = 200) => {
  let i = 0;
  return {
    status,
    ok: status < 400,
    headers: new Headers({ 'content-length': String(gaps.length * 2) }),
    body: new ReadableStream({
      async pull(out) {
        if (i === gaps.length) {
          out.close();
          return;
        }
        const gap = gaps[i];
        await new Promise((ok) => {
          if (gap !== null) setTimeout(ok, gap);
        });
        out.enqueue(new Uint8Array([i, i]));
        i += 1;
      },
    }),
  };
};

test('загрузка: медленная сеть не обрывается, пока идут байты', async () => {
  const seen = [];
  const buf = await fetchBuffer('x', (k) => seen.push(k), {
    idle: 60,
    fetcher: async () => reply([30, 30, 30, 30]),
  });
  assert.deepEqual([...new Uint8Array(buf)], [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual(seen, [0.25, 0.5, 0.75, 1]);
});

test('загрузка: замолчавшая сеть — ошибка, запрос отменён, повтор ровно один', async () => {
  const signals = [];
  const stuck = (silent) => () =>
    fetchBuffer('x', null, {
      idle: 30,
      fetcher: (url, { signal }) => {
        signals.push(signal);
        return silent
          ? new Promise(() => {})
          : Promise.resolve(reply([1, null]));
      },
    });
  await assert.rejects(twice(stuck(true), 1), /нет данных/);
  await assert.rejects(twice(stuck(false), 1), /нет данных/);
  assert.equal(signals.length, 4);
  assert.ok(signals.every((s) => s.aborted));
});

test('загрузка: вторая попытка спасает, 404 не повторяется', async () => {
  let calls = 0;
  const load = () =>
    fetchBuffer('x', null, {
      idle: 30,
      fetcher: async () => {
        calls += 1;
        return calls === 1 ? reply([null]) : reply([1]);
      },
    });
  assert.equal((await twice(load, 1)).byteLength, 2);
  assert.equal(calls, 2);
  calls = 0;
  const missing = () =>
    fetchBuffer('x', null, {
      fetcher: async () => {
        calls += 1;
        return reply([], 404);
      },
    });
  assert.equal(await twice(missing, 1), null);
  assert.equal(calls, 1);
});

test('внешность: чужие клипы и ткань модели — только когда заданы', () => {
  assert.equal(clipsOf({ style: 'fast' }), 'fast');
  assert.equal(clipsOf({ style: 'fast', clips: 'mid' }), 'mid');
  assert.deepEqual(tailsOf({ cloth: [{ bone: 'Neck' }] }), []);
  const [tail] = tailsOf({
    tails: [{ anchor: 'cloth_scarf', h: 0.8, w: 0.13, color: '#fff', back: 1 }],
  });
  assert.equal(tail.anchor, 'cloth_scarf');
  assert.equal(tail.back, 1);
  assert.ok(tail.rows > 2 && tail.cols > 1 && tail.taper > 0);
  Object.entries(LOOKS).forEach(([slug, look]) =>
    assert.ok(['fast', 'mid', 'heavy'].includes(clipsOf(look)), slug),
  );
});

/** Спецприём в прыжке рендер заменяет позой из кода. Замените клип — уберите его отсюда. */
const REPLACED = { fast: ['special'] };

['fast', 'mid', 'heavy'].forEach((style) => {
  const file = new URL(
    `../../../src/assets/game/anims/${style}.glb`,
    import.meta.url,
  );
  // в публичном репозитории клипов нет, см. src/game/THIRD_PARTY.md
  const skip = !fs.existsSync(file) && 'нет файла клипов';
  test(`клипы ${style}: на полу всё, кроме прыжка`, { skip }, async () => {
    const { buffer, byteOffset, length } = fs.readFileSync(file);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(
      buffer.slice(byteOffset, byteOffset + length),
      '',
    );
    const flying = gltf.animations
      .map((clip) => [
        clip.name.replace(/^.*\|/, ''),
        airTime(gltf.scene, clip),
      ])
      .filter(([name, air]) => air > 0.3 && name !== 'jump' && name !== 'air')
      .map(([name]) => name);
    const extra = flying.filter((name) => !REPLACED[style]?.includes(name));
    assert.deepEqual(extra, []);
  });
});
