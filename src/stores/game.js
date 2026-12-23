import { acceptHMRUpdate, defineStore } from 'pinia';
import {
  finishGameFight,
  getGameLeaderboard,
  getGameSeason,
  getGameState,
  startGameFight,
  startGameRun,
} from '@/api/game';
import { usePlayerStore } from '@/stores/player';
import { getPlayer } from '@/utils/identity';
import { CONFIG_VERSION } from '@/game/core/constants';
import {
  canReturnToFight,
  dropResult,
  getSavedResults,
  saveResult,
} from '@/views/game/savedFights';

const FIRST_PAGE = 10;
const PAGE_SIZE = 20;
const RETRY_MS = [1500, 4000];
const TOO_FAST_MS = 3000;
// результат остаётся на устройстве только при этих ошибках, остальные окончательные
const RETRYABLE = ['network', 'unauthorized'];

// почему сервер не взял шаг боя или результат: итога у этой вкладки уже не будет
const REFUSALS = {
  fight_expired: 'На бой даётся 20 минут, они вышли. Засчитано поражение.',
  fight_finished:
    'Бой уже закрыт поражением: следующий начат в другой вкладке или на другом устройстве.',
  step_conflict: 'Этот бой уже идёт в другой вкладке или на другом устройстве.',
  config_outdated: 'Вышла новая версия игры, этот бой не считается. Жизнь вернулась.',
};

export const refusalText = (error) =>
  REFUSALS[error?.message] || error?.text || 'Сервер не принял результат.';

const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

// бой по старым правилам, который сервер закрывать отказался: он сам ещё не обновился
let keptFightId = null;

/** Правила боя на сервере и в этой вкладке расходятся на время выкладки. null — играть можно. */
function versionError(fight) {
  if (!fight || fight.configVersion === CONFIG_VERSION) return null;
  if (fight.configVersion > CONFIG_VERSION) return { message: 'config_outdated' };

  return {
    message: 'server_outdated',
    text: 'Игра обновляется. Попробуй через пару минут, новая жизнь за этот бой не спишется.',
  };
}

const createKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

export const useGameStore = defineStore('game', {
  state: () => ({
    season: null,
    // разница часов сервера и устройства, секунды
    clockShift: 0,
    lives: null,
    run: null,
    best: null,
    activeFight: null,
    rows: [],
    total: 0,
    rowsPending: false,
    // ключ неподтверждённого старта: повтор после обрыва не спишет вторую жизнь
    startKey: '',
  }),

  getters: {
    isRunning: (state) => Boolean(state.season?.isRunning),
    hasRun: (state) => Boolean(state.run && !state.run.completed),
    livesCount: (state) => state.lives?.count || 0,
  },

  actions: {
    serverNow() {
      return Date.now() / 1000 + this.clockShift;
    },

    applySeason({ season, serverTime }) {
      this.season = season || null;
      if (serverTime) this.clockShift = serverTime - Date.now() / 1000;
    },

    async loadSeason() {
      const res = await getGameSeason();
      if (res.data) this.applySeason(res.data);

      return res;
    },

    /** Новый ник — новый игрок: забег и жизни прежнего к нему не относятся. */
    forgetPlayer() {
      this.lives = null;
      this.run = null;
      this.best = null;
      this.activeFight = null;
      this.startKey = '';
    },

    async loadState() {
      const res = await getGameState();
      const code = res.error?.message;
      if (res.data || code === 'unauthorized') usePlayerStore().isLost = Boolean(code);
      if (res.data) {
        this.applySeason(res.data);
        this.lives = res.data.lives || null;
        this.run = res.data.run || null;
        this.best = res.data.best || null;
        this.activeFight = res.data.activeFight || null;
        // старт дошёл, потерялся только ответ: ключ отработал, следующему бою нужен новый
        if (this.activeFight) this.startKey = '';
        if (await this.voidOldFight()) return this.loadState();
      }

      return res;
    },

    /**
     * Бой начат до обновления правил, доиграть его нельзя. Сервер закрывает такой бой без поражения
     * и возвращает жизнь, когда по нему приходит результат, поэтому отправляем пустой.
     */
    async voidOldFight() {
      const fight = this.activeFight;
      if (!fight || fight.configVersion >= CONFIG_VERSION || fight.id === keptFightId) return false;
      const { error } = await finishGameFight({ fightId: fight.id });
      if (RETRYABLE.includes(error?.message)) return false;
      keptFightId = fight.id;

      return true;
    },

    async loadLeaderboard({ more = false } = {}) {
      if (this.rowsPending) return null;
      this.rowsPending = true;
      const offset = more ? this.rows.length : 0;
      const res = await getGameLeaderboard({
        limit: more ? PAGE_SIZE : FIRST_PAGE,
        offset,
      });
      this.rowsPending = false;
      if (res.data) {
        const items = res.data.items || [];
        const known = new Set(more ? this.rows.map((row) => row.rank) : []);
        const fresh = items.filter((row) => !known.has(row.rank));
        this.rows = more ? [...this.rows, ...fresh] : items;
        this.total = res.data.total || 0;
        if (res.data.me) this.best = res.data.me;
      }

      return res;
    },

    async startRun(fighter, restart = false) {
      const res = await startGameRun({ fighter, restart });
      if (res.data) {
        this.run = res.data.run;
        this.lives = res.data.lives || this.lives;
        this.activeFight = null;
        this.startKey = '';
      }

      return res;
    },

    /** Прерванный бой, в который ещё можно вернуться, не тратя жизнь. */
    returnableFight() {
      const fight = this.activeFight;
      if (!fight || fight.expiresAt - this.serverNow() < 90) return null;
      if (fight.configVersion < CONFIG_VERSION) return null;

      return canReturnToFight(fight.id) ? fight : null;
    },

    async startFight() {
      // несохранённый на сервере результат новый старт превратил бы в поражение
      const { stuck, refused } = await this.sendSavedResults();
      if (stuck) return { error: stuck };
      if (refused) return { error: { message: 'result_refused', text: refusalText(refused) } };

      const isReturn = Boolean(this.returnableFight());
      if (isReturn) {
        // продолжать можно только со свежей записи: сервер мог принять больше, чем знает страница
        const { error } = await this.loadState();
        if (error) return { error };
      }

      const conflict = versionError(this.activeFight);
      if (conflict) return { error: conflict };

      const fight = this.returnableFight();
      if (fight) return { data: { fight, lives: this.lives } };
      if (isReturn) {
        // новый бой стоит жизни, а игрок просил старый
        const text = 'Прошлый бой уже закрыт, вернуться в него нельзя.';
        return { error: { message: 'result_refused', text } };
      }

      if (!this.startKey) this.startKey = createKey();
      const res = await startGameFight({ key: this.startKey });
      if (res.error?.message !== 'network') this.startKey = '';
      if (res.data) {
        this.activeFight = res.data.fight;
        this.lives = res.data.lives || this.lives;
        const error = versionError(res.data.fight);
        if (error) return { error };
      }

      return res;
    },

    applyFinish(data) {
      this.run = data.run || this.run;
      this.lives = data.lives || this.lives;
      this.best = data.best || this.best;
      this.activeFight = null;
    },

    /** Сохраняет результат на устройстве и отправляет. Удаляет копию только после ответа сервера. */
    async finishFight(fight, outcome) {
      const record = {
        fightId: fight.id,
        playerId: getPlayer()?.id,
        level: fight.level,
        outcome,
      };
      saveResult(record);

      return this.sendResult(record);
    },

    async sendResult(record, retries = RETRY_MS) {
      const res = await finishGameFight({ fightId: record.fightId, ...record.outcome });
      const code = res.error?.message;

      if (code === 'network' && retries.length) {
        await wait(retries[0]);
        return this.sendResult(record, retries.slice(1));
      }
      if (code === 'too_fast' && !record.waited) {
        await wait(TOO_FAST_MS);
        return this.sendResult({ ...record, waited: true }, retries);
      }
      if (RETRYABLE.includes(code)) return res;

      dropResult(record.fightId);
      if (res.data) {
        this.applyFinish(res.data);
        return res;
      }

      // бой закрыт без этого результата: узнаём, что с забегом и жизнями
      await this.loadState();

      return res;
    },

    /**
     * Отправляет всё, что осталось с прошлых боёв. stuck — ошибка, из-за которой осталось что-то ещё,
     * refused — отказ принять победу: о нём игроку надо сказать.
     */
    async sendSavedResults() {
      const records = getSavedResults(getPlayer()?.id);
      let sent = 0;
      let stuck = null;
      let refused = null;

      for (let i = 0; i < records.length && !stuck; i += 1) {
        // по порядку: следующий бой не может закрыться раньше предыдущего
        // eslint-disable-next-line no-await-in-loop
        const { error } = await this.sendResult(records[i], []);
        if (!error) sent += 1;
        else if (RETRYABLE.includes(error.message)) stuck = error;
        else if (records[i].outcome.result === 'win') refused = error;
      }

      return { sent, stuck, refused };
    },
  },
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGameStore, import.meta.hot));
}

export default useGameStore;
