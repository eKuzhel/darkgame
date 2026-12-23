/** Скачивание файлов игры: ход загрузки и защита от зависшей сети. Без import.meta, работает и в Node. */

/** Сколько ждать следующих байтов. Медленная сеть не страшна, пока хоть что-то приходит. */
const IDLE_MS = 15000;

/**
 * @param onProgress (0..1), если известен размер
 * @returns {Promise<ArrayBuffer|null>} null — файла нет (404). Сбой, обрыв и тишина — исключение
 */
export async function fetchBuffer(url, onProgress, { idle = IDLE_MS, fetcher = fetch } = {}) {
  const stop = new AbortController();
  let timer = null;
  let stall = null;
  // Отмена запроса не всегда доходит до зависшего чтения, поэтому ждём ещё и своё обещание
  const stalled = new Promise((_, fail) => {
    stall = () => {
      const error = new Error(`нет данных ${idle} мс`);
      fail(error);
      stop.abort(error);
    };
  });
  stalled.catch(() => {});
  const alive = (job) => {
    clearTimeout(timer);
    timer = setTimeout(stall, idle);
    return Promise.race([job, stalled]);
  };
  try {
    const res = await alive(fetcher(url, { signal: stop.signal }));
    // Файла нет — это ответ, а сбой сервера — повод попробовать ещё раз
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!res.body) return await alive(res.arrayBuffer());
    const total = +res.headers.get('content-length') || 0;
    const reader = res.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await alive(reader.read());
      if (done) break;
      parts.push(value);
      got += value.length;
      // Сжатый ответ бывает длиннее content-length
      if (total) onProgress?.(Math.min(1, got / total));
    }
    const out = new Uint8Array(got);
    let at = 0;
    parts.forEach((p) => {
      out.set(p, at);
      at += p.length;
    });
    return out.buffer;
  } finally {
    clearTimeout(timer);
  }
}

const pause = (ms) =>
  new Promise((ok) => {
    setTimeout(ok, ms);
  });

/** Одна повторная попытка: мобильная сеть часто рвётся на секунду. Вторая ошибка уходит наружу. */
export async function twice(job, wait = 400) {
  try {
    return await job();
  } catch (e) {
    await pause(wait);
    return job();
  }
}
