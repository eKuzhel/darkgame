/** HTTP-сервер игры: API `/api`, сборка из dist и `/healthz`. */
import http from 'node:http';
import { createGame } from './game.mjs';
import { clientIp, createLimits } from './limits.mjs';
import {
  createPlayer,
  findByToken,
  getPlayer,
  renamePlayer,
} from './players.mjs';
import { MESSAGES } from './rules.mjs';
import { createStatic } from './static.mjs';

const BODY_MAX_BYTES = 300 * 1024;

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    // распаковщик моделей three.js собирает wasm на ходу
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // картинки внутри .glb three.js читает как blob:
    "connect-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/** Ответ не 200: отказы по правилам игры сюда не относятся. */
class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    Object.assign(this, { status, code, headers });
  }
}

const badRequest = (message) => new HttpError(400, 'bad_request', message);
const tooMany = (seconds) =>
  new HttpError(429, 'too_many', 'Слишком много запросов. Подожди немного.', {
    'Retry-After': seconds,
  });

async function readParams(req) {
  const chunks = [];
  let size = 0;
  // лишнее дочитываем впустую: иначе nginx не успеет забрать ответ
  // eslint-disable-next-line no-restricted-syntax
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= BODY_MAX_BYTES) chunks.push(chunk);
  }
  if (size > BODY_MAX_BYTES)
    throw new HttpError(413, 'too_large', 'Слишком большой запрос.');

  return Object.fromEntries(
    new URLSearchParams(Buffer.concat(chunks).toString()),
  );
}

function need(params, name) {
  if (!params[name]) throw badRequest(`Нет параметра ${name}.`);
}

const whole = (raw, fallback) =>
  /^\d{1,9}$/.test(raw ?? '') ? Number(raw) : fallback;

const pageParams = ({ limit, offset }) => ({
  limit: Math.min(100, Math.max(1, whole(limit, 50))),
  offset: whole(offset, 0),
});

/** clock — часы в миллисекундах, в тестах свои. */
export function createApp({
  db,
  dist,
  livesMax,
  lifeRegenMin,
  playersPerHour,
  clock = Date.now,
}) {
  const game = createGame(db, { livesMax, lifeRegenMin });
  const limits = createLimits({ playersPerHour });
  const serveStatic = createStatic(dist);

  // guest — можно без входа, player тогда null
  const routes = {
    'GET /game/season': {
      guest: true,
      run: (_, params, now) => game.season(now),
    },
    'GET /game/leaderboard': {
      guest: true,
      run: (player, params) => game.leaderboard(player, pageParams(params)),
    },
    'GET /game/state': {
      run: (player, params, now) => game.state(player, now),
    },
    'POST /game/start-run': {
      check: (params) => need(params, 'fighter'),
      run: game.startRun,
    },
    'POST /game/start-fight': {
      check({ idempotency_key: key }) {
        if (!/^[\w-]{8,64}$/.test(key ?? ''))
          throw badRequest('Некорректный idempotency_key.');
      },
      run: game.startFight,
    },
    'POST /game/step-fight': {
      check: (params) => need(params, 'fight_id'),
      run: game.stepFight,
    },
    'POST /game/finish-fight': {
      check: (params) => need(params, 'fight_id'),
      run: game.finishFight,
    },
    'GET /player': { run: getPlayer },
    'POST /player/name': {
      run: (player, params) => renamePlayer(db, player, params.name),
    },
    'POST /player': {
      guest: true,
      run(_, params, now, ip) {
        if (limits.players.isFull(ip, clock()))
          throw tooMany(Math.ceil(3600 / playersPerHour));
        const answer = createPlayer(db, params.name, livesMax, now);
        // занятый или негодный ник попыткой не считаем
        if (answer.data) limits.players.add(ip, clock());

        return answer;
      },
    },
  };

  async function callApi(req, path, query) {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const route = routes[`${method} ${path}`];
    if (!route) throw new HttpError(404, 'not_found', 'Нет такого метода.');

    const ip = clientIp(req);
    if (method === 'POST') {
      if (limits.posts.isFull(ip, clock())) throw tooMany(1);
      limits.posts.add(ip, clock());
    }
    const params =
      method === 'POST'
        ? await readParams(req)
        : Object.fromEntries(new URLSearchParams(query));

    const { data, code } = db.transaction(() => {
      const player = findByToken(db, req.headers['x-auth-token']);
      if (!player && !route.guest)
        throw new HttpError(401, 'unauthorized', 'Игрок не найден.');
      route.check?.(params);

      return route.run(player, params, Math.floor(clock() / 1000), ip);
    });

    return code
      ? { result: false, error: MESSAGES[code], code }
      : { result: true, data };
  }

  function sendJson(res, status, body, headers = {}) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(text);
  }

  function sendText(res, status, text, headers = {}) {
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(text);
  }

  async function handle(req, res) {
    const [path, query = ''] = req.url.split('?', 2);
    if (path === '/api' || path.startsWith('/api/')) {
      sendJson(res, 200, await callApi(req, path.slice(4), query));
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      sendText(res, 405, 'Метод не поддерживается', { Allow: 'GET, HEAD' });
      return;
    }
    if (path === '/healthz') {
      db.get('SELECT 1');
      sendText(res, 200, 'ok');
      return;
    }
    if (!serveStatic(req, res, path)) sendText(res, 404, 'Страница не найдена');
  }

  const server = http.createServer(async (req, res) => {
    Object.entries(SECURITY_HEADERS).forEach(([name, value]) =>
      res.setHeader(name, value),
    );
    try {
      await handle(req, res);
    } catch (error) {
      // игрок закрыл вкладку, не дослав запрос
      if (res.destroyed) return;
      const known = error instanceof HttpError;
      if (!known) console.error(req.method, req.url.split('?', 1)[0], error);
      const { status, code, message, headers } = known
        ? error
        : new HttpError(500, 'server_error', 'Ошибка сервера. Попробуй позже.');
      sendJson(res, status, { result: false, error: message, code }, headers);
    }
  });
  server.requestTimeout = 30e3;

  return server;
}
