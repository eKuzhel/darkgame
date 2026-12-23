# Выкладка DARKGAME

Сервер общий с другими сайтами. Наше на нём: папка `/srv/darkgame`, контейнер `darkgame`
(`127.0.0.1:13500`), том `darkgame_data` с базой и один файл nginx. Больше ничего не трогаем.

## Обновить

Адрес сервера лежит в `deploy/.env.deploy` (в git не попадает): `DEPLOY_HOST=user@server`.

```bash
node --test 'server/*.test.mjs' && ./deploy/deploy.sh
```

Скрипт копирует проект, собирает образ на сервере и ждёт, пока контейнер ответит. Запуск нового занимает
секунды; идущие бои не пропадают: запись в базе, игра повторит запрос.
Если поменялся `CONFIG_VERSION`, открытые бои отменятся, а жизни вернутся.

## Первый раз

1. Cloudflare: запись `game.rednox.net` → адрес сервера, с проксированием.
2. `./deploy/deploy.sh`
3. nginx и сертификат, на сервере:

```bash
cp /srv/darkgame/deploy/nginx-game.rednox.net.conf /etc/nginx/sites-available/game.rednox.net
ln -s /etc/nginx/sites-available/game.rednox.net /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d game.rednox.net
curl -fsS https://game.rednox.net/healthz
```

Файл nginx копируется один раз: дальше его правит certbot, и `deploy.sh` его не перезаписывает.

## Настройки

`/srv/darkgame/deploy/.env`, потом `docker compose up -d` в той же папке. Выкладка этот файл не удаляет.

| Переменная         | По умолчанию | Что это                              |
| ------------------ | ------------ | ------------------------------------ |
| `LIVES_MAX`        | 5            | сколько жизней                       |
| `LIFE_REGEN_MIN`   | 30           | за сколько минут возвращается одна   |
| `PLAYERS_PER_HOUR` | 10           | новых игроков с одного адреса за час |

## Рейтинг

```bash
ssh user@server
docker exec darkgame node server/admin.mjs list
docker exec darkgame node server/admin.mjs export csv > rating.csv
docker exec darkgame node server/admin.mjs hide 12        # убрать из рейтинга, unhide — вернуть
docker exec darkgame node server/admin.mjs rename 12 Новый ник
docker exec darkgame node server/admin.mjs lives 12 5
```

## Журнал, копия базы, место

```bash
docker logs --tail 100 darkgame

# копия без остановки игры
docker exec darkgame node -e "new (require('node:sqlite').DatabaseSync)('/data/darkgame.sqlite').exec(\"VACUUM INTO '/data/copy.sqlite'\")"
docker cp darkgame:/data/copy.sqlite ./darkgame-$(date +%F).sqlite
docker exec darkgame rm /data/copy.sqlite

# старые образы игры, чужие не заденет
docker image prune -f --filter label=app=darkgame
```

`docker compose down -v` удалит базу. Без `-v` она остаётся.
