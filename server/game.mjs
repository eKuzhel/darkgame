/**
 * Турнир: забеги, бои, жизни, рейтинг. Форматы — src/game/SPEC.md, раздел 6.
 *
 * Методы возвращают { data } или отказ { code }. Каждый зовут внутри db.transaction, и отказ её
 * не откатывает: вместе с ним сохраняется, например, поражение за просроченный бой.
 * Поэтому до отказа без последствий ничего в базу не пишем. now — unix-секунды.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { BOSS_LEVEL, CONFIG_VERSION } from '../src/game/core/constants.js';
import { BOSS, PLAYABLE } from '../src/game/core/fighters.js';
import { currentLives, refundLife, spendLife } from './lives.mjs';
import { bestView, leaderboard } from './rating.mjs';
import { rulesHtml } from './rulesHtml.mjs';
import {
  LIMITS,
  NO_SCORE,
  acceptLog,
  isBetter,
  judge,
  logTicks,
  saltsFor,
  total,
  winBreakdown,
} from './rules.mjs';

const SLUGS = PLAYABLE.map((fighter) => fighter.slug);
const MOSCOW_SHIFT = 3 * 3600;

/** YYYY-MM-DD HH:MM:SS по Москве. */
export const moscowDate = (unix) =>
  new Date((unix + MOSCOW_SHIFT) * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');

function buildLadder(fighter) {
  const rivals = SLUGS.filter((slug) => slug !== fighter);
  for (let i = rivals.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [rivals[i], rivals[j]] = [rivals[j], rivals[i]];
  }

  return [...rivals, BOSS.slug];
}

const runView = (run) =>
  run && {
    id: run.id,
    fighter: run.fighter,
    level: run.level,
    score: run.score,
    losses: run.losses,
    completed: Boolean(run.completed),
    nextOpponent: run.completed
      ? null
      : JSON.parse(run.opponents)[run.level - 1],
    results: JSON.parse(run.results),
  };

/** Бой для клиента: ключ солей остаётся здесь, наружу идут только соли, до которых дошла запись. */
function fightView(fight) {
  const log = JSON.parse(fight.log);

  return {
    id: fight.id,
    seed: fight.seed,
    salts: saltsFor(fight.salt_key, logTicks(log)),
    log,
    configVersion: fight.config_version,
    level: fight.level,
    player: fight.fighter,
    opponent: fight.opponent,
    startedAt: moscowDate(fight.started_at),
    expiresAt: fight.expires_at,
  };
}

export function createGame(db, { livesMax, lifeRegenMin }) {
  const rules = { livesMax, regenSec: lifeRegenMin * 60 };
  const season = {
    slug: 'legends',
    title: 'Турнир легенд',
    dateStart: null,
    dateEnd: null,
    isStarted: true,
    isFinished: false,
    isRunning: true,
    livesMax,
    lifeRegenMin,
    rulesHtml: rulesHtml({ livesMax, lifeRegenMin }),
    prizesHtml: null,
  };

  const findPlayer = (id) => db.get('SELECT * FROM player WHERE id = ?', id);
  const findRun = (id) => db.get('SELECT * FROM run WHERE id = ?', id);
  const lastRun = (player) =>
    db.get(
      'SELECT * FROM run WHERE player_id = ? ORDER BY id DESC LIMIT 1',
      player.id,
    ) || null;
  const openFight = (player) =>
    db.get(
      'SELECT * FROM fight WHERE player_id = ? AND closed IS NULL',
      player.id,
    ) || null;

  function livesView(playerId, now) {
    const { count, at } = currentLives(findPlayer(playerId), rules, now);

    return {
      count,
      max: livesMax,
      nextLifeAt: at === null ? null : at + rules.regenSec,
      regenSec: rules.regenSec,
    };
  }

  const saveLives = (playerId, { count, at }) =>
    db.run(
      'UPDATE player SET lives = ?, lives_at = ? WHERE id = ?',
      count,
      at,
      playerId,
    );

  const returnLife = (playerId, now) =>
    saveLives(
      playerId,
      refundLife(currentLives(findPlayer(playerId), rules, now), rules),
    );

  const closeFight = (fight, code, now) =>
    db.run(
      'UPDATE fight SET closed = ?, closed_at = ? WHERE id = ?',
      code,
      now,
      fight.id,
    );

  function loseFight(fight, code, now) {
    closeFight(fight, code, now);
    db.run('UPDATE run SET losses = losses + 1 WHERE id = ?', fight.run_id);
  }

  /** Закрывает бой, который продолжать уже нельзя. Код отказа или null — бой идёт. */
  function closeStale(fight, now) {
    if (fight.expires_at < now) {
      loseFight(fight, 'fight_expired', now);
      return 'fight_expired';
    }
    if (fight.config_version !== CONFIG_VERSION) {
      // игра обновилась посреди боя, игрок не виноват
      closeFight(fight, 'config_outdated', now);
      returnLife(fight.player_id, now);
      return 'config_outdated';
    }

    return null;
  }

  /** Бой, который ещё можно продолжить; негодный по дороге закрывается. */
  function liveFight(player, now) {
    const fight = openFight(player);

    return fight && !closeStale(fight, now) ? fight : null;
  }

  /** Общее начало step-fight и finish-fight: { fight } или готовый ответ { answer }. */
  function findFight(player, params, now) {
    const id = /^\d{1,15}$/.test(params.fight_id) ? Number(params.fight_id) : 0;
    const fight = db.get(
      'SELECT * FROM fight WHERE id = ? AND player_id = ?',
      id,
      player.id,
    );
    if (!fight) return { answer: { code: 'fight_not_found' } };
    if (fight.closed) {
      // сохранённый ответ положен только повтору результата, кусок закрытому бою не нужен
      const saved = 'result' in params && fight.response;

      return {
        answer: saved ? { data: JSON.parse(saved) } : { code: fight.closed },
      };
    }
    const code = closeStale(fight, now);

    return code ? { answer: { code } } : { fight };
  }

  const accept = (fight, params, now, options) =>
    acceptLog(
      {
        level: fight.level,
        startedAt: fight.started_at,
        log: JSON.parse(fight.log),
      },
      params,
      now,
      options,
    );

  const saveLog = (fight, log) =>
    db.run(
      'UPDATE fight SET log = ? WHERE id = ?',
      JSON.stringify(log),
      fight.id,
    );

  function winFight(fight, score, now) {
    const run = findRun(fight.run_id);
    const completed = fight.level === BOSS_LEVEL;
    const results = [
      ...JSON.parse(run.results),
      { level: fight.level, opponent: fight.opponent, score },
    ];
    db.run(
      'UPDATE run SET level = ?, score = ?, completed = ?, results = ? WHERE id = ?',
      completed ? BOSS_LEVEL : fight.level + 1,
      run.score + score,
      Number(completed),
      JSON.stringify(results),
      run.id,
    );
    closeFight(fight, 'fight_finished', now);
    returnLife(fight.player_id, now);

    const next = findRun(run.id);
    const player = findPlayer(fight.player_id);
    const best = { score: player.best_score, losses: player.best_losses };
    if (!isBetter(next, best)) return;
    db.run(
      `UPDATE player SET best_score = ?, best_losses = ?, best_at = ?, best_level = ?,
       best_completed = ?, best_fighter = ? WHERE id = ?`,
      next.score,
      next.losses,
      now,
      next.level,
      next.completed,
      next.fighter,
      player.id,
    );
  }

  return {
    season: (now) => ({ data: { season, serverTime: now } }),

    leaderboard: (player, params) => ({
      data: leaderboard(db, player, params),
    }),

    state(player, now) {
      const fight = liveFight(player, now);

      return {
        data: {
          season,
          serverTime: now,
          lives: livesView(player.id, now),
          run: runView(lastRun(player)),
          best: bestView(db, player),
          activeFight: fight && fightView(fight),
        },
      };
    },

    startRun(player, params, now) {
      if (!SLUGS.includes(params.fighter)) return { code: 'bad_fighter' };
      const old = lastRun(player);
      if (old && !old.completed) {
        if (params.restart !== '1') return { code: 'run_active' };
        const fight = liveFight(player, now);
        if (fight) loseFight(fight, 'fight_finished', now);
      }
      db.run(
        'INSERT INTO run (player_id, fighter, opponents, created_at) VALUES (?, ?, ?, ?)',
        player.id,
        params.fighter,
        JSON.stringify(buildLadder(params.fighter)),
        now,
      );

      return {
        data: {
          run: runView(lastRun(player)),
          lives: livesView(player.id, now),
        },
      };
    },

    /** Списывает жизнь и выдаёт бой. Повтор с тем же ключом отдаёт тот же бой бесплатно. */
    startFight(player, params, now) {
      const key = params.idempotency_key;
      const same = db.get(
        'SELECT * FROM fight WHERE player_id = ? AND idempotency_key = ?',
        player.id,
        key,
      );
      if (same) {
        const code = same.closed || closeStale(same, now);
        if (code) return { code };

        return {
          data: { fight: fightView(same), lives: livesView(player.id, now) },
        };
      }

      const run = lastRun(player);
      if (!run) return { code: 'run_not_found' };
      if (run.completed) return { code: 'run_completed' };
      const unfinished = liveFight(player, now);
      const lives = currentLives(findPlayer(player.id), rules, now);
      // без жизней новый бой не начать, поэтому и старый не сгорает
      if (lives.count < 1) return { code: 'no_lives' };
      if (unfinished) loseFight(unfinished, 'fight_finished', now);

      saveLives(player.id, spendLife(lives, now));
      const { lastInsertRowid } = db.run(
        `INSERT INTO fight (player_id, run_id, idempotency_key, config_version, level, fighter,
         opponent, seed, salt_key, started_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        player.id,
        run.id,
        key,
        CONFIG_VERSION,
        run.level,
        run.fighter,
        JSON.parse(run.opponents)[run.level - 1],
        randomInt(1, 2 ** 31),
        randomBytes(16).toString('hex'),
        now,
        now + LIMITS.fightTtlSec,
      );

      return {
        data: {
          fight: fightView(
            db.get('SELECT * FROM fight WHERE id = ?', lastInsertRowid),
          ),
          lives: livesView(player.id, now),
        },
      };
    },

    stepFight(player, params, now) {
      const { answer, fight } = findFight(player, params, now);
      if (answer) return answer;
      const { error, log } = accept(fight, params, now);
      if (error) return { code: error };
      saveLog(fight, log);
      const ticks = logTicks(log);

      return { data: { ticks, salts: saltsFor(fight.salt_key, ticks) } };
    },

    finishFight(player, params, now) {
      const { answer, fight } = findFight(player, params, now);
      if (answer) return answer;
      if (!['win', 'loss'].includes(params.result))
        return { code: 'bad_result' };
      const { error, log } = accept(fight, params, now, { final: true });
      if (error) return { code: error };
      const verdict = judge(
        {
          seed: fight.seed,
          player: fight.fighter,
          opponent: fight.opponent,
          level: fight.level,
        },
        saltsFor(fight.salt_key, logTicks(log)),
        log,
        params.result,
      );
      if (verdict.error) {
        // честный клиент сюда не попадает: либо подделка, либо у вкладки другое ядро боя
        console.warn(
          `Бой ${fight.id}: повтор не подтвердил «${params.result}» на тике ${logTicks(log)}`,
        );
        return { code: verdict.error };
      }

      const { won } = verdict.data;
      const breakdown = won
        ? winBreakdown({ ...verdict.data, level: fight.level })
        : NO_SCORE;
      const score = total(breakdown);
      saveLog(fight, log);
      if (won) winFight(fight, score, now);
      else loseFight(fight, 'fight_finished', now);

      const data = {
        fight: {
          id: fight.id,
          status: won ? 'won' : 'lost',
          score,
          breakdown,
        },
        run: runView(findRun(fight.run_id)),
        lives: livesView(player.id, now),
        best: bestView(db, findPlayer(player.id)),
      };
      db.run(
        'UPDATE fight SET response = ? WHERE id = ?',
        JSON.stringify(data),
        fight.id,
      );

      return { data };
    },
  };
}
