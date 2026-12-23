#!/usr/bin/env bash
# Выкладка игры: ./deploy/deploy.sh. Трогает только /srv/darkgame и контейнер darkgame.
set -euo pipefail

DIR=/srv/darkgame
cd "$(dirname "$0")/.."

# адрес сервера: DEPLOY_HOST=user@server в deploy/.env.deploy или в окружении
[ -f deploy/.env.deploy ] && . deploy/.env.deploy
HOST=${DEPLOY_HOST:?задайте DEPLOY_HOST в deploy/.env.deploy}

ssh "$HOST" "mkdir -p $DIR"
rsync -rlptz --delete \
  --exclude /node_modules --exclude /.git --exclude /dist --exclude /data \
  --exclude /.claude --exclude '.env*' --exclude '*.log' --exclude .DS_Store \
  ./ "$HOST:$DIR/"

# --wait: команда упадёт, если новый контейнер не пройдёт проверку здоровья
ssh "$HOST" "cd $DIR/deploy && docker compose up -d --build --wait --wait-timeout 120"
ssh "$HOST" "curl -fsS http://127.0.0.1:13500/healthz && echo"
