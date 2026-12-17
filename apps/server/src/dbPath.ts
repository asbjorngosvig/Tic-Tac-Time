import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The SQLite file for accounts and ratings: TTT_DB_PATH, else ~/ttt-data/ttt.sqlite. The default
 * is outside the app and release folders, so replacing a deploy never touches it.
 */
export const resolveDbPath = (env: NodeJS.ProcessEnv = process.env): string =>
  resolve(env.TTT_DB_PATH ?? join(homedir(), 'ttt-data', 'ttt.sqlite'));
