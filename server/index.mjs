import { createApp } from './app.mjs';
import { config } from './config.mjs';
import { openDb } from './db.mjs';

const db = openDb(config.dbFile);
const server = createApp({ db, ...config });

server.listen(config.port, config.host, () => {
  console.log(
    `DARKGAME: http://${config.host}:${config.port}, база ${config.dbFile}`,
  );
});

function stop() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
