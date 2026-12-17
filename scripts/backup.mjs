// Backs up the Tic Tac Time database: a consistent copy of TTT_DB_PATH (made with SQLite's
// `VACUUM INTO`, safe while the server is running) saved as a dated file in TTT_BACKUP_DIR.
// Only the newest TTT_BACKUP_KEEP copies are kept. No dependencies: needs Node ≥ 22.13.
//
//   node backup.mjs          (in a release folder)    pnpm backup    (in the repo)
//
//   TTT_DB_PATH       database to back up   (default ~/ttt-data/ttt.sqlite, same as the server)
//   TTT_BACKUP_DIR    where copies go        (default ~/ttt-backups)
//   TTT_BACKUP_KEEP   how many copies to keep (default 14)
//
// Restore: stop the server, copy a backup over TTT_DB_PATH (and delete any ttt.sqlite-wal /
// ttt.sqlite-shm next to it), start the server. See DEPLOY.md.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// node:sqlite prints an ExperimentalWarning when it loads; drop just that one.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning, ...rest) => {
  const text = typeof warning === 'string' ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(text)) return;
  emitWarning(warning, ...rest);
};
const { DatabaseSync } = await import('node:sqlite');

const dbPath = resolve(process.env.TTT_DB_PATH ?? join(homedir(), 'ttt-data', 'ttt.sqlite'));
const backupDir = resolve(process.env.TTT_BACKUP_DIR ?? join(homedir(), 'ttt-backups'));
const keep = Number(process.env.TTT_BACKUP_KEEP ?? 14);
if (!Number.isInteger(keep) || keep < 1) {
  console.error(
    `TTT_BACKUP_KEEP must be a whole number ≥ 1 (got "${process.env.TTT_BACKUP_KEEP}").`,
  );
  process.exit(1);
}
if (!existsSync(dbPath)) {
  console.error(`No database at ${dbPath}. Set TTT_DB_PATH to the server's database file.`);
  process.exit(1);
}

mkdirSync(backupDir, { recursive: true });
// ttt-2026-12-17T03-00-00Z.sqlite: sorts by date, and a second run the same day gets its own file.
const stamp = new Date()
  .toISOString()
  .replace(/\.\d+Z$/, 'Z')
  .replaceAll(':', '-');
const name = `ttt-${stamp}.sqlite`;
const target = join(backupDir, name);
const partial = `${target}.partial`;
rmSync(partial, { force: true });

const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  db.exec(`VACUUM INTO '${partial.replaceAll("'", "''")}'`);
} finally {
  db.close();
}
// Only a finished copy gets the .sqlite name, so pruning never counts a half-written file.
renameSync(partial, target);

const backups = readdirSync(backupDir)
  .filter((f) => /^ttt-\d{4}-\d\d-\d\dT[\d-]+Z\.sqlite$/.test(f))
  .sort();
const old = backups.slice(0, Math.max(0, backups.length - keep));
for (const f of old) rmSync(join(backupDir, f));

const kb = (statSync(target).size / 1024).toFixed(0);
console.log(
  `Backed up ${dbPath} → ${target} (${kb} KB). ` +
    `${backups.length - old.length} kept${old.length ? `, ${old.length} old removed` : ''}.`,
);
