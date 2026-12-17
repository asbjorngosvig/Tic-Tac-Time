export type Page =
  'landing' | 'rules' | 'privacy' | 'profile' | 'leaderboards' | 'game' | 'queue' | 'missing';

const STATIC_PAGES: Record<string, Page> = {
  '/': 'landing',
  '/rules': 'rules',
  '/privacy': 'privacy',
  '/play': 'queue',
  '/profile': 'profile',
  '/leaderboards': 'leaderboards',
};

/**
 * Minimal history router: `/`, `/rules`, `/privacy`, `/play`, `/profile`, `/profile/:nickname`,
 * `/leaderboards` and `/game/:roomId`.
 */
class Router {
  path = $state(location.pathname);

  constructor() {
    addEventListener('popstate', () => (this.path = location.pathname));
  }

  get gameId(): string | null {
    const m = /^\/game\/([A-Za-z0-9_-]+)\/?$/.exec(this.path);
    return m?.[1] ?? null;
  }

  /** The nickname in `/profile/:nickname`, or null (your own profile, or another page). */
  get profileName(): string | null {
    const m = /^\/profile\/([A-Za-z0-9_-]+)\/?$/.exec(this.path);
    return m?.[1] ?? null;
  }

  get page(): Page {
    if (this.gameId) return 'game';
    if (this.profileName) return 'profile';
    const path = this.path.length > 1 ? this.path.replace(/\/$/, '') : this.path;
    return STATIC_PAGES[path] ?? 'missing';
  }

  go(path: string): void {
    if (path === location.pathname) return;
    history.pushState(null, '', path);
    this.path = path;
    scrollTo(0, 0);
  }

  /** Click handler for in-app `<a href>` links; leaves modified clicks to the browser. */
  link = (e: MouseEvent): void => {
    const a = e.currentTarget as HTMLAnchorElement;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    e.preventDefault();
    this.go(a.pathname);
  };
}

export const router = new Router();
