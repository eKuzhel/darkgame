/**
 * Локальный сервер API «Турнира легенд»: раздел 6 контракта в памяти, без зависимостей.
 * Запуск и сценарии описаны в README.md рядом.
 */
/* eslint-disable no-param-reassign, no-use-before-define */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import {
  BOSS_LEVEL,
  CONFIG_VERSION,
  INPUT,
  STEP_TICKS,
} from '../../src/game/core/constants.js';
import {
  BOSS as CORE_BOSS,
  PLAYABLE as CORE_PLAYABLE,
  getFighter,
} from '../../src/game/core/fighters.js';
import {
  LIMITS,
  MESSAGES,
  NO_SCORE,
  acceptLog,
  isBetter,
  judge,
  logTicks,
  saltsFor,
  total,
  winBreakdown,
} from '../../server/rules.mjs';
import { moscowDate } from '../../server/game.mjs';
import { cleanName, nameKey } from '../../server/names.mjs';
import { rulesHtml } from '../../server/rulesHtml.mjs';

const BASE = '/api';
const MINUTE = 60;
const LIVES_MAX = 5;
const REGEN_SEC = 30 * MINUTE;
const BOSS = CORE_BOSS.slug;
const PLAYABLE = CORE_PLAYABLE.map((item) => item.slug);

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = '1'] = arg.replace(/^--/, '').split('=');
    return [key, value];
  }),
);

// общие переключатели, меняются на ходу через /__mock/set
const flags = {
  scenario: args.scenario || 'default',
  delay: Number(args.delay || 0),
  fail: args.fail || '',
  speed: Number(args.speed || 1),
};
const port = Number(args.port || 5423);

const now = () => Math.floor(Date.now() / 1000);
function getSeason(scenario) {
  if (scenario === 'noseason') return null;

  return {
    slug: 'legends',
    title: 'Турнир легенд',
    dateStart: null,
    dateEnd: null,
    isStarted: true,
    isFinished: scenario === 'closed',
    isRunning: scenario !== 'closed',
    livesMax: LIVES_MAX,
    lifeRegenMin: REGEN_SEC / MINUTE,
    rulesHtml: rulesHtml({
      livesMax: LIVES_MAX,
      lifeRegenMin: REGEN_SEC / MINUTE,
    }),
    prizesHtml: null,
  };
}

const NAMES = [
  'Артём К.',
  'smoke_lord',
  'Марина',
  'Лёха из Казани',
  'dark.mari',
  'Кузнец с Лесной',
  'Тимур',
  'nova777',
  'Константин Первый',
  'Ника',
  'boxmaster',
  'Глеб',
];

const RIVALS = Array.from({ length: 47 }, (_, index) => ({
  name:
    NAMES[index % NAMES.length] + (index >= NAMES.length ? ` ${index}` : ''),
  fighter: PLAYABLE[(index * 5) % PLAYABLE.length],
  score: Math.max(720, 17650 - index * 371 - (index % 3) * 40),
  level: Math.max(1, 12 - Math.floor(index / 5)),
  losses: index % 7,
  completed: index < 5,
  isMe: false,
}));

const users = new Map();

const DEFAULT_NAME = 'Тестовый Боец';
let userSeq = 0;

// так ни один игрок полторы секунды подряд не держит: запись точно разойдётся
const OTHER_TAB_MASK = INPUT.LEFT + INPUT.UP + INPUT.BLOCK;

/** Готовые неполадки связи по сценариям, на ходу то же самое меняет /__mock/set?token=… */
const TROUBLES = {
  // куски доходят, но медленно: бой успевает встать и подождать
  slowstep: () => ({ stepDelay: 3000 }),
  // запрос обработан, ответ пропал: каждый второй кусок
  loststep: () => ({ loseEvery: 2 }),
  // на третьем куске связь пропадает на 5 секунд
  outage: () => ({ outageAt: 3, outageSec: 5 }),
  // на третьем куске оказывается, что бой ушёл вперёд в другой вкладке
  conflict: () => ({ conflictAt: 3 }),
  // на третьем куске у боя вышел срок
  expiredstep: () => ({ expireAt: 3 }),
};

function shuffled(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function createRun(user, fighter) {
  user.runSeq += 1;

  return {
    id: user.runSeq,
    fighter,
    level: 1,
    score: 0,
    losses: 0,
    completed: false,
    opponents: [...shuffled(PLAYABLE.filter((slug) => slug !== fighter)), BOSS],
    results: [],
  };
}

// забег, в котором уже пройдено levels уровней
function fillRun(run, levels) {
  for (let level = 1; level <= levels; level += 1) {
    const score = total(
      winBreakdown({
        level,
        hp: 380 + ((level * 97) % 560),
        hpMax: 1000,
        ticks: 60 * (22 + ((level * 7) % 25)),
        rounds: 1,
      }),
    );
    run.results.push({ level, opponent: run.opponents[level - 1], score });
    run.score += score;
  }
  run.level = levels + 1;
}

function createUser(token, name = DEFAULT_NAME) {
  const scenario = token.replace(/^mock-?/, '').split('.')[0] || flags.scenario;
  userSeq += 1;
  const user = {
    id: userSeq,
    name,
    scenario,
    runSeq: 100,
    fightSeq: 5000,
    lives: LIVES_MAX,
    regenAt: null,
    run: null,
    best: null,
    fight: null,
    keys: new Map(),
    // закрытые бои: id → сохранённый ответ или код отказа
    closed: new Map(),
    // сыгранные бои для tools/game-verify/verify.mjs
    fights: [],
    failures: 0,
    // steps — сколько кусков записи пришло, lose — у скольких ответов ещё пропасть
    steps: 0,
    lose: 0,
    outageUntil: 0,
    net: TROUBLES[scenario]?.() || {},
  };

  if (
    [
      'run',
      'nolives',
      'netfail',
      'expired',
      'slow',
      'active',
      'release',
      'oldserver',
      ...Object.keys(TROUBLES),
    ].includes(scenario)
  ) {
    user.run = createRun(user, 'cherry-rocks');
    fillRun(user.run, 3);
    user.run.losses = 1;
  }
  if (scenario === 'boss' || scenario === 'trust') {
    user.run = createRun(user, 'supernova');
    fillRun(user.run, 11);
  }
  if (scenario === 'nolives') {
    user.lives = 0;
    user.regenAt = now() + 17 * MINUTE + 34;
  } else if (user.run) {
    user.lives = 3;
    user.regenAt = now() + 11 * MINUTE + 8;
  }
  if (user.run) saveBest(user);
  if (scenario === 'active') startFight(user);
  if (scenario === 'release') startFight(user).configVersion -= 1;

  return user;
}

function getUser(req) {
  const token = req.headers['x-auth-token'];
  if (token?.startsWith('mock-') && !users.has(token))
    users.set(token, createUser(token));

  return users.get(token) || null;
}

function regenLives(user) {
  while (user.regenAt && user.regenAt <= now()) {
    user.lives += 1;
    user.regenAt = user.lives >= LIVES_MAX ? null : user.regenAt + REGEN_SEC;
  }
}

const livesView = (user) => {
  regenLives(user);

  return {
    count: user.lives,
    max: LIVES_MAX,
    nextLifeAt: user.regenAt,
    regenSec: REGEN_SEC,
  };
};

const runView = (run) =>
  run && {
    id: run.id,
    fighter: run.fighter,
    level: Math.min(run.level, BOSS_LEVEL),
    score: run.score,
    losses: run.losses,
    completed: run.completed,
    nextOpponent: run.completed ? null : run.opponents[run.level - 1],
    results: run.results,
  };

const table = (user) =>
  [
    ...RIVALS,
    ...(user?.best ? [{ ...user.best, name: user.name, isMe: true }] : []),
  ].sort((a, b) => b.score - a.score || a.losses - b.losses);

function bestView(user) {
  if (!user?.best) return null;
  const rank = table(user).findIndex((item) => item.isMe) + 1;

  return { ...user.best, rank };
}

function saveBest(user) {
  const { run } = user;
  if (!isBetter(run, user.best)) return;
  user.best = {
    score: run.score,
    level: Math.min(run.level, BOSS_LEVEL),
    losses: run.losses,
    completed: run.completed,
    fighter: run.fighter,
  };
}

function loseFight(user, outcome = 'fight_finished') {
  user.run.losses += 1;
  user.closed.set(user.fight.id, outcome);
  user.fight = null;
}

function refundLife(user) {
  regenLives(user);
  user.lives = Math.min(LIVES_MAX, user.lives + 1);
  if (user.lives === LIVES_MAX) user.regenAt = null;
}

const isExpired = (user) => user.fight && user.fight.expiresAt < now();

/** Бой для клиента. Ключ солей наружу не уходит, только сами соли, до которых уже дошла запись. */
const fightView = (fight) =>
  fight && {
    id: fight.id,
    seed: fight.seed,
    salts: saltsFor(fight.saltKey, logTicks(fight.log)),
    log: fight.log,
    configVersion: fight.configVersion,
    level: fight.level,
    player: fight.player,
    opponent: fight.opponent,
    startedAt: moscowDate(fight.startedAt),
    expiresAt: fight.expiresAt,
  };

/** На сколько версий правил сервер впереди вкладки: старая вкладка или сервер, который ещё не перезапустился. */
const serverAhead = (user) =>
  ({ outdated: 1, oldserver: -1 })[user.scenario] || 0;

function startFight(user) {
  if (!user.regenAt) user.regenAt = now() + REGEN_SEC;
  user.lives -= 1;
  user.fightSeq += 1;
  user.fight = {
    id: user.fightSeq,
    seed: Math.floor(Math.random() * 0x7fffffff) + 1,
    saltKey: randomBytes(16).toString('hex'),
    log: [],
    configVersion: CONFIG_VERSION + serverAhead(user),
    level: user.run.level,
    player: user.run.fighter,
    opponent: user.run.opponents[user.run.level - 1],
    startedAt: now(),
    expiresAt: now() + (user.ttl || LIMITS.fightTtlSec),
  };

  return user.fight;
}

const ok = (data) => ({ status: 200, body: { result: true, data } });
const fail = (code) => ({
  status: 200,
  body: { result: false, error: MESSAGES[code], code },
});
const badRequest = (message) => ({
  status: 400,
  body: { result: false, error: message, code: 'bad_request' },
});
const UNAUTHORIZED = {
  status: 401,
  body: { result: false, error: 'Игрок не найден.', code: 'unauthorized' },
};

/** Общие отказы start-run и start-fight, null — играть можно. */
function closedFor(user) {
  if (!getSeason(user.scenario)?.isRunning) return fail('season_closed');

  return null;
}

const playerView = ({ id, name }) => ({ id, name });

/** Свободный ник уходит в save, иначе отказ. */
function withName(params, self, save) {
  const name = cleanName(params.name);
  if (!name) return fail('bad_name');
  const same = (other) => nameKey(other) === nameKey(name);
  const taken =
    NAMES.some(same) ||
    [...users.values()].some((user) => user !== self && same(user.name));

  return taken ? fail('name_taken') : save(name);
}

const PLAYER = {
  'POST player': (user, params) =>
    withName(params, null, (name) => {
      const token = `mock-${flags.scenario}.${randomBytes(12).toString('hex')}`;
      const created = createUser(token, name);
      users.set(token, created);

      return ok({ token, player: playerView(created) });
    }),

  'GET player': (user) =>
    user ? ok({ player: playerView(user) }) : UNAUTHORIZED,

  'POST player/name': (user, params) =>
    user
      ? withName(params, user, (name) => {
          user.name = name;

          return ok({ player: playerView(user) });
        })
      : UNAUTHORIZED,
};

const PUBLIC = {
  'GET season': (user, params, scenario) =>
    ok({ season: getSeason(scenario), serverTime: now() }),

  'GET leaderboard': (user, params, scenario) => {
    if (['empty', 'noseason'].includes(scenario))
      return ok({ items: [], total: 0, me: null });
    const limit = Math.min(100, Number(params.limit) || 50);
    const offset = Number(params.offset) || 0;
    const rows = table(user).map((item, index) => ({
      rank: index + 1,
      ...item,
    }));

    return ok({
      items: rows.slice(offset, offset + limit),
      total: rows.length,
      me: bestView(user),
    });
  },
};

/** Общее начало step-fight и finish-fight: { refusal } — ответ готов, { fight } — бой идёт. */
function openFight(user, params) {
  if (!params.fight_id)
    return { refusal: badRequest('Нет параметра fight_id') };
  const id = Number(params.fight_id);
  const { fight } = user;
  if (user.closed.has(id)) {
    const outcome = user.closed.get(id);
    if (typeof outcome === 'string') return { refusal: fail(outcome) };
    // сохранённый ответ положен только повтору результата, кусок закрытому бою не нужен
    return {
      refusal: 'result' in params ? ok(outcome) : fail('fight_finished'),
    };
  }
  if (fight?.id !== id) return { refusal: fail('fight_not_found') };
  if (user.scenario === 'expired' || isExpired(user)) {
    loseFight(user, 'fight_expired');
    return { refusal: fail('fight_expired') };
  }
  if (fight.configVersion !== CONFIG_VERSION + serverAhead(user)) {
    refundLife(user);
    user.closed.set(id, 'config_outdated');
    user.fight = null;
    return { refusal: fail('config_outdated') };
  }

  return { fight };
}

function accept(user, fight, params, final = false) {
  const { speed } = flags;
  // сервер считает целыми секундами, а при ускорении в одну секунду влезает полбоя
  const time = speed === 1 ? now() : Date.now() / 1000;
  const res = acceptLog(fight, params, time, { final, speed });
  if (res.error)
    console.log(res.error, fight.id, {
      from: params.from,
      accepted: logTicks(fight.log),
      log: `${params.log?.length} байт`,
    });

  return res;
}

/** Сценарий trust: победу ставит сама проверка экранов, поэтому повторять бой нечем. */
function believe(fight, log, claimed) {
  const { hp: hpMax } = getFighter(fight.player);
  const won = claimed === 'win';

  return {
    data: {
      won,
      ticks: logTicks(log),
      hp: won ? hpMax : 0,
      hpMax,
      rounds: fight.level === BOSS_LEVEL ? 2 : 1,
    },
  };
}

const PRIVATE = {
  'GET state': (user) => {
    const season = getSeason(user.scenario);
    if (!season) {
      return ok({
        season,
        serverTime: now(),
        lives: null,
        run: null,
        best: null,
        activeFight: null,
      });
    }
    if (isExpired(user)) loseFight(user, 'fight_expired');

    return ok({
      season,
      serverTime: now(),
      lives: livesView(user),
      run: runView(user.run),
      best: bestView(user),
      activeFight: fightView(user.fight),
    });
  },

  'POST start-run': (user, params) => {
    if (!params.fighter) return badRequest('Нет параметра fighter');
    const refusal = closedFor(user);
    if (refusal) return refusal;
    if (!PLAYABLE.includes(params.fighter)) return fail('bad_fighter');
    if (user.run && !user.run.completed) {
      if (!Number(params.restart)) return fail('run_active');
      if (user.fight) loseFight(user);
    }
    user.run = createRun(user, params.fighter);

    return ok({ run: runView(user.run), lives: livesView(user) });
  },

  'POST start-fight': (user, params) => {
    const key = String(params.idempotency_key || '');
    if (!/^[\w-]{8,64}$/.test(key))
      return badRequest('Некорректный idempotency_key.');
    const same = user.keys.get(key);
    if (same) {
      if (user.fight?.id !== same.id) {
        const outcome = user.closed.get(same.id);
        return fail(typeof outcome === 'string' ? outcome : 'fight_finished');
      }
      if (isExpired(user)) {
        loseFight(user, 'fight_expired');
        return fail('fight_expired');
      }
      return ok({ fight: fightView(same), lives: livesView(user) });
    }

    const refusal = closedFor(user);
    if (refusal) return refusal;
    if (!user.run) return fail('run_not_found');
    if (user.run.completed) return fail('run_completed');
    if (livesView(user).count < 1) return fail('no_lives');
    if (user.fight)
      loseFight(user, isExpired(user) ? 'fight_expired' : 'fight_finished');
    const fight = startFight(user);
    user.keys.set(key, fight);

    return ok({ fight: fightView(fight), lives: livesView(user) });
  },

  'POST step-fight': (user, params) => {
    const { refusal, fight } = openFight(user, params);
    if (refusal) return refusal;

    const { error, log } = accept(user, fight, params);
    if (error) return fail(error);
    fight.log = log;
    const ticks = logTicks(log);

    return ok({ ticks, salts: saltsFor(fight.saltKey, ticks) });
  },

  'POST finish-fight': (user, params) => {
    const { refusal, fight } = openFight(user, params);
    if (refusal) return refusal;

    const { run } = user;
    const { id } = fight;
    if (!['win', 'loss'].includes(params.result)) return fail('bad_result');
    const { error, log } = accept(user, fight, params, true);
    if (error) return fail(error);
    const salts = saltsFor(fight.saltKey, logTicks(log));
    const verdict =
      user.scenario === 'trust'
        ? believe(fight, log, params.result)
        : judge(fight, salts, log, params.result);
    if (verdict.error) {
      console.log(verdict.error, id, params.result, `${logTicks(log)} тиков`);
      return fail(verdict.error);
    }
    const { data } = verdict;

    const breakdown = data.won
      ? winBreakdown({ ...data, level: fight.level })
      : NO_SCORE;
    const score = total(breakdown);
    if (data.won) {
      run.results.push({ level: fight.level, opponent: fight.opponent, score });
      run.score += score;
      run.completed = fight.level === BOSS_LEVEL;
      if (!run.completed) run.level += 1;
      refundLife(user);
      user.fight = null;
      saveBest(user);
    } else {
      loseFight(user);
    }
    const answer = structuredClone({
      fight: { id, status: data.won ? 'won' : 'lost', score, breakdown },
      run: runView(run),
      lives: livesView(user),
      best: bestView(user),
    });
    // повтор получает тот же ответ слово в слово
    user.closed.set(id, answer);
    user.fights.push({ ...fight, salts, log, claimed: data, score });

    return ok(answer);
  },
};

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString();
      resolve(Object.fromEntries(new URLSearchParams(text)));
    });
  });
}

/** Неполадки связи одного игрока вокруг обработки запроса, см. TROUBLES. */
function withTroubles(user, action, handle) {
  const { net } = user;
  const isStep = action === 'POST step-fight';
  if (isStep && Date.now() >= user.outageUntil) {
    user.steps += 1;
    if (user.steps === net.outageAt)
      user.outageUntil = Date.now() + net.outageSec * 1000;
    // другая вкладка успела раньше и прислала свой кусок
    if (user.steps === net.conflictAt && user.fight)
      user.fight.log = [...user.fight.log, [STEP_TICKS, OTHER_TAB_MASK]];
    if (user.steps === net.expireAt && user.fight)
      user.fight.expiresAt = now() - 1;
  }
  if (Date.now() < user.outageUntil) return { drop: true };

  const answer = handle();
  const isResult = action === 'POST finish-fight';
  if ((isStep || isResult) && user.lose > 0) {
    user.lose -= 1;
    return { drop: true };
  }

  return isStep && user.steps % net.loseEvery === 0 ? { drop: true } : answer;
}

function route(req, url, params) {
  if (url.pathname === '/__mock/set') {
    if (url.searchParams.has('scenario'))
      flags.scenario = url.searchParams.get('scenario');
    if (url.searchParams.has('delay'))
      flags.delay = Number(url.searchParams.get('delay'));
    if (url.searchParams.has('fail')) flags.fail = url.searchParams.get('fail');
    if (url.searchParams.has('speed'))
      flags.speed = Number(url.searchParams.get('speed'));
    if (url.searchParams.has('reset')) users.clear();
    // жизни одного игрока: token=…&lives=5, следующая через nextLife секунд
    const user = users.get(url.searchParams.get('token'));
    if (user && url.searchParams.has('lives')) {
      user.lives = Number(url.searchParams.get('lives'));
      user.regenAt =
        user.lives < LIVES_MAX
          ? now() + Number(url.searchParams.get('nextLife') || REGEN_SEC)
          : null;
    }
    // связь одного игрока: пропала на outage секунд, шаги по stepDelay мс, пропадут lose ответов
    if (user && url.searchParams.has('outage'))
      user.outageUntil =
        Date.now() + Number(url.searchParams.get('outage')) * 1000;
    if (user && url.searchParams.has('stepDelay'))
      user.net.stepDelay = Number(url.searchParams.get('stepDelay'));
    if (user && url.searchParams.has('lose'))
      user.lose = Number(url.searchParams.get('lose'));
    // срок уже идущего боя
    if (user?.fight && url.searchParams.has('expire'))
      user.fight.expiresAt = now() + Number(url.searchParams.get('expire'));
    // срок следующего боя в секундах вместо 20 минут
    if (user && url.searchParams.has('ttl'))
      user.ttl = Number(url.searchParams.get('ttl'));

    return ok(flags);
  }

  if (url.pathname === '/__mock/fights') {
    const user = users.get(url.searchParams.get('token'));
    const list = user?.fights || [];
    const fights = list.map(({ claimed, id, saltKey, ...fight }) => ({
      ...fight,
      fightId: id,
      claimed: {
        win: claimed.won,
        ticks: claimed.ticks,
        hp: claimed.hp,
        hpMax: claimed.hpMax,
        rounds: claimed.rounds,
      },
    }));

    return { status: 200, body: { format: 'darkgame-replays', fights } };
  }

  const path = url.pathname.replace(`${BASE}/`, '');
  const action = `${req.method} ${path.replace('game/', '')}`;
  const user = getUser(req);

  if (PUBLIC[action])
    return PUBLIC[action](user, params, user?.scenario || flags.scenario);
  if (user?.scenario === 'unauthorized') return UNAUTHORIZED;
  if (PLAYER[action]) return PLAYER[action](user, params);
  if (!PRIVATE[action])
    return { status: 404, body: { result: false, error: 'Нет метода' } };
  if (!user) return UNAUTHORIZED;
  // 401 посреди боя: старт проходит, а результат уже нет
  if (user.scenario === 'expiredtoken' && action === 'POST finish-fight')
    return UNAUTHORIZED;
  // первые две отправки результата падают, третья проходит
  if (
    user.scenario === 'netfail' &&
    action === 'POST finish-fight' &&
    user.failures < 2
  ) {
    user.failures += 1;
    return { drop: true };
  }

  return withTroubles(user, action, () => PRIVATE[action](user, params));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const params =
    req.method === 'POST'
      ? await readBody(req)
      : Object.fromEntries(url.searchParams);
  const isApi = url.pathname.startsWith(BASE);
  const slow =
    isApi && /^mock-slow(\.|$)/.test(req.headers['x-auth-token'] || '')
      ? 2500
      : 0;
  const stepDelay =
    (url.pathname.endsWith('/step-fight') && getUser(req)?.net.stepDelay) || 0;
  const delay = Math.max(slow, stepDelay, isApi ? flags.delay : 0);
  if (delay) {
    await new Promise((resolve) => {
      setTimeout(resolve, delay);
    });
  }

  const failed =
    isApi &&
    flags.fail &&
    (flags.fail === 'all' || url.pathname.endsWith(flags.fail));
  const { status, body, drop } = failed
    ? { drop: true }
    : route(req, url, params);
  if (args.verbose)
    console.log(req.method, url.pathname, status || 'обрыв', body?.code || '');
  if (drop) {
    req.socket.destroy();
    return;
  }

  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
});

server.listen(port, '127.0.0.1', () => {
  console.log(
    `game-mock: http://127.0.0.1:${port}${BASE}, сценарий ${flags.scenario}`,
  );
});
