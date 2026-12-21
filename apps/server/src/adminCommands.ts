import { foldNickname, nicknameProblem, NICKNAME_PROBLEM_TEXT } from '@ttt/shared';
import type { Store } from './store/store.js';

export const ADMIN_USAGE = `Tic Tac Time admin: moderate registered names in the accounts database.

Usage: admin <command> [args] [--db <path>]

  list [prefix]          registered names (starting with prefix, any case); ladder bots are
                         marked "bot"
  rename <old> <new>     rename an account (the new name must follow the name rules)
  delete <name> --yes    delete an account, its ratings and its rated games (opponents keep
                         their rating; their game counts are recounted without those games)
  block <word>           refuse new names containing <word> (matched like the built-in list:
                         any case, ignoring _ and -, digits read as letters)
  unblock <word>         remove a word added with block
  blocked                list the words added with block

The database is TTT_DB_PATH (default ~/ttt-data/ttt.sqlite), or --db <path>.
Safe to run while the server is running (SQLite WAL + busy timeout). Players who are logged in
see a rename the next time their name is looked up (e.g. joining a game); a deleted account's
browsers are logged out.`;

export interface AdminIo {
  out: (line: string) => void;
  err: (line: string) => void;
  now: () => number;
}

/** Runs one admin command against `store`. Returns the process exit code. */
export async function runAdmin(args: string[], store: Store, io: AdminIo): Promise<number> {
  const yes = args.includes('--yes');
  const [cmd, ...rest] = args.filter((a) => a !== '--yes');
  const fail = (msg: string): number => {
    io.err(msg);
    return 1;
  };
  const account = async (name: string | undefined) => {
    if (!name) return null;
    return store.accountByNickname(name);
  };

  switch (cmd) {
    case 'list': {
      const rows = await store.listAccounts(rest[0] ?? '');
      for (const a of rows) {
        io.out(
          `${a.nickname.padEnd(16)}  id ${a.id}  since ${new Date(a.createdAt).toISOString().slice(0, 10)}` +
            (a.isBot ? '  bot' : ''),
        );
      }
      const bots = rows.filter((a) => a.isBot).length;
      io.out(
        `${rows.length} account${rows.length === 1 ? '' : 's'}` +
          (bots ? ` (${bots} bot${bots === 1 ? '' : 's'})` : ''),
      );
      return 0;
    }
    case 'rename': {
      const [oldName, newName] = rest;
      if (!oldName || !newName) return fail('Usage: rename <old> <new>');
      const a = await account(oldName);
      if (!a) return fail(`No registered name "${oldName}".`);
      const problem = nicknameProblem(newName, await store.blockedWords());
      if (problem) return fail(`"${newName}": ${NICKNAME_PROBLEM_TEXT[problem]}`);
      const other = await store.accountByNickname(newName);
      if (other && other.id !== a.id) return fail(`"${newName}" is already registered.`);
      if (!(await store.renameAccount(a.id, newName))) {
        return fail(`"${newName}" is already registered.`);
      }
      io.out(`Renamed ${a.nickname} → ${newName}.`);
      return 0;
    }
    case 'delete': {
      const [name] = rest;
      if (!name) return fail('Usage: delete <name> --yes');
      const a = await account(name);
      if (!a) return fail(`No registered name "${name}".`);
      const ratings = await store.ratings(a.id);
      const games = ratings.reduce((n, r) => n + r.games, 0);
      if (!yes) {
        return fail(
          `This deletes ${a.nickname} (id ${a.id}) with ${ratings.length} rating(s) and ${games} ` +
            `rated game(s). Opponents lose those games from their history and game counts ` +
            `(their ratings stay). ` +
            `It can't be undone. Run again with --yes to do it.`,
        );
      }
      await store.deleteAccount(a.id);
      io.out(`Deleted ${a.nickname}.`);
      return 0;
    }
    case 'block': {
      const [word] = rest;
      if (!word) return fail('Usage: block <word>');
      const folded = foldNickname(word);
      if (!/^[a-z0-9]{2,16}$/.test(folded)) {
        return fail('Use 2 to 16 letters or digits (after dropping _ and -).');
      }
      const added = await store.addBlockedWord(folded, io.now());
      io.out(added ? `Blocked "${folded}" in new names.` : `"${folded}" was already blocked.`);
      const hits = (await store.listAccounts('')).filter((a) =>
        foldNickname(a.nickname).includes(folded),
      );
      if (hits.length) {
        io.out(
          `Registered names that contain it (rename or delete them): ${hits.map((a) => a.nickname).join(', ')}`,
        );
      }
      return 0;
    }
    case 'unblock': {
      const [word] = rest;
      if (!word) return fail('Usage: unblock <word>');
      const folded = foldNickname(word);
      return (await store.removeBlockedWord(folded))
        ? (io.out(`Unblocked "${folded}".`), 0)
        : fail(`"${folded}" wasn't blocked (only words added with block can be removed).`);
    }
    case 'blocked': {
      const words = await store.blockedWords();
      for (const w of words) io.out(w);
      io.out(`${words.length} word${words.length === 1 ? '' : 's'}`);
      return 0;
    }
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      io.out(ADMIN_USAGE);
      return cmd === undefined ? 1 : 0;
    default:
      return fail(`Unknown command "${cmd}".\n\n${ADMIN_USAGE}`);
  }
}
