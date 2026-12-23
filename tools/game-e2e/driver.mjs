/** Браузер, игрок, настоящие нажатия и шаги по экранам игры. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../..');
const PORT = Number(process.env.E2E_PORT || 5422);
export const SITE = `http://127.0.0.1:${PORT}`;
const MOCK = `http://127.0.0.1:${PORT + 1}`;

export const SIZES = {
  portrait: [390, 844],
  landscape: [844, 390],
  tablet: [768, 1024],
  desktop: [1440, 900],
};

export const TOKEN_KEY = 'darkgame-token';
export const PLAYER_KEY = 'darkgame-player';

const KEYS = [
  [1, 'KeyA'],
  [2, 'KeyD'],
  [4, 'KeyW'],
  [8, 'KeyJ'],
  [16, 'KeyK'],
  [32, 'KeyL'],
];

export const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Запускает node-скрипт и ждёт, пока адрес ответит. Скрипт живёт не дольше проверки. */
export async function serve(url, args, env = {}) {
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  child.unref();
  process.once('exit', () => child.kill());
  for (let i = 0; i < 150 && child.exitCode === null; i += 1) {
    if (await fetch(url).catch(() => null)) return;
    await wait(200);
  }
  throw new Error(`не запустился ${args[0]}`);
}

/** Заглушка API и vite с подменой часов. speed — во сколько раз заглушка разрешает бою спешить. */
export const startServers = (speed) =>
  Promise.all([
    serve(`${MOCK}/api/game/season`, [
      'tools/game-mock/server.mjs',
      `--port=${PORT + 1}`,
      `--speed=${speed}`,
    ]),
    serve(
      SITE,
      [
        'node_modules/vite/bin/vite.js',
        '--config=tools/game-e2e/vite.config.mjs',
        `--port=${PORT}`,
      ],
      { API: MOCK },
    ),
  ]);

/** chromium или webkit (движок Safari). */
export const BROWSER = process.env.E2E_BROWSER || 'chromium';

/** playwright в зависимостях игры нет: путь к нему — в PLAYWRIGHT. */
export async function launch(name = BROWSER) {
  const from = process.env.PLAYWRIGHT;
  const { chromium, webkit } = await import(
    from ? pathToFileURL(path.join(from, 'index.mjs')).href : 'playwright'
  );
  if (name === 'webkit') return webkit.launch();

  return chromium.launch({
    channel: 'chromium',
    args: [
      '--use-angle=metal',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=user-gesture-required',
    ],
  });
}

function keyboard(page) {
  let held = 0;

  return async (mask) => {
    const changed = held ^ mask;
    held = mask;
    for (const [bit, code] of KEYS) {
      if (changed & bit)
        await (mask & bit ? page.keyboard.down(code) : page.keyboard.up(code));
    }
  };
}

/**
 * WebKit не даёт держать несколько пальцев из playwright, поэтому касания там приходят
 * событиями указателя прямо в страницу: проверяется всё после самого касания.
 */
const pointerSender = (page) => (type, points) =>
  page.evaluate(
    ([kind, list]) => {
      window.__fingers ||= new Map();
      const held = window.__fingers;
      const next = new Map(list);
      const fire = (name, id, el, [x, y]) =>
        el.dispatchEvent(
          new PointerEvent(name, {
            pointerId: 100 + id,
            pointerType: 'touch',
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
          }),
        );
      if (kind === 'touchEnd') {
        next.forEach((_, id) => {
          const { el, spot } = held.get(id) || {};
          held.delete(id);
          if (el) fire('pointerup', id, el, spot);
        });
        return;
      }
      next.forEach((spot, id) => {
        const old = held.get(id);
        const el = old?.el || document.elementFromPoint(...spot);
        if (!el) return;
        held.set(id, { el, spot });
        fire(old ? 'pointermove' : 'pointerdown', id, el, spot);
      });
    },
    [type, [...points]],
  );

/** Эмуляцию касаний playwright при загрузке страницы иногда теряет, поэтому включаем её и сами. */
const cdpSender = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 5,
  });

  return (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: [...points].map(([id, [x, y]]) => ({ id, x, y })),
    });
};

/** Пальцы: стик под левым большим, кнопки под правым. Несколько касаний держатся разом. */
async function fingers(page, name = BROWSER) {
  const send = name === 'webkit' ? pointerSender(page) : await cdpSender(page);
  let active = new Map();
  let spots = null;

  const locate = () =>
    page.evaluate(() => {
      const center = (selector) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return rect && [rect.x + rect.width / 2, rect.y + rect.height / 2];
      };
      return {
        stick: center('.g-fight__base'),
        8: center('.g-fight__btn--attack'),
        16: center('.g-fight__btn--block'),
        32: center('.g-fight__btn--special'),
      };
    });

  return async (mask) => {
    if (!active.size) spots = await locate();
    if (!spots.stick) return;
    const next = new Map();
    const dx = (mask & 2 ? 40 : 0) - (mask & 1 ? 40 : 0);
    const dy = mask & 4 ? -44 : 0;
    const [x, y] = spots.stick;
    if (dx || dy) next.set(1, [x + dx, y + dy]);
    [8, 16, 32].forEach((bit) => {
      if (mask & bit) next.set(bit, spots[bit]);
    });
    const before = active;
    active = next;
    const kept = new Map([...before].filter(([id]) => next.has(id)));
    const lifted = [...before].filter(([id]) => !next.has(id));
    // в touchEnd перечисляют пальцы, которые поднялись
    if (lifted.length) await send('touchEnd', lifted);
    const all = new Map(kept);
    // новый палец сначала касается центра стика, потом тянет
    if (next.has(1) && !kept.has(1)) {
      all.set(1, [x, y]);
      await send('touchStart', all);
    }
    for (const [id, spot] of next) {
      if (id !== 1 && !kept.has(id)) {
        all.set(id, spot);
        await send('touchStart', all);
      }
    }
    if (next.has(1)) await send('touchMove', next);
  };
}

/** Чистый браузерный профиль на адресе site: нажатия, ошибки страницы и запросы на чужие адреса. */
export async function openPage(browser, { size, site, name = BROWSER }) {
  const [width, height] = SIZES[size];
  const touch = size !== 'desktop';
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: touch ? 2 : 1,
    hasTouch: touch,
    isMobile: touch,
    locale: 'ru-RU',
  });
  // наружу игра не ходит: любой чужой адрес запоминаем и не пускаем
  const foreign = [];
  await context.route(
    (url) => /^http/.test(url.protocol) && url.origin !== site,
    (route) => {
      foreign.push(route.request().url());
      return route.abort();
    },
  );
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => {
    const text = message.text();
    // так WebKit называет запрос, который прервала перезагрузка; чужие адреса ловит foreign
    if (message.type() === 'error' && !/due to access control/.test(text))
      errors.push(text.slice(0, 300));
  });
  page.on('pageerror', (error) =>
    errors.push(String(error.stack).slice(0, 400)),
  );
  const press = touch ? await fingers(page, name) : keyboard(page);

  return { context, page, errors, foreign, press };
}

let count = 0;

/** Страница игрока. scenario — сценарий заглушки, token — готовый токен, пустой — новый игрок без ника. */
export async function open(
  browser,
  {
    size = 'portrait',
    scenario = 'default',
    token,
    speed = 4,
    pilot = 'parryist',
    hints = false,
  } = {},
) {
  const { context, page, errors, foreign, press } = await openPage(browser, {
    size,
    site: SITE,
  });
  count += 1;
  const auth = token ?? `mock-${scenario}.${process.pid}${Date.now()}${count}`;
  await context.addInitScript(
    (o) => {
      window.__e2e = { speed: o.speed, pilot: o.pilot };
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      if (o.auth) localStorage.setItem(o.tokenKey, o.auth);
      if (!o.hints) localStorage.setItem('game-legends:hints', '1');
    },
    { speed, pilot, auth, hints, tokenKey: TOKEN_KEY },
  );

  let queue = Promise.resolve();
  await page.exposeFunction('__e2ePress', (mask) => {
    queue = queue.then(() => press(mask)).catch(() => {});
  });

  const button = (name) => page.getByRole('button', { name }).first();
  const game = {
    page,
    context,
    // обрывы связи сценарии устраивают сами
    get errors() {
      return errors.filter(
        (text) => !/ERR_FAILED|ERR_BLOCKED|Failed to load resource/.test(text),
      );
    },
    foreign,
    token: auth,
    press,
    button,
    state: () =>
      page.evaluate(() => {
        const s = window.__e2e?.state;
        return (
          s && {
            tick: s.tick,
            phase: s.phase,
            round: s.round,
            hp: s.fighters.map((f) => f.hp),
            result: s.result,
          }
        );
      }),
    async visit() {
      await page.goto(SITE);
      await page.waitForSelector('.game', { timeout: 30000 });
    },
    async chooseFighter(name) {
      await button('Играть').click();
      await page.waitForSelector('.g-select');
      await page.getByRole('radio', { name, exact: true }).click();
      await button('Начать забег').click();
      await page.waitForSelector('.g-ladder');
    },
    /** Ждёт начала боя под экраном «друг против друга». */
    async fighting() {
      await page.waitForFunction(
        () =>
          window.__e2e?.state?.phase === 'fight' &&
          !document.querySelector('.g-versus'),
        null,
        { timeout: 40000 },
      );
    },
    async result() {
      await page.waitForSelector('.g-result', { timeout: 180000 });
      await page.waitForFunction(
        () =>
          !/Считаем баллы/.test(
            document.querySelector('.g-result')?.innerText || '',
          ),
        null,
        { timeout: 30000 },
      );
      return page.locator('.g-result').innerText();
    },
    close: () => context.close(),
  };

  return game;
}

const answer = (res) => res.json();
export const mockSet = (query) =>
  fetch(`${MOCK}/__mock/set?${query}`).then(answer);
export const mockFights = (token) =>
  fetch(`${MOCK}/__mock/fights?token=${token}`).then(answer);
/** Запрос к API от имени игрока, мимо страницы. */
export const mockCall = (token, action, params) =>
  fetch(`${MOCK}/api/${action}`, {
    method: params ? 'POST' : 'GET',
    headers: { 'X-Auth-Token': token },
    body: params && new URLSearchParams(params),
  }).then(answer);
export const mockState = async (token) =>
  (await mockCall(token, 'game/state')).data;
export const mockPlayer = async (token) =>
  (await mockCall(token, 'player')).data;
