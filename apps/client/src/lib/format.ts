/** Clock text: `m:ss` from 10 s up, `s.t` (tenths) below 10 s. */
export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    // Floor to tenths so the display never shows time the player doesn't have.
    return (Math.floor(clamped / 100) / 10).toFixed(1);
  }
  const totalSec = Math.floor(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
