/* eslint-disable no-param-reassign, no-bitwise */
/**
 * Игроки-скрипты для проверки баланса. Нарочно не используют код ИИ, чтобы баланс не мерился об самого себя.
 *
 * masher, rusher — долбят «Удар» вслепую.
 * casual, good, expert — модели людей. Чего они не умеют, хотя скрипту это было бы легко:
 *  - видеть сразу: каждое событие доходит со своей задержкой (see — среднее и разброс в тиках),
 *    своё тело чувствуется чуть быстрее (own): звук, вспышка, стоп-кадр;
 *  - нажимать сразу: между решением и ядром ещё 2–3 тика экрана и касания;
 *  - нажимать точно: длительность каждого шага плывёт, палец иногда мажет мимо кнопки;
 *  - смотреть не отрываясь: внимание временами уходит, и всё увиденное копится до конца паузы.
 * Зато они учатся по ходу боя: запоминают, сколько длится замах каждого удара и что идёт следом,
 * и жмут по счёту, а не по факту. Начало замаха человек оценивает по своей средней задержке,
 * поэтому разброс зрения честно превращается в ошибку ритма.
 */
import { INPUT, UNIT } from '../../src/game/core/constants.js';
import { MOVES } from '../../src/game/core/config.js';
import { chance, randInt, seedRng } from '../../src/game/core/rng.js';

const { LEFT, RIGHT, UP, ATTACK, BLOCK, SPECIAL } = INPUT;
const HURT = { hit: 1, hitHeavy: 1, stagger: 1, launch: 1 };
const FELT = { ...HURT, blockHit: 1, parry: 1 };
const OWN_ATTACK = {
  light1: 1,
  light2: 1,
  light3: 1,
  heavy: 1,
  air: 1,
  special: 1,
  special2: 1,
};
/** Дольше среднего зрения, но не дольше двух секунд боя. */
const MEMORY = 90;

/** Стоит и долбит «Удар», больше ничего не делает. */
export function masher(seed) {
  const p = { rng: seedRng(seed) };
  let mask = 0;
  let left = 0;
  return () => {
    if (left <= 0) {
      mask = mask ? 0 : ATTACK;
      left = mask ? randInt(p, 2, 4) : randInt(p, 3, 6);
    }
    left -= 1;
    return mask;
  };
}

/** То же, но ещё и идёт вперёд. */
export function rusher(seed) {
  const mash = masher(seed);
  return (state) => {
    const [me, foe] = state.fighters;
    return mash() | (foe.x - me.x > 95 * UNIT ? RIGHT : 0);
  };
}

/**
 * see, own — задержка восприятия [среднее, разброс], input — задержка экрана и касания.
 * lapse — отвлечения: раз во сколько тиков в среднем и на сколько.
 * timing — разброс каждого шага, count — ошибка счёта в процентах от длины паузы, fumble — палец мимо, %.
 * defend — отвечает ли на увиденный замах, rhythm — жмёт ли по счёту, а не сразу,
 * follow — закрывается ли, когда серия по опыту продолжится, retry — пробует ли отбить её середину.
 * turn — знает ли, что после своей серии в блок очередь соперника, punish — пользуется ли раскрытием,
 * confirm — меняет ли конец серии по тому, попал ли первый удар, special — как быстро вспоминает о приёме.
 * near — веса вблизи: удары, тяжёлый, ожидание замаха, блок наугад, отход.
 */
export const SKILLS = {
  casual: {
    see: [18, 5],
    own: [15, 4],
    input: [2, 3],
    lapse: { every: 420, len: [20, 50] },
    timing: 2,
    count: 25,
    fumble: 6,
    defend: 55,
    rhythm: 15,
    follow: 40,
    retry: 0,
    turn: 25,
    punish: 40,
    confirm: 0,
    special: 30,
    jump: 12,
    near: { light: 44, heavy: 16, wait: 14, block: 16, back: 10 },
  },
  good: {
    see: [14, 3],
    own: [12, 2],
    input: [2, 3],
    lapse: { every: 800, len: [15, 35] },
    timing: 1,
    count: 17,
    fumble: 3,
    defend: 82,
    rhythm: 70,
    follow: 75,
    retry: 15,
    turn: 65,
    punish: 75,
    confirm: 50,
    special: 55,
    jump: 6,
    near: { light: 30, heavy: 8, wait: 40, block: 12, back: 10 },
  },
  expert: {
    see: [11, 2],
    own: [10, 2],
    input: [2, 3],
    lapse: { every: 1500, len: [10, 25] },
    timing: 1,
    count: 12,
    fumble: 1,
    defend: 94,
    rhythm: 95,
    follow: 92,
    retry: 35,
    turn: 88,
    punish: 92,
    confirm: 85,
    special: 75,
    jump: 3,
    near: { light: 26, heavy: 6, wait: 50, block: 8, back: 10 },
  },
};

/** Почти нормальное распределение из четырёх бросков, целое. Быстрее 8 тиков не видит никто. */
function bell(p, [mean, sd]) {
  let sum = 0;
  for (let i = 0; i < 4; i += 1) sum += randInt(p, -100, 100);
  return Math.round(mean + (sum * sd) / 116);
}
const lag = (p, range) => Math.max(8, bell(p, range));

/** Серия лёгких, heavy — последнее нажатие удержать. */
const string = (n, heavy) => {
  const steps = [];
  for (let i = 0; i < n; i += 1)
    if (heavy && i === n - 1) steps.push([ATTACK, 26]);
    else steps.push([ATTACK, 3], [0, 6]);
  return steps;
};

export function human(skill) {
  return (seed) => {
    const p = {
      rng: seedRng(seed),
      now: 0,
      queue: [],
      inbox: [], // события, которые ещё не дошли до сознания
      frames: [], // что было на экране
      awayTill: 0,
      foeSerial: -1,
      foeSwing: -1,
      mySerial: -1,
      windups: {}, // удар → сколько тиков от начала замаха до касания, по опыту этого боя
      follows: {}, // удар → [сколько раз видел, сколько раз за ним пришёл следующий]
      lastBlocked: null,
      attacking: null,
      hurt: 0,
    };
    // задержки берутся из своего потока: иначе решения менялись бы ещё до того, как событие увидено
    const eyes = { rng: seedRng(seed + 7919) };
    const delay = randInt(p, skill.input[0], skill.input[1]);
    const pipe = new Array(delay).fill(0);

    /** Шаги плана с человеческой неточностью; пустой шаг короче тика не бывает. */
    const say = (...steps) => {
      p.queue = steps.map(([mask, ticks, exact]) => {
        let m = mask;
        if (
          typeof m === 'number' &&
          m & (ATTACK | BLOCK | SPECIAL) &&
          chance(p, skill.fumble)
        )
          m = chance(p, 50) ? 0 : ATTACK;
        const wobble = exact ? 0 : bell(p, [0, skill.timing]);
        return [m, Math.max(1, ticks + wobble)];
      });
    };
    const guard = (hold, wait = 0) => {
      if (wait > 0) say([0, wait, true], [BLOCK, hold]);
      else say([BLOCK, hold]);
    };

    const notice = (ev, range) => {
      const last = p.inbox[p.inbox.length - 1];
      ev.at = Math.max(p.now + lag(eyes, range), last ? last.at : 0);
      p.inbox.push(ev);
    };

    /** Глаза и руки: сравнивает кадры и ставит события в очередь с задержкой. */
    const sense = (state) => {
      const [me, foe] = state.fighters;
      p.frames.push({
        gap: Math.trunc((foe.x - me.x) / UNIT),
        action: foe.action,
      });
      if (p.frames.length > MEMORY) p.frames.shift();
      if (foe.serial !== p.foeSerial) {
        p.foeSerial = foe.serial;
        notice(
          { who: 'foe', action: foe.action, move: foe.move, start: p.now },
          skill.see,
        );
        p.swingStart = p.now;
      }
      if (
        OWN_ATTACK[foe.action] &&
        foe.actionTick === (MOVES[foe.action]?.startup ?? 16)
      ) {
        if (p.foeSwing !== foe.serial) {
          p.foeSwing = foe.serial;
          notice(
            { who: 'swing', action: foe.action, took: p.now - p.swingStart },
            skill.see,
          );
        }
      }
      if (me.serial !== p.mySerial) {
        p.mySerial = me.serial;
        if (FELT[me.action])
          notice({ who: 'me', action: me.action, by: foe.move }, skill.own);
      }
    };

    const ready = (me) => me.energy >= 100 && me.cooldown === 0;
    const usable = (me, gap) => {
      const [spec] = me.specials;
      return ready(me) && gap >= spec.reach[0] && gap <= spec.reach[1];
    };

    /** Соперник раскрыт. long — надолго: после отбива или пробитого блока. */
    const punish = (me, gap, long) => {
      const [{ kind }] = me.specials;
      const quick = kind !== 'strike' && kind !== 'trap';
      if (long && quick && usable(me, gap) && chance(p, skill.special)) {
        say([SPECIAL, 3], [0, 6]);
        return;
      }
      const steps = long ? string(2, true) : string(3, false);
      if (gap > 105)
        steps.unshift([RIGHT, Math.min(12, 3 + Math.trunc((gap - 100) / 3))]);
      say(...steps);
      p.attacking = { first: true };
    };

    const seenGap = () => {
      const i = p.frames.length - 1 - skill.see[0];
      return p.frames[Math.max(0, i)];
    };

    const willFollow = (move) => {
      const seen = p.follows[move];
      // пока опыта нет, про серию из двух-трёх ударов знает каждый
      if (!seen || seen[0] < 2) return move === 'light1' || move === 'light2';
      return seen[1] * 2 >= seen[0];
    };

    const onSwing = (ev, me, gap) => {
      const special = ev.action === 'special' || ev.action === 'special2';
      if (ev.action === 'air') {
        if (chance(p, skill.defend)) guard(26);
        return;
      }
      if (!special && gap > 175) return;
      const mine = OWN_ATTACK[me.action] === 1;
      if (!chance(p, mine ? skill.defend >> 1 : skill.defend)) return;
      if (special && gap > 210 && chance(p, 40)) {
        say([LEFT, 24]);
        return;
      }
      const took = p.windups[ev.action];
      let wait = 0;
      if (took && chance(p, skill.rhythm)) {
        // начало замаха — по своей привычной задержке, палец — с поправкой на экран
        const contact = ev.at - skill.see[0] + took;
        wait = contact - 4 - delay - p.now;
        wait = Math.round(wait + bell(p, [0, 1 + (took * skill.count) / 200]));
      }
      guard(special ? 40 : 24, Math.max(0, wait));
    };

    const onFoe = (ev, me, gap) => {
      if (OWN_ATTACK[ev.action]) {
        if (p.lastBlocked) {
          // то, что пришло сразу за принятым ударом, и есть продолжение серии
          if (ev.start - p.lastBlocked.at < 34) {
            const seen = p.follows[p.lastBlocked.move];
            if (seen) seen[1] += 1;
          }
          p.lastBlocked = null;
        }
        onSwing(ev, me, gap);
        return;
      }
      if (ev.action === 'jump' && gap < 230) {
        if (chance(p, skill.defend)) guard(30, randInt(p, 4, 12));
        return;
      }
      if (ev.action === 'stagger') {
        if (gap < 150 && chance(p, skill.punish)) punish(me, gap, true);
        return;
      }
      if (!p.attacking) return;
      if (HURT[ev.action]) {
        if (p.attacking.first && chance(p, skill.confirm)) {
          // попал: дожимает тяжёлым и спецприёмом
          if (ready(me)) say([ATTACK, 22], [SPECIAL, 4], [0, 6]);
          else say([ATTACK, 24], [0, 8]);
          p.attacking.first = false;
        }
      } else if (ev.action === 'blockHit' || ev.action === 'parry') {
        p.attacking = null;
        if (chance(p, skill.turn)) guard(ev.action === 'parry' ? 34 : 24);
      }
    };

    const onMe = (ev, me, gap) => {
      if (HURT[ev.action]) {
        p.attacking = null;
        if (p.hurt) return;
        p.hurt = 1;
        const long = ev.action === 'launch' || ev.action === 'stagger';
        if (chance(p, skill.follow))
          guard(randInt(p, 18, 34) + (long ? 30 : 0));
        else if (chance(p, 50)) say(...string(3, false));
        else say([0, randInt(p, 8, 24)]);
        return;
      }
      p.hurt = 0;
      if (ev.action === 'parry') {
        p.lastBlocked = null;
        if (chance(p, skill.punish)) punish(me, gap, true);
        return;
      }
      // удар принят в блок
      const move = ev.by || 'light1';
      p.follows[move] = p.follows[move] || [0, 0];
      p.follows[move][0] += 1;
      p.lastBlocked = { move, at: p.now };
      if (willFollow(move) && chance(p, skill.follow)) {
        if (chance(p, skill.retry)) say([0, 5], [BLOCK, 24]);
        else guard(26);
      } else if (chance(p, skill.punish)) punish(me, gap, false);
      else guard(16);
    };

    const neutral = (me, view) => {
      const { gap, action } = view;
      p.hurt = 0;
      p.attacking = null;
      if (usable(me, gap) && chance(p, skill.special >> 1)) {
        say([SPECIAL, 3], [0, 8]);
        return;
      }
      if (action === 'down' || action === 'getup') {
        say([gap > 130 ? RIGHT : 0, randInt(p, 6, 14)]);
        return;
      }
      if (gap > 118) {
        if (chance(p, skill.jump) && gap < 230)
          say([UP | RIGHT, 4], [0, 16], [ATTACK, 3]);
        else if (chance(p, 68))
          say([RIGHT, Math.min(randInt(p, 8, 26), Math.trunc(gap / 8))]);
        else say([0, randInt(p, 8, 22)]);
        return;
      }
      const w = skill.near;
      let roll = randInt(
        p,
        0,
        w.light + w.heavy + w.wait + w.block + w.back - 1,
      );
      roll -= w.light;
      if (roll < 0) {
        say(...string(randInt(p, 1, 3), false), [0, randInt(p, 3, 12)]);
        p.attacking = { first: true };
        return;
      }
      roll -= w.heavy;
      if (roll < 0) {
        say(...string(randInt(p, 1, 2), true), [0, randInt(p, 4, 14)]);
        p.attacking = { first: true };
        return;
      }
      roll -= w.wait;
      if (roll < 0) {
        say([0, randInt(p, 8, 22)]);
        return;
      }
      roll -= w.block;
      if (roll < 0) guard(randInt(p, 12, 34));
      else say([LEFT, randInt(p, 8, 20)]);
    };

    const think = (state) => {
      const [me] = state.fighters;
      if (p.now >= p.awayTill && randInt(p, 1, skill.lapse.every) === 1)
        p.awayTill = p.now + randInt(p, skill.lapse.len[0], skill.lapse.len[1]);
      const away = p.now < p.awayTill;
      const view = seenGap();
      while (!away && p.inbox.length && p.inbox[0].at <= p.now) {
        const ev = p.inbox.shift();
        if (ev.who === 'me') onMe(ev, me, view.gap);
        else if (ev.who === 'foe') onFoe(ev, me, view.gap);
        else {
          const old = p.windups[ev.action];
          const took = ev.took + bell(p, [0, 1]);
          p.windups[ev.action] = old ? (old * 2 + took) / 3 : took;
        }
      }
      if (!p.queue.length && !away) neutral(me, view);
      const head = p.queue[0];
      if (!head) return 0;
      head[1] -= 1;
      if (head[1] <= 0) p.queue.shift();
      return head[0];
    };

    return (state) => {
      if (state.phase !== 'fight') {
        p.queue = [];
        p.inbox = [];
        p.awayTill = 0;
        pipe.fill(0);
        return 0;
      }
      p.now += 1;
      sense(state);
      pipe.push(think(state));
      return pipe.shift();
    };
  };
}

export const casual = human(SKILLS.casual);
export const good = human(SKILLS.good);
export const expert = human(SKILLS.expert);

export const PLAYERS = { masher, rusher, casual, good, expert };
/** Прежнее имя сильного скрипта: им управляет автопроверка в браузере. */
Object.defineProperty(PLAYERS, 'parryist', { value: expert });
