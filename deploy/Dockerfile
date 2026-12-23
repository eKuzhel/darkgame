FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && node server/precompress.mjs

FROM node:24-slim
WORKDIR /app
LABEL app=darkgame
ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning \
    HOST=0.0.0.0 \
    PORT=8080 \
    DB_FILE=/data/darkgame.sqlite
COPY package.json ./
COPY server ./server
COPY src/game/core ./src/game/core
COPY --from=build /app/dist ./dist
# том наследует владельца этой папки
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "server/index.mjs"]
