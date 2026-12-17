// `pnpm admin <command>` (dev) or `node admin.mjs <command>` (release/): moderates registered
// names directly in the SQLite database. See adminCommands.ts for the commands.
import { resolve } from 'node:path';

import './quietSqlite.js';

// Loaded dynamically so quietSqlite runs before node:sqlite is linked.
const { openSqliteStore } = await import('./store/sqliteStore.js');
const { runAdmin } = await import('./adminCommands.js');
const { resolveDbPath } = await import('./dbPath.js');

const args = process.argv.slice(2);
const dbFlag = args.indexOf('--db');
let dbPath = resolveDbPath();
if (dbFlag > -1) {
  const p = args[dbFlag + 1];
  if (!p) {
    console.error('--db needs a path');
    process.exit(1);
  }
  dbPath = resolve(p);
  args.splice(dbFlag, 2);
}

const store = openSqliteStore(dbPath);
let code: number;
try {
  console.error(`Database: ${dbPath}`);
  code = await runAdmin(args, store, {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    now: () => Date.now(),
  });
} finally {
  store.close();
}
process.exit(code);
