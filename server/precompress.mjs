/** После сборки кладёт рядом с файлами из dist сжатые копии .gz: node server/precompress.mjs */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { constants, gzipSync } from 'node:zlib';
import { config } from './config.mjs';

const MIN_BYTES = 1024;
let count = 0;

readdirSync(config.dist, { recursive: true, withFileTypes: true }).forEach(
  (entry) => {
    if (!entry.isFile() || entry.name.endsWith('.gz')) return;
    const file = path.join(entry.parentPath, entry.name);
    const body = readFileSync(file);
    if (body.length < MIN_BYTES) return;
    const gz = gzipSync(body, { level: constants.Z_BEST_COMPRESSION });
    // модели, картинки и шрифты уже сжаты
    if (gz.length > body.length * 0.9) return;
    writeFileSync(`${file}.gz`, gz);
    count += 1;
  },
);
console.log(`Сжато файлов: ${count}`);
