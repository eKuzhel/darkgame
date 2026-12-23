/**
 * API игры, форматы в `src/game/SPEC.md`, раздел 6, и в `CONTRACT.md`.
 *
 * Ответ: `{ data }` или `{ error: { message: код, text } }`, исключений наружу нет.
 * Кроме кодов сервера бывают `network` (нет ответа, 5xx, 429) и `unauthorized` (401).
 */
import { getToken } from '@/utils/identity';

const TIMEOUT_MS = 20000;
// шаг боя ждать дольше незачем: повтор безопасен, а бой стоит
const STEP_TIMEOUT_MS = 6000;

const failure = (message, text) => ({ error: { message, text } });
const noNetwork = () =>
  failure('network', 'Нет связи с сервером. Проверь интернет и попробуй ещё раз.');

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function call(path, { method = 'GET', params = {}, timeout = TIMEOUT_MS } = {}) {
  const fields = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== undefined),
  );
  const isPost = method === 'POST';
  const token = getToken();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);

  try {
    const res = await fetch(`/api${path}${isPost ? '' : `?${fields}`}`, {
      method,
      headers: token ? { 'X-Auth-Token': token } : {},
      body: isPost ? fields : undefined,
      signal: abort.signal,
    });
    const body = parse(await res.text());

    if (res.status === 401) return failure('unauthorized', 'Сервер не узнал это устройство.');
    if (res.status >= 500 || res.status === 408 || res.status === 429) return noNetwork();
    // вместо API ответила чужая страница: вход в гостевой Wi-Fi или заглушка прокси
    if (!body) return noNetwork();
    if (res.ok && body.result) return { data: body.data || {} };

    return failure(body.code || 'unknown', body.error || 'Ошибка запроса');
  } catch {
    return noNetwork();
  } finally {
    clearTimeout(timer);
  }
}

const post = (path, params, options) => call(path, { method: 'POST', params, ...options });

export const fetchPlayer = () => call('/player');

export const createPlayer = ({ name }) => post('/player', { name });

export const renamePlayer = ({ name }) => post('/player/name', { name });

export const getGameSeason = () => call('/game/season');

export const getGameLeaderboard = ({ limit = 20, offset = 0 } = {}) =>
  call('/game/leaderboard', { params: { limit, offset } });

export const getGameState = () => call('/game/state');

export const startGameRun = ({ fighter, restart = false }) =>
  post('/game/start-run', { fighter, restart: restart ? 1 : 0 });

export const startGameFight = ({ key }) => post('/game/start-fight', { idempotency_key: key });

/** Кусок записи боя с тика from. В ответ сколько тиков принято и все известные соли. */
export const stepGameFight = ({ fightId, from, log }) =>
  post(
    '/game/step-fight',
    { fight_id: fightId, from, log: JSON.stringify(log) },
    { timeout: STEP_TIMEOUT_MS },
  );

/** log — хвост записи с тика from. Без записи — только закрыть бой, начатый по старым правилам. */
export const finishGameFight = ({ fightId, result, from = 0, log }) =>
  post('/game/finish-fight', {
    fight_id: fightId,
    result,
    from,
    log: log && JSON.stringify(log),
  });
