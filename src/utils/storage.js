/**
 * localStorage, которому не страшен отказ: в приватном режиме и без места
 * значения живут, пока открыта вкладка.
 */
const memory = new Map();

export function getItem(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setItem(key, text) {
  try {
    localStorage.setItem(key, text);
    memory.delete(key);
  } catch {
    memory.set(key, text);
  }
}

export function removeItem(key) {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // удалять нечего
  }
}

export function getKeys() {
  let stored = [];
  try {
    stored = Object.keys(localStorage);
  } catch {
    // остаются ключи из памяти
  }

  return [...new Set([...stored, ...memory.keys()])];
}

export function getJson(key) {
  try {
    return JSON.parse(getItem(key));
  } catch {
    return null;
  }
}

export const setJson = (key, value) => setItem(key, JSON.stringify(value));
