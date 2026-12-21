/**
 * Ladder bots' names, chosen by the owner: ordinary-looking, like players picked them (no BOT
 * tag, by the owner's choice). The first BOT_COUNT that are free become bot accounts on startup; a name a human
 * already registered is skipped. Every name must pass the nickname rules.
 */
export const BOT_NAMES: readonly string[] = [
  'BillyTheButcher9',
  'Tractor65',
  'lowmastaplaya',
  'lowbob99',
  'YellowSupercar',
  'SM-65B-Atlas',
];

/** How many bots the server keeps. */
export const BOT_COUNT = 6;

/**
 * Per-bot error scaling of BASE_STRENGTH (> 1 = more mistakes), picked by the bot's account id,
 * so bots differ a little in strength.
 */
export const BOT_STRENGTH_FACTORS: readonly number[] = [0.6, 0.8, 1, 1.2, 1.4, 0.9];

/** A queued player waits this long in one control's queue without a human match before a bot. */
export const BOT_MATCH_AFTER_MS = 15_000;
/** While still waiting (e.g. every bot was busy), try again this often. */
export const BOT_RETRY_MS = 3_000;
/** Chance that a bot accepts (asks for) a rematch; otherwise it leaves after a few seconds. */
export const BOT_REMATCH_CHANCE = 0.6;

/**
 * `TTT_BOTS`: unset, empty or `1` = ladder bots on (the default); `0` = off. Anything else fails
 * startup, so a typo can't quietly flip it.
 */
export function parseBotsEnv(raw: string | undefined): boolean {
  const v = raw?.trim() ?? '';
  if (v === '' || v === '1') return true;
  if (v === '0') return false;
  throw new Error(`TTT_BOTS must be 0 (off) or 1 (on), got "${raw}"`);
}
