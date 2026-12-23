/**
 * Игра в браузере целиком: node --test tools/game-e2e/game.test.mjs (см. README.md).
 * Один сценарий: --test-name-pattern="сеть". Снимки экранов: E2E_SHOTS=<папка>.
 */
import nodeTest, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import {
  PLAYER_KEY,
  TOKEN_KEY,
  launch,
  mockCall,
  mockFights,
  mockPlayer,
  mockSet,
  mockState,
  open,
  startServers,
  wait,
} from './driver.mjs';
import { STEP_TICKS } from '../../src/game/core/constants.js';
import { cutLog, logTicks } from '../../server/rules.mjs';
import { verifyAll } from '../game-verify/verify.mjs';

const SPEED = Number(process.env.E2E_SPEED || 4);
const SHOTS = process.env.E2E_SHOTS;
const BOSS_LEVEL = 12;
// столько экран итога не слушает кнопок: TAP_GUARD_MS в GResult.vue
const TAP_GUARD_MS = 800;
let browser;

const shot = async (game, name) => {
  if (SHOTS)
    await game.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const opened = new AsyncLocalStorage();

/** Упавший сценарий показывает, что было на экране, и не оставляет игру грузить машину. */
const test = (name, options, fn = options) =>
  nodeTest(name, fn === options ? {} : options, (t) =>
    opened.run([], async () => {
      try {
        await fn(t);
        opened
          .getStore()
          .forEach(({ foreign }) => assert.deepEqual(foreign, []));
      } catch (error) {
        for (const { context } of opened.getStore()) {
          for (const page of context.pages()) {
            const text = await page
              .evaluate(() => document.querySelector('.game')?.innerText)
              .catch(() => '');
            t.diagnostic(`экран: ${String(text).replace(/\s+/g, ' ')}`);
            await shot({ page }, `fail-${name.replace(/[^а-яё\w]+/gi, '-')}`);
          }
        }
        throw error;
      } finally {
        await Promise.all(opened.getStore().map((game) => game.close()));
      }
    }),
  );

/** Все принятые бои повторяются ядром в Node тик в тик. */
async function checkReplays(game, least = 1) {
  const { fights } = await mockFights(game.token);
  assert.ok(fights.length >= least, `боёв принято: ${fights.length}`);
  const broken = verifyAll(fights).filter((row) => row.problem);
  assert.deepEqual(
    broken.map((row) => row.problem.text),
    [],
  );
  return fights;
}

/** Сколько тиков боя сервер уже принял. */
const acceptedTicks = async (game) => {
  const { activeFight } = await mockState(game.token);
  return activeFight ? logTicks(activeFight.log) : null;
};

/** Ждёт, пока сервер примет столько кусков записи. */
async function acceptedChunks(game, chunks) {
  for (let i = 0; i < 400; i += 1) {
    if ((await acceptedTicks(game)) >= chunks * STEP_TICKS) return;
    await wait(50);
  }
  assert.fail(`сервер не принял ${chunks} кусков`);
}

/** Итог на странице и на сервере совпал до здоровья и тика. */
async function sameResult(game) {
  const { result } = await game.state();
  const fight = (await checkReplays(game)).at(-1);
  assert.deepEqual(
    { win: result.win, ticks: result.ticks, hp: result.hp },
    {
      win: fight.claimed.win,
      ticks: fight.claimed.ticks,
      hp: fight.claimed.hp,
    },
  );
  return fight;
}

const digits = (text) => Number(String(text).replace(/\D/g, ''));

/** Проходит турнир с начала до босса, переигрывая поражения. Самого босса — до победы, если tillWin. */
async function fullRun(game, tag, log, { tillWin = true } = {}) {
  const { page, button } = game;
  const stats = { fights: 0, losses: 0, refills: 0, masks: 0 };
  await game.visit();
  await shot(game, `${tag}-landing`);
  await game.chooseFighter('WILD FOREST');
  await shot(game, `${tag}-ladder`);
  await button('В бой').click();

  for (;;) {
    await game.fighting();
    const text = await game.result();
    stats.fights += 1;
    stats.masks |= await page.evaluate(() => window.__e2e.seen);
    const { run, lives } = await mockState(game.token);
    const won = !/Поражение/i.test(text);
    log(
      `уровень ${run.level - (won && !run.completed ? 1 : 0)}: ${won ? 'победа' : 'поражение'}`,
    );
    if (won) {
      const last = run.results.at(-1);
      const shown = digits(
        await page.locator('.g-result__row--total dd').innerText(),
      );
      assert.equal(shown, last.score, 'баллы на экране как на сервере');
    } else stats.losses += 1;
    if (run.completed) {
      assert.match(text, /турнир пройден/i);
      assert.equal(run.results.length, BOSS_LEVEL);
      assert.equal(run.losses, stats.losses);
      // экран итога проявляется плавно
      await wait(900);
      await shot(game, `${tag}-boss-win`);
      return { ...stats, score: run.score };
    }
    if (!won && run.level === BOSS_LEVEL && !tillWin)
      return { ...stats, score: run.score };
    if (lives.count < 1) {
      stats.refills += 1;
      await button('К карте турнира').click();
      await page.getByText('Жизни закончились').first().waitFor();
      // полчаса не ждём: жизни добавляет заглушка, страница узнаёт о них после перезагрузки
      await mockSet(`token=${game.token}&lives=5`);
      await page.reload();
      await button('Продолжить забег').click();
      await button('В бой').click();
    } else await button(won ? 'Следующий бой' : 'Реванш').click();
  }
}

describe('Турнир легенд в браузере', { concurrency: 2 }, () => {
  before(async () => {
    await startServers(SPEED * 2);
    browser = await launch();
  });
  after(() => browser?.close());

  const player = async (options) => {
    const game = await open(browser, { speed: SPEED, ...options });
    opened.getStore().push(game);
    return game;
  };

  test('полный забег с клавиатуры', { timeout: 1200000 }, async (t) => {
    const game = await player({ size: 'desktop' });
    const stats = await fullRun(game, 'desktop', (line) => t.diagnostic(line));
    t.diagnostic(JSON.stringify(stats));
    assert.equal(stats.masks & 59, 59, 'сработали все клавиши боя');
    await checkReplays(game, BOSS_LEVEL);
    assert.deepEqual(game.errors, []);
  });

  test(
    'полный забег пальцами, у босса один бой',
    { timeout: 1200000 },
    async (t) => {
      // касания дольше идут до страницы: на полной скорости скрипт опаздывал бы с блоком,
      // а босса и на двойной побеждает изредка
      const game = await player({
        size: 'portrait',
        speed: Math.min(2, SPEED),
      });
      const stats = await fullRun(
        game,
        'portrait',
        (line) => t.diagnostic(line),
        { tillWin: false },
      );
      t.diagnostic(JSON.stringify(stats));
      assert.equal(stats.masks & 59, 59, 'сработали стик и все кнопки');
      await checkReplays(game, BOSS_LEVEL);
      assert.deepEqual(game.errors, []);
    },
  );

  test('поражение, жизни кончились, жизнь вернулась', async () => {
    const game = await player({ scenario: 'run', pilot: '' });
    const { page, button } = game;
    await game.visit();
    // заглушка знает игрока только после первого запроса state
    await button('Продолжить забег').waitFor();
    await mockSet(`token=${game.token}&lives=1`);
    await button('Продолжить забег').click();
    await button('В бой').click();
    assert.match(await game.result(), /поражение/i);
    assert.ok(
      await button('Реванш').isDisabled(),
      'реванш без жизней недоступен',
    );
    await shot(game, 'no-lives-result');
    await button('К карте турнира').click();
    await page.getByText('Жизни закончились').first().waitFor();
    await shot(game, 'no-lives');
    assert.ok(await button('В бой').isDisabled());
    await mockSet(`token=${game.token}&lives=0&nextLife=3`);
    await button('К карте турнира').click();
    await page.reload();
    await button('Продолжить забег').click();
    await page.getByText('Жизни закончились').first().waitFor();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.g-notice button')].some(
          (el) => !el.disabled && /в бой/i.test(el.textContent),
        ),
      null,
      { timeout: 20000 },
    );
    await button('В бой').click();
    await game.fighting();
    const { run, lives } = await mockState(game.token);
    assert.equal(run.level, 4);
    assert.equal(run.losses, 2);
    assert.equal(lives.count, 0);
    assert.deepEqual(game.errors, []);
  });

  test('скрытая вкладка ставит паузу, возврат через отсчёт', async () => {
    const game = await player({ size: 'landscape' });
    const { page, button } = game;
    await game.visit();
    await game.chooseFighter('CHERRY ROCKS');
    await button('В бой').click();
    await game.fighting();
    await wait(400);
    const hide = (state) =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => value,
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    await hide('hidden');
    await hide('visible');
    await button('Продолжить').waitFor();
    const { tick } = await game.state();
    await wait(1000);
    assert.equal((await game.state()).tick, tick, 'на паузе тики не идут');
    await shot(game, 'pause-landscape');
    await button('Продолжить').click();
    await page.locator('.g-fight__call--count').first().waitFor();
    await page.waitForFunction(
      (from) => window.__e2e.state.tick > from + 30,
      tick,
    );
    await game.result();
    await checkReplays(game);
    assert.deepEqual(game.errors, []);
  });

  test('поворот телефона посреди боя, стик и кнопки после него', async () => {
    const game = await player({ size: 'portrait', pilot: '', speed: 2 });
    const { page, button } = game;
    await game.visit();
    await game.chooseFighter('NEEDLS');
    await button('В бой').click();
    await game.fighting();
    await wait(400);
    // вместе с размером playwright меняет и screen.orientation
    await page.setViewportSize({ width: 844, height: 390 });
    await button('Продолжить').waitFor();
    await button('Продолжить').click();
    await page.locator('.g-fight__pause').waitFor({ state: 'detached' });
    await page.waitForFunction(
      (from) => window.__e2e.state.tick > from + 10,
      (await game.state()).tick,
    );
    const press = async (mask) => {
      await page.evaluate(() => {
        window.__e2e.seen = 0;
      });
      await game.press(mask);
      await wait(200);
      const seen = await page.evaluate(() => window.__e2e.seen);
      await game.press(0);
      await wait(100);
      assert.equal(
        await page.evaluate(() => window.__e2e.mask),
        0,
        'пальцы отпущены',
      );
      return seen;
    };
    // стик в стороны и вверх, каждая кнопка, движение вместе с двумя кнопками
    for (const mask of [1, 2, 6, 8, 16, 32, 26]) {
      assert.equal(await press(mask), mask, `касания ${mask}`);
    }
    const layout = await page.evaluate(() => {
      const canvas = document.querySelector('.g-fight__canvas');
      const inside = [
        ...document.querySelectorAll('.g-fight__btn, .g-hud__pause'),
      ].every((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.left >= 0 &&
          r.top >= 0 &&
          r.right <= innerWidth &&
          r.bottom <= innerHeight
        );
      });
      return {
        inside,
        css: canvas.clientWidth / canvas.clientHeight,
        buffer: canvas.width / canvas.height,
        size: [innerWidth, innerHeight],
      };
    });
    assert.deepEqual(layout.size, [844, 390]);
    assert.ok(layout.inside, 'кнопки на экране');
    assert.ok(
      Math.abs(layout.css - layout.buffer) < 0.02,
      'картинка не растянута',
    );
    await shot(game, 'fight-rotated');
    await game.result();
    await checkReplays(game);
    assert.deepEqual(game.errors, []);
  });

  /** Доигрывает бой, результат которого не уходит: без солей посреди боя сеть отключать рано. */
  const loseFinish = async (game) => {
    const { page, context } = game;
    const finish = /finish-fight/;
    await context.route(finish, (request) => request.abort());
    await page.getByText('Связь пропала').waitFor({ timeout: 90000 });
    await context.setOffline(true);
    await context.unroute(finish);
    assert.equal((await mockFights(game.token)).fights.length, 0);
  };
  const savedResults = (page) =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.includes(':result:'))
        .map((key) => JSON.parse(localStorage.getItem(key))),
    );

  test('сеть пропала на финише: результат уходит сам', async () => {
    const game = await player({ size: 'portrait' });
    const { page, context, button } = game;
    await game.visit();
    await game.chooseFighter('WILD FOREST');
    await button('В бой').click();
    await game.fighting();
    await loseFinish(game);
    await shot(game, 'offline');
    await context.setOffline(false);
    await page.locator('.g-result__facts').waitFor({ timeout: 20000 });
    await sameResult(game);
    assert.deepEqual(await savedResults(page), [], 'копия удалена');
  });

  test('финиш после перезагрузки: хвост записи дождался на устройстве', async () => {
    const game = await player({ size: 'portrait', scenario: 'run' });
    const { page, context, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await loseFinish(game);
    const { result } = await game.state();
    const [saved] = await savedResults(page);
    assert.ok(saved.outcome.from > 0, 'начало боя у сервера уже есть');
    assert.equal(
      saved.outcome.from + logTicks(saved.outcome.log),
      result.ticks,
    );
    await context.setOffline(false);
    await page.close({ runBeforeUnload: false });
    const again = await context.newPage();
    await again.goto(page.url());
    await again.waitForSelector('.g-landing');
    for (
      let i = 0;
      i < 40 && !(await mockFights(game.token)).fights.length;
      i += 1
    )
      await wait(250);
    const [fight] = await checkReplays(game);
    assert.equal(fight.claimed.ticks, result.ticks);
    assert.equal(fight.claimed.win, result.win);
    assert.equal(fight.claimed.hp, result.hp);
  });

  test('ответ на финиш потерялся: повтор даёт тот же итог', async () => {
    const game = await player({ size: 'desktop', scenario: 'run' });
    const { page, context, button } = game;
    let lost = 0;
    await context.route(/finish-fight/, async (request) => {
      lost += 1;
      if (lost > 1) {
        await request.continue();
        return;
      }
      await request.fetch();
      await request.abort();
    });
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await page.locator('.g-result__facts').waitFor({ timeout: 90000 });
    assert.ok(lost > 1, 'результат отправлен повторно');
    const { fights } = await mockFights(game.token);
    assert.equal(fights.length, 1);
    await sameResult(game);
  });

  test('ответы на куски теряются: итог тот же', async () => {
    const game = await player({ size: 'desktop', scenario: 'loststep' });
    const { page, button } = game;
    let steps = 0;
    let failed = 0;
    page.on('response', (response) => {
      if (!/step-fight/.test(response.url())) return;
      steps += 1;
      // обрыв за прокси vite виден странице как 500
      if (!response.ok()) failed += 1;
    });
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await game.result();
    const fight = await sameResult(game);
    assert.ok(failed >= 3, `потеряно ответов ${failed} из ${steps}`);
    assert.ok(fight.claimed.ticks > 3 * STEP_TICKS);
    assert.deepEqual(game.errors, []);
  });

  test('куски идут медленно: бой ждёт и продолжается', async () => {
    const game = await player({
      size: 'desktop',
      scenario: 'slowstep',
      speed: 1,
      pilot: 'rusher',
    });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await page.getByText('Ждём связь').waitFor({ timeout: 20000 });
    await mockSet(`token=${game.token}&stepDelay=0`);
    const { tick } = await game.state();
    await page.waitForFunction(
      (from) => window.__e2e.state.tick > from + 200,
      tick,
      { timeout: 30000 },
    );
    assert.equal(await page.getByText('Ждём связь').count(), 0);
  });

  test('связи нет 5 секунд: бой ждёт, потом отсчёт', async () => {
    const game = await player({
      size: 'portrait',
      scenario: 'run',
      speed: 1,
      pilot: 'rusher',
    });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await acceptedChunks(game, 2);
    const from = await acceptedTicks(game);
    await mockSet(`token=${game.token}&outage=5`);
    await page.getByText('Ждём связь').waitFor({ timeout: 6000 });
    await shot(game, 'waiting');
    const { tick } = await game.state();
    assert.equal(tick % STEP_TICKS, 0, 'бой стоит на границе куска');
    assert.ok(tick <= from + 3 * STEP_TICKS);
    await wait(700);
    assert.equal((await game.state()).tick, tick, 'без соли тики не идут');
    await page
      .locator('.g-fight__call--count')
      .first()
      .waitFor({ timeout: 12000 });
    assert.equal(await page.getByText('Ждём связь').count(), 0);
    await shot(game, 'waiting-count');
    assert.equal((await game.state()).tick, tick, 'на отсчёте тики не идут');
    await page.waitForFunction(
      (value) => window.__e2e.state.tick > value + 100,
      tick,
      { timeout: 15000 },
    );
    await page.locator('.g-hud__pause').click();
    await button('Сдаться').click();
    await page
      .locator('dialog')
      .getByRole('button', { name: 'Сдаться' })
      .click();
    await page.getByText('2\u00A0поражения').waitFor();
    await checkReplays(game);
    assert.deepEqual(game.errors, []);
  });

  test('связи нет долго: пауза с объяснением, потом бой продолжается', async () => {
    const game = await player({ size: 'landscape', scenario: 'run' });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await acceptedChunks(game, 2);
    await mockSet(`token=${game.token}&outage=600`);
    await page.getByText('Нет связи с сервером').waitFor({ timeout: 30000 });
    await shot(game, 'outage-pause');
    const { tick } = await game.state();
    await mockSet(`token=${game.token}&outage=0`);
    await button('Продолжить').click();
    await page.locator('.g-fight__call--count').first().waitFor();
    await page.waitForFunction(
      (value) => window.__e2e.state.tick > value + 10,
      tick,
    );
    await game.result();
    await sameResult(game);
    assert.deepEqual(game.errors, []);
  });

  test('бой продолжили во второй вкладке: первая узнаёт об этом', async () => {
    const game = await player({ size: 'desktop' });
    const { page, context, button } = game;
    await game.visit();
    await game.chooseFighter('WILD FOREST');
    await button('В бой').click();
    await game.fighting();
    await acceptedChunks(game, 3);
    await page.keyboard.press('Escape');
    await button('Продолжить').waitFor();
    await wait(500);
    const from = await acceptedTicks(game);

    const twin = await context.newPage();
    // за вторую вкладку не нажимает никто: записи разойдутся на первой же кнопке
    await twin.exposeFunction('__e2ePress', () => {});
    await twin.goto(page.url());
    for (const name of ['Продолжить забег', 'Вернуться в бой'])
      await twin.getByRole('button', { name }).first().click();
    await acceptedChunks(game, from / STEP_TICKS + 2);

    await button('Продолжить').click();
    await page
      .getByText(/уже идёт в другой вкладке или на другом устройстве/)
      .first()
      .waitFor({ timeout: 30000 });
    await shot(game, 'second-tab');
    // бой при этом цел: вторая вкладка его доигрывает
    const { run } = await mockState(game.token);
    assert.equal(run.losses, 0);
    await twin.waitForSelector('.g-result', { timeout: 120000 });
    for (
      let i = 0;
      i < 40 && !(await mockFights(game.token)).fights.length;
      i += 1
    )
      await wait(250);
    const fights = await checkReplays(game);
    assert.equal(fights.length, 1);
  });

  test('срок боя вышел посреди игры: игрок узнаёт сразу', async () => {
    const game = await player({ size: 'portrait', scenario: 'expiredstep' });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await page.getByText('Засчитано поражение').waitFor({ timeout: 20000 });
    await shot(game, 'expired-step');
    const { run, activeFight } = await mockState(game.token);
    assert.equal(activeFight, null);
    assert.equal(run.losses, 2);
  });

  test('ушёл посреди боя и вернулся: бой идёт дальше с принятого места', async () => {
    const game = await player({ size: 'portrait' });
    const { page, button } = game;
    await game.visit();
    await game.chooseFighter('WILD FOREST');
    await button('В бой').click();
    await game.fighting();
    await acceptedChunks(game, 3);
    // «назад» браузера в бою — пауза, а не уход
    await page.goBack().catch(() => {});
    await button('Продолжить').waitFor();
    // последний кусок мог быть ещё в пути
    await wait(500);
    const first = await mockState(game.token);
    assert.equal(first.lives.count, 4);
    const { log } = first.activeFight;
    const accepted = logTicks(log);
    await page.reload();
    await button('Продолжить забег').click();
    await button('Вернуться в бой').waitFor();
    await shot(game, 'return');
    await button('Вернуться в бой').click();
    await page.locator('.g-fight__call--count').first().waitFor();
    assert.equal((await game.state()).tick, accepted, 'начало не показано');
    await game.fighting();
    await game.result();
    const { lives, run } = await mockState(game.token);
    assert.equal(lives.count, run.losses ? 4 : 5);
    const [fight] = await checkReplays(game);
    assert.equal(fight.fightId, first.activeFight.id);
    assert.deepEqual(cutLog(fight.log, 0, accepted), log);
    assert.deepEqual(game.errors, []);
  });

  test('сдался: бой закрыт, вернуться нельзя', async () => {
    const game = await player({ size: 'desktop' });
    const { page, button } = game;
    await game.visit();
    await game.chooseFighter('LEMONBLAST');
    await button('В бой').click();
    await game.fighting();
    await page.keyboard.press('Escape');
    await button('Сдаться').click();
    await page
      .locator('dialog, [role="dialog"]')
      .getByRole('button', { name: 'Сдаться' })
      .last()
      .click();
    await page.waitForSelector('.g-ladder');
    // сервер узнаёт о поражении сразу, а не при следующем старте
    await page.getByText('1\u00A0поражение').waitFor();
    const closed = await mockState(game.token);
    assert.equal(closed.activeFight, null);
    assert.equal(closed.lives.count, 4);
    await checkReplays(game);
    await button('В бой').click();
    await game.fighting();
    const { lives, run } = await mockState(game.token);
    assert.equal(lives.count, 3);
    assert.equal(run.losses, 1);
    assert.deepEqual(game.errors, []);
  });

  test('старая вкладка просит обновиться', async () => {
    const game = await player({ scenario: 'outdated' });
    await game.visit();
    await game.chooseFighter('NEEDLS');
    await game.button('В бой').click();
    await game.button('Обновить страницу').waitFor();
    await shot(game, 'outdated');
  });

  test('бой начат до обновления правил: закрыт без потерь, играть можно', async () => {
    const game = await player({ scenario: 'release' });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await page.getByText('Жизни 3 из 5').waitFor();
    const { run } = await mockState(game.token);
    assert.equal(run.losses, 1, 'поражение не добавилось');
    await button('В бой').click();
    await game.fighting();
    assert.deepEqual(game.errors, []);
  });

  test('сервер ещё не обновился: жизни не сгорают на каждой попытке', async () => {
    const game = await player({ scenario: 'oldserver' });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await page.getByText('Игра обновляется').waitFor();
    await button('Попробовать ещё раз').click();
    await button('В бой').click();
    await page.getByText('Игра обновляется').waitFor();
    const { lives, run } = await mockState(game.token);
    assert.equal(lives.count, 2);
    assert.equal(run.losses, 1);
  });

  test('движок не скачался: после обновления страницы игра идёт', async () => {
    const game = await player({ size: 'portrait' });
    const { context, button } = game;
    await game.visit();
    // витрина на выборе бойца грузит только рендер, сессия нужна в бою
    const engine = /\/src\/game\/session\/index\.js/;
    await context.route(engine, (request) => request.abort());
    await game.chooseFighter('NEEDLS');
    await button('В бой').click();
    await button('Обновить страницу').waitFor();
    await shot(game, 'engine-failed');
    assert.equal((await mockState(game.token)).lives.count, 5);
    await context.unroute(engine);
    await button('Обновить страницу').click();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
  });

  test('модели не грузятся: полоса живая, с экрана можно уйти и вернуться', async () => {
    const game = await player({ size: 'portrait' });
    const { page, context, button } = game;
    await game.visit();
    await game.chooseFighter('NEEDLS');
    const models = /\.glb$/;
    await context.route(models, () => {});
    await button('В бой').click();
    const percent = async () =>
      Number(
        await page.locator('.g-versus__bar').getAttribute('aria-valuenow'),
      );
    await wait(3000);
    const early = await percent();
    await wait(3000);
    assert.ok((await percent()) > early, 'полоса ползёт без размера файла');
    await button('К карте турнира').waitFor({ timeout: 15000 });
    await shot(game, 'versus-slow');
    await button('К карте турнира').click();
    await button('Вернуться в бой').waitFor();
    // «назад» браузера при загрузке тоже ведёт на карту
    await button('Вернуться в бой').click();
    await page.waitForSelector('.g-versus');
    await page.goBack().catch(() => {});
    await button('Вернуться в бой').waitFor();
    await context.unroute(models);
    await button('Вернуться в бой').click();
    await game.fighting();
    assert.equal((await mockState(game.token)).lives.count, 4);
  });

  test('ответ на старт потерялся: бой тот же, следующий начинается сразу', async () => {
    const game = await player({ size: 'portrait' });
    const { page, context, button } = game;
    await game.visit();
    await game.chooseFighter('WILD FOREST');
    let lost = 0;
    await context.route(/start-fight/, async (request) => {
      if (lost) {
        await request.continue();
        return;
      }
      lost += 1;
      await request.fetch();
      await request.abort();
    });
    await button('В бой').click();
    await button('Попробовать ещё раз').click();
    await button('Вернуться в бой').click();
    await game.fighting();
    await game.result();
    await page
      .getByRole('button', { name: /Следующий бой|Реванш/ })
      .first()
      .click();
    await game.fighting();
  });

  test('сохранённая победа опоздала: игрок об этом узнаёт', async () => {
    const game = await player({ size: 'portrait', scenario: 'expired' });
    const { page, button } = game;
    const { data } = await mockCall(game.token, 'game/start-fight', {
      idempotency_key: 'late-result',
    });
    const { player: me } = await mockPlayer(game.token);
    await page.addInitScript(
      ({ fightId, playerId }) => {
        if (sessionStorage.getItem('late')) return;
        sessionStorage.setItem('late', '1');
        localStorage.setItem(
          `game-legends:result:${fightId}`,
          JSON.stringify({
            fightId,
            playerId,
            level: 4,
            outcome: { result: 'win', from: 0, log: [[900, 0]] },
            savedAt: Date.now(),
          }),
        );
      },
      { fightId: data.fight.id, playerId: me.id },
    );
    await game.visit();
    await page.getByText('Бой не засчитан').waitFor();
    await shot(game, 'refused');
    await button('К карте турнира').click();
    await page.getByText('2\u00A0поражения').waitFor();
  });

  test('пауза дольше срока боя: доигрывать нечего', async () => {
    const game = await player({ size: 'landscape', pilot: '', speed: 1 });
    const { page, button } = game;
    await game.visit();
    await game.chooseFighter('NEEDLS');
    await mockSet(`token=${game.token}&ttl=14`);
    await button('В бой').click();
    await game.fighting();
    await page.locator('.g-hud__pause').click();
    await page.getByText('Бой закроется поражением через').waitFor();
    await shot(game, 'pause-left');
    await page.getByText('Бой не засчитан').waitFor({ timeout: 20000 });
    await button('К карте турнира').click();
    await page.getByText('1\u00A0поражение').waitFor();
  });

  /**
   * Подводит бой с боссом к победе: дальше важны экраны, а не драка. Такая победа поддельная,
   * поэтому верит ей только сценарий trust, а обычный сервер отказывает.
   */
  const beatBoss = async (game) => {
    await game.visit();
    await game.button('Продолжить забег').click();
    await game.button('В бой').click();
    await game.fighting();
    await game.page.evaluate(() => {
      const { state } = window.__e2e;
      state.wins[0] = 1;
      state.round = 2;
      state.fighters[0].hp = state.fighters[0].hpMax;
      state.fighters[1].hp = 1;
      state.timer = 60;
    });
    return game.result();
  };

  test('босс побеждён: место названо, на главном экране тихо', async () => {
    const game = await player({ size: 'landscape', scenario: 'trust' });
    const { page, context, button } = game;
    await context.addInitScript(() => {
      window.__notes = 0;
      const { createOscillator } = BaseAudioContext.prototype;
      BaseAudioContext.prototype.createOscillator = function count() {
        window.__notes += 1;
        return createOscillator.call(this);
      };
    });
    const text = await beatBoss(game);
    assert.match(text, /турнир пройден/i);
    assert.match(text, /имя уже в таблице/i);
    await wait(500);
    await shot(game, 'boss-done');
    // музыка меню редкая, поэтому слушаем с экрана итога и несколько секунд
    const played = await page.evaluate(() => window.__notes);
    assert.ok(played > 0, 'в бою звук был');
    await button('К рейтингу').click();
    await page.waitForSelector('.g-landing');
    await page.locator('.g-landing__title').click();
    await wait(4000);
    assert.equal(await page.evaluate(() => window.__notes), played);
    assert.deepEqual(game.errors, []);
  });

  test('долбёжка после нокаута не нажимает кнопки итога', async () => {
    const game = await player({
      size: 'portrait',
      scenario: 'trust',
      pilot: '',
    });
    const { page } = game;
    let over = false;
    const ended = beatBoss(game).finally(() => {
      over = true;
    });
    await page.waitForFunction(() => window.__e2e?.state?.result, null, {
      timeout: 60000,
    });
    // сколько прожил экран итога, считает сама страница: на занятой машине касания опаздывают,
    // и последнее законно попадает по кнопке, когда защита уже кончилась
    await page.evaluate(() => {
      window.__result = {};
      const look = () => {
        const seen = Boolean(document.querySelector('.g-result'));
        const { from, to } = window.__result;
        if (seen && !from) window.__result.from = performance.now();
        if (!seen && from && !to) window.__result.to = performance.now();
      };
      new MutationObserver(look).observe(document.body, {
        childList: true,
        subtree: true,
      });
    });
    const lived = () =>
      page.evaluate(() => {
        const { from, to } = window.__result;
        return from ? (to || performance.now()) - from : 0;
      });
    // место «Удара» в бою и кнопки «К рейтингу» на экране итога
    while (!over || (await lived()) < TAP_GUARD_MS)
      await page.touchscreen.tap(329, 781);
    await ended;
    const closed = await page.evaluate(() => Boolean(window.__result.to));
    const ms = await lived();
    assert.ok(ms >= TAP_GUARD_MS, `итог закрыт касанием через ${ms} мс`);
    if (!closed) await game.button('К рейтингу').click();
    await page.waitForSelector('.g-landing');
  });

  test('поддельная победа над боссом: сервер не верит, места не обещаем', async () => {
    const game = await player({ size: 'portrait', scenario: 'boss' });
    const text = await beatBoss(game);
    assert.match(text, /бой не засчитан/i);
    assert.doesNotMatch(text, /таблице|турнир пройден/i);
    await wait(500);
    await shot(game, 'boss-rejected');
    await game.button('К карте турнира').click();
    await game.page.waitForSelector('.g-ladder');
  });

  test('сдаться боссу в первом раунде', async () => {
    const game = await player({ size: 'desktop', scenario: 'boss' });
    const { page, button } = game;
    await game.visit();
    await button('Продолжить забег').click();
    await button('В бой').click();
    await game.fighting();
    await page.keyboard.press('Escape');
    await button('Сдаться').click();
    await page
      .locator('dialog')
      .getByRole('button', { name: 'Сдаться' })
      .click();
    await page.getByText('1\u00A0поражение').waitFor();
    assert.equal((await mockState(game.token)).activeFight, null);
    await checkReplays(game);
  });

  test('хранилище не принимает записи: забег и бой идут как обычно', async () => {
    const game = await player({ size: 'portrait', hints: true });
    const { page, button } = game;
    await game.visit();
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    await game.chooseFighter('WILD FOREST');
    await button('В бой').click();
    await game.fighting();
    await shot(game, 'hint-touch');
    await game.result();
    await checkReplays(game);
  });

  const nameField = (page) => page.getByRole('textbox', { name: 'Ник' });
  const stored = (page, key) =>
    page.evaluate((name) => localStorage.getItem(name), key);
  let nameCount = 0;
  const freeName = () => {
    nameCount += 1;
    return `Боец ${process.pid} ${nameCount}`;
  };

  test('новый игрок: ник, выбор бойца, бой; после перезагрузки он тот же', async () => {
    const game = await player({ token: '', size: 'portrait' });
    const { page, button } = game;
    const name = freeName();
    await game.visit();
    assert.equal(await page.locator('.g-topbar__name').count(), 0);
    await button('Играть').click();
    await nameField(page).waitFor();
    await shot(game, 'name');
    // пустой ник до сервера не доходит, угловые скобки не пускает сервер
    await button('Дальше').click();
    await page.getByText('Нужно хотя бы 2 символа').waitFor();
    await nameField(page).fill('<b>x</b>');
    await button('Дальше').click();
    await page.locator('.g-name__hint--wrong').waitFor();
    assert.equal(await stored(page, TOKEN_KEY), null);

    await nameField(page).fill(`  ${name} `);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.g-select');
    const token = await stored(page, TOKEN_KEY);
    assert.equal(JSON.parse(await stored(page, PLAYER_KEY)).name, name);
    await page.getByRole('radio', { name: 'NEEDLS', exact: true }).click();
    await button('Начать забег').click();
    await button('В бой').click();
    await game.fighting();

    await page.reload();
    await button(`${name}, сменить ник`).waitFor();
    assert.equal(await stored(page, TOKEN_KEY), token);
    await button('Продолжить забег').click();
    await button('Вернуться в бой').waitFor();
    assert.deepEqual(game.errors, []);
  });

  test('ник занят: подсказка, другой ник подходит', async () => {
    const game = await player({ token: '', size: 'desktop' });
    const { page, button } = game;
    await game.visit();
    await button('Играть').click();
    await nameField(page).fill('МАРИНА');
    await button('Дальше').click();
    await page.getByText('Этот ник уже занят').waitFor();
    await shot(game, 'name-taken');
    await nameField(page).fill(freeName());
    assert.equal(await page.getByText('Этот ник уже занят').count(), 0);
    await button('Дальше').click();
    await page.waitForSelector('.g-select');
    assert.deepEqual(game.errors, []);
  });

  test('«назад» с выбора ника ведёт на главный', async () => {
    const game = await player({ token: '', size: 'portrait' });
    const { page, button } = game;
    await game.visit();
    await button('Играть').click();
    await nameField(page).waitFor();
    await page.goBack().catch(() => {});
    await page.waitForSelector('.g-landing');
    await button('Играть').click();
    await nameField(page).waitFor();
    await button('На главный').click();
    await page.waitForSelector('.g-landing');
    assert.deepEqual(game.errors, []);
  });

  test('сервер не знает токен: главный экран живой, игрок называется заново', async () => {
    const game = await player({ token: 'no-such-token', size: 'portrait' });
    const { page, button } = game;
    await page.addInitScript((key) => {
      if (sessionStorage.getItem('old')) return;
      sessionStorage.setItem('old', '1');
      localStorage.setItem(key, '{"id":999,"name":"Прежний"}');
    }, PLAYER_KEY);
    await game.visit();
    await page.getByText('smoke_lord').first().waitFor();
    assert.equal(await page.locator('.g-topbar__name').count(), 0);
    await button('Играть').click();
    await page.getByText('Назовись заново').waitFor();
    await shot(game, 'name-lost');
    await nameField(page).fill(freeName());
    await button('Дальше').click();
    await page.waitForSelector('.g-select');
    assert.match(await stored(page, TOKEN_KEY), /^mock-/);
    assert.deepEqual(game.errors, []);
  });

  test('сервер забыл игрока посреди боя: результат ждёт, можно назваться заново', async () => {
    const game = await player({ scenario: 'expiredtoken', size: 'portrait' });
    const { page, button } = game;
    await game.visit();
    await game.chooseFighter('WILD FOREST');
    await button('В бой').click();
    await game.fighting();
    assert.match(await game.result(), /не узнал это устройство/);
    await shot(game, 'result-lost');
    assert.equal((await savedResults(page)).length, 1);
    await button('Назваться заново').click();
    await page.getByText('он не засчитается').waitFor();
    await nameField(page).fill(freeName());
    await button('Дальше').click();
    await page.waitForSelector('.g-select');
    assert.deepEqual(await savedResults(page), []);
    assert.deepEqual(game.errors, []);
  });

  test('смена ника: забег на месте, в рейтинге новое имя', async () => {
    const game = await player({ scenario: 'boss', size: 'desktop' });
    const { page, button } = game;
    const name = freeName();
    await game.visit();
    await button('Тестовый Боец, сменить ник').click();
    assert.equal(await nameField(page).inputValue(), 'Тестовый Боец');
    await nameField(page).fill('Тимур');
    await button('Сохранить').click();
    await page.getByText('Этот ник уже занят').waitFor();
    await nameField(page).fill(name);
    await button('Сохранить').click();
    await button(`${name}, сменить ник`).waitFor();
    await page.locator('.g-board__row--me', { hasText: name }).waitFor();
    assert.equal(await stored(page, TOKEN_KEY), game.token);
    assert.equal((await mockPlayer(game.token)).player.name, name);
    await button('Продолжить забег').click();
    await page.waitForSelector('.g-ladder');
    assert.deepEqual(game.errors, []);
  });
});
