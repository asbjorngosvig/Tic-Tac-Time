import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import './quietSqlite.js';

// Loaded dynamically so quietSqlite runs before node:sqlite is linked.
const { createApp } = await import('./app.js');
const { openSqliteStore } = await import('./store/sqliteStore.js');

// `--port` wins over PORT so the dev script can pin 3000 even when the shell sets PORT.
const portArg = process.argv.indexOf('--port');
const port = Number(
  (portArg > -1 ? process.argv[portArg + 1] : undefined) ?? process.env.PORT ?? 3000,
);
const host = process.env.HOST ?? '0.0.0.0';
const staticDir =
  process.env.STATIC_DIR ?? fileURLToPath(new URL('../../client/dist', import.meta.url));

const dbPath = resolve(process.env.TTT_DB_PATH ?? './data/ttt.sqlite');
const store = openSqliteStore(dbPath);
const app = createApp({ staticDir, store });
let actualPort: number;
try {
  actualPort = await app.listen(port, host);
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(
      `Port ${port} is already in use — another Tic Tac Time server (or other app) is running.\n` +
        `Stop that process first (e.g. close the other terminal running \`pnpm dev\`).`,
    );
    process.exit(1);
  }
  throw err;
}
console.log(`Tic Tac Time server listening on http://localhost:${actualPort}`);
console.log(`Accounts and ratings: ${dbPath}`);

const shutdown = (): void => {
  void app.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
