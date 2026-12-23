/** Ник: 2–20 символов — буквы, цифры, пробел, `_ . -`. */
const ALLOWED = /^[\p{L}\p{Nd} _.-]+$/u;
// среди «букв» Юникода есть невидимые, например U+3164
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;

/** Ник в том виде, в каком он хранится, или null. */
export function cleanName(raw) {
  // NFKC сводит к одному виду буквы, которые выглядят одинаково: «й» из двух знаков, полноширинные
  const name = String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\p{Zs}\t]+/gu, ' ')
    .trim();
  const { length } = [...name];
  if (length < 2 || length > 20) return null;

  return ALLOWED.test(name) && !INVISIBLE.test(name) ? name : null;
}

/** По этому ключу ники сравниваются. Через верхний регистр, чтобы «ß» и «SS», «ς» и «σ» совпали. */
export const nameKey = (name) => name.toUpperCase().toLowerCase();
