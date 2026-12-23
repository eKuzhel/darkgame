/**
 * Память браузера о боях. Результат сохраняется до отправки, чтобы обрыв сети, 401 или
 * закрытая вкладка его не съели: в нём хвост записи с последнего подтверждённого тика, остальное
 * у сервера уже есть. Заметка о текущем бое решает, можно ли в него вернуться.
 */
import { getJson, getKeys, removeItem, setJson } from '@/utils/storage';

const RESULT_PREFIX = 'game-legends:result:';
const NOTE_KEY = 'game-legends:fight';
const KEEP_MS = 3 * 24 * 3600e3;
// вернуться в прерванный бой можно один раз: непринятый конец записи при этом переигрывается
const MAX_ATTEMPTS = 2;

export function saveResult(record) {
  setJson(`${RESULT_PREFIX}${record.fightId}`, { ...record, savedAt: Date.now() });
}

export function dropResult(fightId) {
  removeItem(`${RESULT_PREFIX}${fightId}`);
}

/** Неотправленные результаты этого игрока; протухшие удаляем, чужие не трогаем. */
export function getSavedResults(playerId) {
  return getKeys()
    .filter((key) => key.startsWith(RESULT_PREFIX))
    .map((key) => {
      const record = getJson(key);
      if (!record || Date.now() - record.savedAt > KEEP_MS) {
        removeItem(key);
        return null;
      }

      return record;
    })
    .filter((record) => record?.playerId === playerId)
    .sort((a, b) => a.savedAt - b.savedAt);
}

export const hasSavedResults = () => getKeys().some((key) => key.startsWith(RESULT_PREFIX));

/** Игрок начал заново: бои прежнего сервер от него не примет. */
export function forgetFights() {
  getKeys()
    .filter((key) => key.startsWith(RESULT_PREFIX))
    .forEach(removeItem);
  removeItem(NOTE_KEY);
}

export function noteFightStart(fightId) {
  const note = getJson(NOTE_KEY);
  const attempts = note?.id === fightId ? note.attempts + 1 : 1;
  setJson(NOTE_KEY, { id: fightId, attempts, surrendered: false });
}

export function noteSurrender(fightId) {
  setJson(NOTE_KEY, { id: fightId, attempts: MAX_ATTEMPTS, surrendered: true });
}

/** Бой прервал не игрок (сервер не узнал игрока): это возвращение не считаем. */
export function noteInterrupted(fightId) {
  const note = getJson(NOTE_KEY);
  if (note?.id !== fightId || note.surrendered) return;
  setJson(NOTE_KEY, { ...note, attempts: Math.min(note.attempts, MAX_ATTEMPTS - 1) });
}

export function canReturnToFight(fightId) {
  const note = getJson(NOTE_KEY);

  return note?.id !== fightId || (!note.surrendered && note.attempts < MAX_ATTEMPTS);
}
