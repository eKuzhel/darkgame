import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { clientIp } from './limits.mjs';
import { createWorld } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** fetch сам правит путь и заголовки, поэтому здесь голый http. */
const plain = (world, options, body) =>
  new Promise((resolve, reject) => {
    const req = http.request(world.url, options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }),
      );
    });
    req.on('error', reject);
    req.end(body);
  });

test('ники', async (t) => {
  const world = await createWorld(t, { playersPerHour: 1000 });
  const create = async (name) => {
    const { body } = await world.request('POST', '/api/player', { name });
    return body.code || body.data.player.name;
  };
  assert.equal(await create('  Ёжик   в_тумане  '), 'Ёжик в_тумане');
  assert.equal(await create('ЁЖИК В_ТУМАНЕ'), 'name_taken');
  assert.equal(await create('Йод'), 'Йод');
  assert.equal(await create('йод'), 'name_taken', '«й» из двух знаков');
  assert.equal(await create('ΟΔΟΣ'), 'ΟΔΟΣ');
  assert.equal(await create('οδοσ'), 'name_taken');
  assert.equal(await create('名前'), '名前');
  assert.equal(await create('x-1.y'), 'x-1.y');
  assert.equal(await create('a'.repeat(20)), 'a'.repeat(20));
  const bad = [
    '',
    'я',
    ' я ',
    'a'.repeat(21),
    'ab\u200Bc',
    'ab\u202Ec',
    'ab\u3164c',
    'ab\uFEFFc',
    'ab\u00ADc',
    'ab\nc',
    '<b>',
    'a@b.c',
    'огонь🔥',
  ];
  for (const name of bad) assert.equal(await create(name), 'bad_name', name);
  const { body } = await world.request('POST', '/api/player', {});
  assert.equal(body.code, 'bad_name');
});

test('игрок: токен, переименование, чужой токен', async (t) => {
  const world = await createWorld(t);
  const client = await world.join('Первый');
  await world.join('Второй');
  const me = await world.request('GET', '/api/player', null, client.headers);
  assert.deepEqual(me.body.data, { player: { id: client.id, name: 'Первый' } });
  const rename = (name) =>
    world.request('POST', '/api/player/name', { name }, client.headers);
  assert.equal((await rename('ВТОРОЙ')).body.code, 'name_taken');
  assert.equal((await rename('ПЕРВЫЙ')).body.data.player.name, 'ПЕРВЫЙ');
  assert.equal((await rename('Третий')).body.data.player.name, 'Третий');
  assert.ok(await world.join('первый'), 'прежний ник освободился');

  const strangers = [
    {},
    { 'X-Auth-Token': 'null' },
    { 'X-Auth-Token': 'x'.repeat(43) },
  ];
  for (const headers of strangers) {
    const state = await world.request('GET', '/api/game/state', null, headers);
    assert.deepEqual([state.status, state.body.code], [401, 'unauthorized']);
    const season = await world.request(
      'GET',
      '/api/game/season',
      null,
      headers,
    );
    assert.equal(season.status, 200);
  }
});

test('сезон', async (t) => {
  const world = await createWorld(t, { livesMax: 7, lifeRegenMin: 12 });
  const { body } = await world.request('GET', '/api/game/season');
  const { rulesHtml, ...season } = body.data.season;
  assert.deepEqual(season, {
    slug: 'legends',
    title: 'Турнир легенд',
    dateStart: null,
    dateEnd: null,
    isStarted: true,
    isFinished: false,
    isRunning: true,
    livesMax: 7,
    lifeRegenMin: 12,
    prizesHtml: null,
  });
  assert.equal(body.data.serverTime, world.now());
  assert.match(rulesHtml, /Всего жизней: 7/);
  assert.match(rulesHtml, /по одной за 12 мин/);
  assert.doesNotMatch(rulesHtml, /приз|аккаунт|сотрудник/i);
});

test('плохие запросы: 400, 404, 413', async (t) => {
  const world = await createWorld(t);
  const { headers } = await world.join();
  const post = async (url, params) => {
    const { status, body } = await world.request('POST', url, params, headers);
    assert.equal(body.result, false);
    return [status, body.code];
  };
  const bad = [400, 'bad_request'];
  assert.deepEqual(await post('/api/game/start-run', {}), bad);
  assert.deepEqual(await post('/api/game/start-fight', {}), bad);
  assert.deepEqual(
    await post('/api/game/start-fight', { idempotency_key: 'a b' }),
    bad,
  );
  assert.deepEqual(await post('/api/game/step-fight', {}), bad);
  assert.deepEqual(await post('/api/game/finish-fight', {}), bad);
  assert.deepEqual(await post('/api/game/step-fight', { fight_id: '1 OR 1' }), [
    200,
    'fight_not_found',
  ]);
  assert.deepEqual(await post('/api/game/state', {}), [404, 'not_found']);
  assert.deepEqual(await post('/api/none', {}), [404, 'not_found']);
  assert.deepEqual(
    await post('/api/game/step-fight', {
      fight_id: 1,
      log: 'x'.repeat(301 * 1024),
    }),
    [413, 'too_large'],
  );
  assert.deepEqual(
    await post('/api/game/step-fight', {
      fight_id: 1,
      log: 'x'.repeat(290 * 1024),
    }),
    [200, 'fight_not_found'],
  );
  const health = await world.raw('/healthz');
  assert.deepEqual([health.status, await health.text()], [200, 'ok']);
});

test('пределы: регистрации с адреса и общий поток POST', async (t) => {
  const world = await createWorld(t);
  const create = async (name, ip) => {
    const { status, body } = await world.request(
      'POST',
      '/api/player',
      { name },
      { 'X-Forwarded-For': ip },
    );
    return body.code || status;
  };
  for (let i = 0; i < 10; i += 1)
    assert.equal(await create(`Сосед ${i}`, '1.2.3.4'), 200);
  assert.equal(await create('Одиннадцатый', '1.2.3.4'), 'too_many');
  assert.equal(await create('Одиннадцатый', '1.2.3.5'), 200);
  // отказы в нике попытку не тратят
  for (let i = 0; i < 15; i += 1)
    assert.equal(await create('?', '1.2.3.6'), 'bad_name');
  assert.equal(await create('Удачный', '1.2.3.6'), 200);
  world.sleep(360);
  assert.equal(await create('Через шесть минут', '1.2.3.4'), 200);
  assert.equal(await create('Сразу за ним', '1.2.3.4'), 'too_many');

  // 50 боёв за одним адресом: по запросу в полторы секунды от каждого, две минуты
  const headers = { 'X-Forwarded-For': '5.5.5.5' };
  const step = () =>
    world.request('POST', '/api/game/step-fight', { fight_id: 1 }, headers);
  for (let i = 0; i < 80; i += 1) {
    const answers = await Promise.all(Array.from({ length: 50 }, step));
    assert.ok(answers.every(({ status }) => status === 401));
    world.sleep(1.5);
  }
  let limited = null;
  for (let i = 0; i < 60 && !limited; i += 1) {
    const answers = await Promise.all(Array.from({ length: 50 }, step));
    limited = answers.find(({ status }) => status === 429);
  }
  assert.equal(limited?.body.code, 'too_many');
  assert.ok(limited.headers.get('retry-after'));
  world.sleep(1);
  assert.equal((await step()).status, 401);
});

test('адрес игрока', () => {
  const ip = (forwarded, remoteAddress = '127.0.0.1') =>
    clientIp({
      headers: { 'x-forwarded-for': forwarded },
      socket: { remoteAddress },
    });
  assert.equal(ip('1.2.3.4'), '1.2.3.4');
  assert.equal(ip('9.9.9.9, 1.2.3.4'), '1.2.3.4');
  assert.equal(ip('мусор'), '127.0.0.1');
  assert.equal(ip(undefined, '::ffff:172.18.0.1'), '::ffff:172.18.0.1');
  assert.equal(ip('2001:db8:1:2:aaaa::1'), ip('2001:0db8:1:2::ffff'));
  assert.notEqual(ip('2001:db8:1:2::1'), ip('2001:db8:1:3::1'));
  assert.equal(ip('2001:db8::1'), '2001:db8:0:0');
});

test('статика: типы, кеш, gzip, HEAD, чужие пути', async (t) => {
  const world = await createWorld(t);
  const dist = path.join(world.dir, 'dist');
  const script = 'console.log(1);'.repeat(200);
  const put = (name, body) => {
    const file = path.join(dist, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  put('index.html', '<!doctype html><title>DARKGAME</title>');
  put('licenses.txt', 'лицензии');
  put('assets/app-a1b2.js', script);
  put('assets/app-a1b2.js.gz', gzipSync(script));
  put('assets/fox-a1b2.glb', 'glTF');
  put('assets/font-a1b2.woff2', 'wOF2');
  put('assets/style-a1b2.css', 'a{}');
  writeFileSync(path.join(world.dir, 'secret.txt'), 'тайна');
  await world.down();
  await world.up();
  const get = (url, headers = {}, method = 'GET') =>
    plain(world, { path: url, headers, method });

  const index = await get('/');
  assert.equal(index.status, 200);
  assert.equal(index.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(index.headers['cache-control'], 'no-cache');
  assert.match(index.headers['content-security-policy'], /'wasm-unsafe-eval'/);
  assert.equal(index.headers['x-content-type-options'], 'nosniff');
  const cached = await get('/', { 'If-None-Match': index.headers.etag });
  assert.deepEqual([cached.status, cached.body.length], [304, 0]);

  const types = {
    '/assets/app-a1b2.js': 'text/javascript; charset=utf-8',
    '/assets/style-a1b2.css': 'text/css; charset=utf-8',
    '/assets/fox-a1b2.glb': 'model/gltf-binary',
    '/assets/font-a1b2.woff2': 'font/woff2',
  };
  for (const [url, type] of Object.entries(types)) {
    const { status, headers } = await get(url);
    assert.deepEqual([status, headers['content-type']], [200, type]);
    assert.equal(
      headers['cache-control'],
      'public, max-age=31536000, immutable',
    );
  }

  const js = '/assets/app-a1b2.js';
  const zipped = await get(js, { 'Accept-Encoding': 'br, gzip;q=0.8' });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers.vary, 'Accept-Encoding');
  assert.deepEqual(zipped.body, gzipSync(script));
  for (const accept of ['', 'br', 'gzip;q=0']) {
    const { headers, body } = await get(js, { 'Accept-Encoding': accept });
    assert.equal(headers['content-encoding'], undefined, accept);
    assert.equal(headers.vary, 'Accept-Encoding');
    assert.equal(body.toString(), script);
  }
  const head = await get(js, {}, 'HEAD');
  assert.deepEqual(
    [head.status, head.headers['content-length'], head.body.length],
    [200, String(script.length), 0],
  );

  const missing = [
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/assets/../../secret.txt',
    '//etc/passwd',
    '/%',
    '/%00',
    '/assets',
    '/assets/app-a1b2.js.gz',
    '/нет',
  ];
  for (const url of missing) {
    const { status, body } = await get(encodeURI(url).replaceAll('%25', '%'));
    assert.equal(status, 404, url);
    assert.ok(!body.toString().includes('тайна'));
  }
  assert.equal((await get('/', {}, 'POST')).status, 405);
  assert.equal((await get('/api/game/season', {}, 'HEAD')).status, 200);
});

test('admin.mjs', async (t) => {
  const world = await createWorld(t);
  const env = { ...process.env, DB_FILE: world.file };
  const run = (...args) =>
    execFileSync(process.execPath, [path.join(HERE, 'admin.mjs'), ...args], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const fails = (...args) =>
    spawnSync(process.execPath, [path.join(HERE, 'admin.mjs'), ...args], {
      env,
    }).status;
  const formula = await world.join('-1-2');
  const second = await world.join('Марина');
  [formula, second].forEach(({ id }, index) =>
    world.sql(
      `UPDATE player SET best_score = ?, best_losses = 1, best_at = 0, best_level = 2,
       best_completed = 0, best_fighter = 'supernova' WHERE id = ?`,
      2000 - index,
      id,
    ),
  );

  assert.match(run('list'), /Марина/);
  const csv = run('export', 'csv');
  assert.ok(csv.startsWith('\uFEFF"Место";"id";"Ник"'));
  assert.ok(
    csv.includes(
      `"1";"${formula.id}";"'-1-2";"2000";"supernova";"1";"1970-01-01 03:00:00";""\r\n`,
    ),
  );

  run('hide', String(formula.id));
  assert.equal((await second.state()).best.rank, 1);
  assert.equal((await formula.state()).best.rank, null);
  assert.equal((await second.table()).total, 1);
  assert.ok(run('export', 'csv').includes(`"";"${formula.id}"`));
  run('unhide', String(formula.id));
  assert.equal((await second.state()).best.rank, 2);

  run('rename', String(second.id), 'Марина', 'Вторая');
  assert.equal((await second.table()).items[1].name, 'Марина Вторая');
  assert.equal(fails('rename', String(second.id), '-1-2'), 1);
  assert.equal(fails('rename', String(second.id), 'a\u200Bb'), 1);

  run('lives', String(second.id), '1');
  assert.equal((await second.state()).lives.count, 1);
  run('lives', String(second.id), '5');
  assert.equal((await second.state()).lives.count, 5);
  assert.equal(fails('lives', String(second.id), '6'), 1);
  assert.equal(fails('hide', '999'), 1);
  assert.equal(fails(), 1);
});
