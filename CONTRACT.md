# DARKGAME: устройство проекта и API

Публичный сайт https://game.rednox.net. Без счётчиков, рекламы и запросов на чужие адреса. Призов нет.

## Части

- `src/` — Vue 3 + Pinia, одна страница на `/`, без vue-router, unhead и axios (fetch). `src/game/` — движок (бой, рендер, звук), формат в `src/game/SPEC.md`.
- `server/` — Node без npm-зависимостей: `node:http`, `node:sqlite`. Отдаёт API и `dist/`. Правила боя — `server/rules.mjs` и ядро `src/game/core`.
- `tools/game-mock` — сервер-заглушка со сценариями для e2e; `tools/game-e2e` — браузерные проверки; `tools/game-verify` — повтор боёв и баланс.
- `deploy/` — Dockerfile, compose, nginx, `deploy.sh`.

## API

База `/api`. Тело POST — `application/x-www-form-urlencoded`. Ответ `{result:true,data}`; отказ игры — HTTP 200 `{result:false,error:текст,code}`;
400 плохой запрос, 401 нет или чужой токен, 429 слишком часто (клиент считает 429 обрывом сети).
Вход: заголовок `X-Auth-Token`. На клиенте токен в localStorage `darkgame-token`, игрок `{id,name}` в `darkgame-player`.

- `POST /api/player` `name` → `{token, player:{id,name}}`. Ник 2–20 символов: буквы, цифры, пробел, `_ . -`; пробелы сжаты и обрезаны. Коды `bad_name`, `name_taken` (сравнение без регистра). Пароля нет: игрок = это устройство. На сервере хранится только SHA-256 токена.
- `GET /api/player` (вход) → `{player}`. `POST /api/player/name` (вход) `name` → `{player}`.
- `/api/game/season`, `leaderboard`, `state`, `start-run`, `start-fight`, `step-fight`, `finish-fight` — форматы как в `src/game/SPEC.md`, раздел 6, и в `tools/game-mock/server.mjs`. `registration_unfinished` не бывает.
- `GET /healthz` → 200 `ok`.

Сезон один, `legends`, без дат (`dateStart`/`dateEnd` null), 5 жизней, 1 жизнь за 30 минут, `prizesHtml` null. Числа меняются переменными окружения.

## Хостинг

Контейнер `darkgame` слушает только `127.0.0.1:13500` → 8080, база в томе `/data/darkgame.sqlite`.
Перед ним nginx хоста и Cloudflare; настоящий адрес игрока приходит одним значением в `X-Forwarded-For`.
