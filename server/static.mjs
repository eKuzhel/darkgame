/** Готовая сборка из dist. Всё читается в память при старте: чужой путь не найдётся просто потому, что его нет в списке. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

const cacheFor = (url) => {
  if (url === '/index.html') return 'no-cache';

  // в именах из assets хеш содержимого
  return url.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=3600';
};

function readFiles(dist) {
  const files = new Map();
  if (!existsSync(dist)) return files;
  readdirSync(dist, { recursive: true, withFileTypes: true }).forEach(
    (entry) => {
      if (!entry.isFile() || entry.name.endsWith('.gz')) return;
      const file = path.join(entry.parentPath, entry.name);
      const url = `/${path.relative(dist, file).split(path.sep).join('/')}`;
      const body = readFileSync(file);
      const gz = existsSync(`${file}.gz`) ? readFileSync(`${file}.gz`) : null;
      const headers = {
        'Content-Type':
          MIME[path.extname(entry.name).toLowerCase()] ||
          'application/octet-stream',
        'Cache-Control': cacheFor(url),
        ETag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
        ...(gz && { Vary: 'Accept-Encoding' }),
      };
      files.set(url, { body, gz, headers });
    },
  );

  return files;
}

const acceptsGzip = (req) =>
  /(^|,)\s*(gzip|\*)\s*(;(?!\s*q=0(\.0*)?\s*(,|$))|,|$)/i.test(
    req.headers['accept-encoding'] || '',
  );

function decode(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return null;
  }
}

/** serve(req, res, путь) отвечает на GET и HEAD и возвращает false, если такого файла нет. */
export function createStatic(dist) {
  const files = readFiles(dist);

  return function serve(req, res, url) {
    const file = files.get(url === '/' ? '/index.html' : decode(url));
    if (!file) return false;
    if (req.headers['if-none-match']?.includes(file.headers.ETag)) {
      res.writeHead(304, file.headers).end();
      return true;
    }
    const gzip = file.gz && acceptsGzip(req);
    const body = gzip ? file.gz : file.body;
    res.writeHead(200, {
      ...file.headers,
      ...(gzip && { 'Content-Encoding': 'gzip' }),
      'Content-Length': body.length,
    });
    res.end(body);

    return true;
  };
}
