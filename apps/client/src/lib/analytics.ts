import { GOATCOUNTER_CODE, SITE_HOST } from './site';
import type { Page } from './router.svelte';

/**
 * Cookieless page-view counting with GoatCounter, sent as a plain image request to its count
 * endpoint (no third-party script). Paths are generalised so room ids and player names never
 * reach GoatCounter: every game is `/game`, every other player's profile is `/profile/player`.
 */
const PATHS: Record<Page, string> = {
  landing: '/',
  rules: '/rules',
  privacy: '/privacy',
  queue: '/play',
  profile: '/profile',
  leaderboards: '/leaderboards',
  game: '/game',
  missing: '/not-found',
};

let firstView = true;
let lastPath: string | null = null;

export function countPageView(page: Page, otherProfile: boolean): void {
  if (!GOATCOUNTER_CODE || location.hostname !== SITE_HOST) return;
  const path = otherProfile ? '/profile/player' : PATHS[page];
  if (path === lastPath) return; // e.g. game → game (New game) counts once
  lastPath = path;

  const params = new URLSearchParams({
    p: path,
    s: String(screen.width),
    rnd: String(Math.random()),
  });
  // The referrer only matters for how someone arrived; later views are in-app navigation. Send
  // just its origin, never a path that could hold a room id from someone's invite link.
  if (firstView && document.referrer) {
    try {
      const ref = new URL(document.referrer);
      if (ref.hostname !== SITE_HOST) params.set('r', ref.origin);
    } catch {
      // ignore an unparseable referrer
    }
  }
  firstView = false;
  new Image().src = `https://${GOATCOUNTER_CODE}.goatcounter.com/count?${params}`;
}
