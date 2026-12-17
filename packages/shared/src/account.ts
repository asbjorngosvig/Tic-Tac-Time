/** Name and password rules, shared so the client can validate as the user types. */

export const NICKNAME_MIN = 3;
export const NICKNAME_MAX = 16;
export const NICKNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;
/** Passwords for registered names. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
/** An unregistered name stays held this long after its last connection closes. */
export const NAME_GRACE_MS = 5 * 60_000;
/**
 * Failed password attempts allowed per name within LOGIN_WINDOW_MS. (The server also limits
 * failures per IP across all names.)
 */
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 60_000;

export type NicknameProblem = 'length' | 'chars' | 'unavailable';

/** Case-insensitive uniqueness key. */
export const nicknameKey = (nickname: string): string => nickname.toLowerCase();

// Names that would impersonate the site or read as UI text.
const RESERVED = new Set([
  'admin',
  'administrator',
  'anonymous',
  'guest',
  'mod',
  'moderator',
  'null',
  'opponent',
  'player',
  'root',
  'spectator',
  'staff',
  'system',
  'tictactime',
  'undefined',
  'you',
]);

// A deliberately small blocklist of obvious slurs. Matched after folding case, separators and
// common digit swaps. Long entries match anywhere in the name; short ones (which hide inside
// ordinary words) only match the whole name.
const BLOCK_ANYWHERE = ['nigger', 'nigga', 'faggot', 'retard', 'kike', 'chink', 'tranny', 'hitler'];
const BLOCK_WHOLE = ['fag', 'fags', 'spic', 'spics', 'coon', 'coons', 'nazi', 'nazis'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };

/** Case, `_`/`-` and common digit swaps folded away: how names are matched against blocklists. */
export function foldNickname(nickname: string): string {
  return nickname
    .toLowerCase()
    .replace(/[_-]/g, '')
    .replace(/[013457]/g, (d) => LEET[d] ?? d);
}

/**
 * Why `nickname` can't be used, or null if it's fine (uniqueness is checked separately).
 * `extraBlocked`: folded words the server's owner added (`pnpm admin block`); a name containing
 * one anywhere is unavailable. The client doesn't know them, so only the server passes them.
 */
export function nicknameProblem(
  nickname: string,
  extraBlocked: readonly string[] = [],
): NicknameProblem | null {
  if (nickname.length < NICKNAME_MIN || nickname.length > NICKNAME_MAX) return 'length';
  if (!NICKNAME_RE.test(nickname)) return 'chars';
  const folded = foldNickname(nickname);
  if (extraBlocked.some((w) => w !== '' && folded.includes(w))) return 'unavailable';
  if (RESERVED.has(folded) || RESERVED.has(nickname.toLowerCase())) return 'unavailable';
  if (BLOCK_WHOLE.includes(folded)) return 'unavailable';
  if (BLOCK_ANYWHERE.some((w) => folded.includes(w))) return 'unavailable';
  return null;
}

export const NICKNAME_PROBLEM_TEXT: Record<NicknameProblem, string> = {
  length: `Use ${NICKNAME_MIN} to ${NICKNAME_MAX} characters.`,
  chars: 'Use only letters, digits, _ and -.',
  unavailable: "That name isn't available. Pick another one.",
};
