/**
 * `TTT_TEST_CLOCK_MS`: a test-only start clock for every room (e.g. 600000 = 10 min), so slow
 * testers (AI agents driving a browser) aren't flagged. Increments still apply. Unset or empty
 * means off; anything else must be a positive whole number of milliseconds, or startup fails
 * (a typo must never quietly turn it on or off). Never set it on a server real players use.
 */
export function parseTestClockMs(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const ms = Number(raw.trim());
  if (!Number.isInteger(ms) || ms < 1) {
    throw new Error(`TTT_TEST_CLOCK_MS must be a positive whole number of ms, got "${raw}"`);
  }
  return ms;
}
