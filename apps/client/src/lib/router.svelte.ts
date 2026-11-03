/** Minimal history router: `/` and `/game/:roomId`. */
class Router {
  path = $state(location.pathname);

  constructor() {
    addEventListener('popstate', () => (this.path = location.pathname));
  }

  get gameId(): string | null {
    const m = /^\/game\/([A-Za-z0-9_-]+)\/?$/.exec(this.path);
    return m?.[1] ?? null;
  }

  go(path: string): void {
    if (path === location.pathname) return;
    history.pushState(null, '', path);
    this.path = path;
  }
}

export const router = new Router();
