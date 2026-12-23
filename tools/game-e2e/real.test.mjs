/**
 * Настоящая игра без заглушек и крючков: сборка из dist/, сервер на пустой базе, обычная скорость.
 * npm run build && npm run test:real. Одна часть: --test-name-pattern="webkit".
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT, TOKEN_KEY, launch, openPage, serve, wait } from './driver.mjs';

const PORT = Number(process.env.E2E_PORT || 5424);
const SITE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.E2E_SHOTS;
const [FORWARD, ATTACK, SPECIAL] = [2, 8, 32];
const STEPS_BEFORE_RELOAD = 3;

const CASES = [
  { browser: 'chromium', size: 'desktop', how: 'клавиатура' },
  { browser: 'chromium', size: 'portrait', how: 'касания' },
  { browser: 'webkit', size: 'desktop', how: 'клавиатура' },
  { browser: 'webkit', size: 'portrait', how: 'касания' },
];

const digits = (text) => Number(String(text).replace(/\D/g, ''));

/** Идёт вперёд и бьёт, не глядя на экран: первых соперников этого хватает. */
const brawl = (press) => async (turn) => {
  const extra = turn % 12 === 11 ? SPECIAL : ATTACK;
  await press(FORWARD + extra);
  await wait(80);
  await press(FORWARD);
  await wait(110);
};

/** Настоящее касание в WebKit бывает только коротким и одним пальцем: просто стучим по «Удару». */
const tapper = (page) => async () => {
  // бой мог кончиться между проверкой и касанием, тогда кнопки уже нет
  const box = await page
    .locator('.g-fight__btn--attack')
    .boundingBox({ timeout: 1000 })
    .catch(() => null);
  if (box)
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await wait(190);
};

async function play({ browser: name, size }, nickname) {
  const browser = await launch(name);
  const { page, errors, foreign, press } = await openPage(browser, {
    size,
    site: SITE,
    name,
  });
  const button = (text) => page.getByRole('button', { name: text }).first();
  const isPhone = size !== 'desktop';
  const hit = (target) => (isPhone ? target.tap() : target.click());
  const attack = name === 'webkit' && isPhone ? tapper(page) : brawl(press);
  const shot = async (label) => {
    if (SHOTS)
      await page.screenshot({
        path: path.join(SHOTS, `real-${name}-${size}-${label}.png`),
      });
  };
  let steps = 0;
  page.on('response', (res) => {
    if (res.url().endsWith('/step-fight') && res.ok()) steps += 1;
    if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`);
  });
  const started = () =>
    page.waitForFunction(
      () =>
        document.querySelector('.g-hud__timer') &&
        !document.querySelector('.g-versus'),
      null,
      { timeout: 60000 },
    );
  const seconds = async () =>
    digits(await page.locator('.g-hud__timer').innerText());
  const rival = () => page.locator('.g-hud__name').last().innerText();
  /** Дерётся, пока не наступит isOver. */
  const fightUntil = async (isOver) => {
    const deadline = Date.now() + 100e3;
    for (let turn = 0; !(await isOver()); turn += 1) {
      assert.ok(Date.now() < deadline, 'бой не кончается');
      await attack(turn);
    }
    await press(0);
  };

  try {
    await page.goto(SITE);
    await hit(button('Играть'));
    await page.getByRole('textbox', { name: 'Ник' }).fill(nickname);
    await hit(button('Дальше'));
    await hit(page.getByRole('radio', { name: 'WILD FOREST', exact: true }));
    await hit(button('Начать забег'));
    await hit(button('В бой'));
    await started();
    assert.equal(
      await page.locator('.g-fight__btn--attack').isVisible(),
      isPhone,
      'кнопки боя только на телефоне',
    );

    await fightUntil(() => steps >= STEPS_BEFORE_RELOAD);
    await shot('fight');
    const left = { rival: await rival(), seconds: await seconds() };
    assert.ok(left.seconds > 0 && left.seconds < 60, 'время боя идёт');
    // событие load playwright в WebKit иногда теряет, хотя страница готова
    await page.reload({ waitUntil: 'commit' });
    await button(`${nickname}, сменить ник`).waitFor();
    await hit(button('Продолжить забег'));
    await hit(button('Вернуться в бой'));
    await started();
    assert.equal(await rival(), left.rival, 'соперник прежний');
    const back = await seconds();
    assert.ok(back < 60 && back >= left.seconds, `вернулись на ${back} с`);

    const result = page.locator('.g-result__facts');
    let fights = 1;
    for (; ; fights += 1) {
      await fightUntil(() => page.locator('.g-result').isVisible());
      await result.waitFor({ timeout: 20000 });
      const text = await page.locator('.g-result').innerText();
      if (!/поражение/i.test(text)) break;
      // в рейтинг попадают только с баллами
      assert.ok(fights < 5, 'пять поражений подряд');
      await hit(button('Реванш'));
      await started();
    }
    await wait(1000);
    await shot('result');
    const score = digits(
      await page.locator('.g-result__row--total dd').innerText(),
    );
    assert.ok(score > 600, `баллы за победу: ${score}`);

    await hit(button('К карте турнира'));
    await hit(button('На главный'));
    const row = page.locator('.g-board__row--me', { hasText: nickname });
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
    await shot('rating');
    assert.equal(
      digits(await row.locator('.g-board__score').innerText()),
      score,
    );
    const token = await page.evaluate(
      (key) => localStorage.getItem(key),
      TOKEN_KEY,
    );
    const { data } = await fetch(`${SITE}/api/game/leaderboard`, {
      headers: { 'X-Auth-Token': token },
    }).then((res) => res.json());
    assert.equal(data.items.find((item) => item.isMe).name, nickname);
    assert.equal(data.me.score, score);

    assert.deepEqual(foreign, [], 'запросы на чужие адреса');
    assert.deepEqual(errors, []);
    return { fights, score, steps };
  } catch (error) {
    const text = await page
      .evaluate(() => document.body.innerText)
      .catch(() => '');
    await shot('fail').catch(() => {});
    error.message += `\nэкран: ${text.replace(/\s+/g, ' ').slice(0, 600)}\nошибки: ${errors.join('; ')}`;
    throw error;
  } finally {
    await browser.close();
  }
}

describe('настоящий сервер и сборка', { concurrency: 2 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'darkgame-'));
  before(async () => {
    assert.ok(
      existsSync(path.join(ROOT, 'dist/index.html')),
      'сначала npm run build',
    );
    await serve(`${SITE}/healthz`, ['server/index.mjs'], {
      PORT: String(PORT),
      DB_FILE: path.join(dir, 'test.sqlite'),
    });
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  CASES.forEach((item, index) =>
    test(
      `${item.browser}, ${item.how}: от ника до рейтинга`,
      { timeout: 420000 },
      async (t) => {
        const stats = await play(item, `Боец ${item.browser} ${index}`);
        t.diagnostic(JSON.stringify(stats));
      },
    ),
  );
});
