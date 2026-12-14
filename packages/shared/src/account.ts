/** Nickname and recovery-code rules, shared so the client can validate as the user types. */

export const NICKNAME_MIN = 3;
export const NICKNAME_MAX = 16;
export const NICKNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;
/** A nickname can be changed once per this period (claiming it doesn't count). */
export const RENAME_COOLDOWN_MS = 24 * 60 * 60 * 1000;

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

function fold(nickname: string): string {
  return nickname
    .toLowerCase()
    .replace(/[_-]/g, '')
    .replace(/[013457]/g, (d) => LEET[d] ?? d);
}

/** Why `nickname` can't be used, or null if it's fine (uniqueness is checked separately). */
export function nicknameProblem(nickname: string): NicknameProblem | null {
  if (nickname.length < NICKNAME_MIN || nickname.length > NICKNAME_MAX) return 'length';
  if (!NICKNAME_RE.test(nickname)) return 'chars';
  const folded = fold(nickname);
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

/**
 * Recovery codes: 16 characters in 4 groups ("K7QD-2MXH-9PRA-WTCE"), from an alphabet without
 * look-alikes (no 0/O, 1/I/L, U). 30^16 ≈ 2^78 possibilities, so guessing is hopeless.
 */
export const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const RECOVERY_LENGTH = 16;

/** Uppercases and strips spaces/dashes; returns null if it can't be a recovery code. */
export function normalizeRecoveryCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '');
  if (s.length !== RECOVERY_LENGTH) return null;
  for (const ch of s) if (!RECOVERY_ALPHABET.includes(ch)) return null;
  return s;
}

/** "K7QDMXH9..." → "K7QD-2MXH-9PRA-WTCE". */
export function formatRecoveryCode(normalized: string): string {
  return normalized.match(/.{1,4}/g)?.join('-') ?? normalized;
}
