import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import './quietSqlite.js';

// Loaded dynamically so quietSqlite runs before node:sqlite is linked.
const { createApp } = await import('./app.js');
const { openSqliteStore } = await import('./store/sqliteStore.js');
const { parseTrustProxy } = await import('./clientIp.js');
const { resolveDbPath } = await import('./dbPath.js');
const { parseTestClockMs } = await import('./testClock.js');
const { parseBotsEnv, BOT_MATCH_AFTER_MS } = await import('./bots/config.js');

const version = process.env.TTT_VERSION ?? 'dev';

// Log crashes clearly instead of dying silently. An uncaught exception leaves the process in an
// unknown state, so exit and let the host (Passenger, Docker, Railway) restart it. A stray
// rejected promise is logged but doesn't take every running game down with it.
process.on('uncaughtException', (err) => {
  console.error(`[${new Date().toISOString()}] Uncaught exception, exiting:`, err);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error(`[${new Date().toISOString()}] Unhandled promise rejection:`, reason);
});

// `--port` wins over PORT so the dev script can pin 3000 even when the shell sets PORT.
const portArg = process.argv.indexOf('--port');
const port = Number(
  (portArg > -1 ? process.argv[portArg + 1] : undefined) ?? process.env.PORT ?? 3000,
);
const host = process.env.HOST ?? '0.0.0.0';

/**
 * Where the built client lives: STATIC_DIR if set; else `public/` next to this file (the
 * `release/` layout: app.js + public/); else the monorepo's apps/client/dist (dev and `pnpm start`).
 */
function resolveStaticDir(): string {
  if (process.env.STATIC_DIR) return process.env.STATIC_DIR;
  const besideBundle = fileURLToPath(new URL('./public', import.meta.url));
  if (existsSync(besideBundle)) return besideBundle;
  return fileURLToPath(new URL('../../client/dist', import.meta.url));
}
const staticDir = resolveStaticDir();

// Accounts and ratings. The default lives in the home directory, outside the app and release
// folders, so replacing a deploy never touches it.
const dbPath = resolveDbPath();
// Behind a reverse proxy (Passenger, nginx, Caddy, Railway) every connection comes from the
// proxy; TRUST_PROXY says how many proxy hops to trust for X-Forwarded-For.
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
const maxRooms = Number(process.env.TTT_MAX_ROOMS ?? 5000);
if (!Number.isInteger(maxRooms) || maxRooms < 1) {
  throw new Error(
    `TTT_MAX_ROOMS must be a positive whole number, got "${process.env.TTT_MAX_ROOMS}"`,
  );
}
// Load-test mode: never leave this on for real players (see DEPLOY.md, "Load testing").
const loadtest = process.env.TTT_LOADTEST === '1';
// Test clock: overrides every room's start clock for slow (AI) playtesters. Never in production.
const testClockMs = parseTestClockMs(process.env.TTT_TEST_CLOCK_MS);
// Ladder bots in quick match: on unless TTT_BOTS=0.
const bots = parseBotsEnv(process.env.TTT_BOTS);
const store = openSqliteStore(dbPath);
const app = createApp({
  bots,
  staticDir,
  store,
  trustProxy,
  maxRooms,
  loadtest,
  ...(testClockMs === null ? {} : { roomOptions: { initialClockMs: testClockMs } }),
});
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
console.log(
  `Tic Tac Time ${version} listening on http://${host}:${actualPort} ` +
    `(node ${process.version}, static ${existsSync(staticDir) ? staticDir : `${staticDir} [missing: API only]`})`,
);
console.log(`Accounts and ratings: ${dbPath}`);
if (app.bots) {
  await app.bots.ready;
  console.log(
    `Ladder bots: ${app.bots.list().length} (quick match after ${BOT_MATCH_AFTER_MS / 1000} s alone; TTT_BOTS=0 turns them off)`,
  );
} else {
  console.log('Ladder bots: off (TTT_BOTS=0)');
}
console.log(
  `Client IPs: ${trustProxy ? `X-Forwarded-For, ${trustProxy} trusted proxy hop(s)` : 'socket address (TRUST_PROXY off)'}; max rooms ${maxRooms}`,
);

if (loadtest) {
  const warning =
    '!!! TTT_LOADTEST=1: LOAD-TEST MODE. Per-IP limits on rooms, names, registrations and ' +
    'queue joins are OFF and /loadtest-stats is public. Unset TTT_LOADTEST and restart ' +
    'before real players use this server. !!!';
  console.warn(warning);
  // Repeat it so a forgotten switch keeps showing up in the logs.
  setInterval(() => console.warn(`[${new Date().toISOString()}] ${warning}`), 10 * 60_000).unref();
}

if (testClockMs !== null) {
  const warning =
    `!!! TTT_TEST_CLOCK_MS=${testClockMs}: TEST CLOCK. Every game starts with ` +
    `${testClockMs / 1000} s per player instead of its time control's clock. Unset ` +
    'TTT_TEST_CLOCK_MS and restart before real players use this server. !!!';
  console.warn(warning);
  setInterval(() => console.warn(`[${new Date().toISOString()}] ${warning}`), 10 * 60_000).unref();
}

let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  // Don't let a stuck connection keep the process alive past the host's kill timeout.
  setTimeout(() => process.exit(0), 5000).unref();
  void app.close().then(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
