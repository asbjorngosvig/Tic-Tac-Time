const KEY = 'ttt.sessionToken';

let token: string | null = null;

/**
 * Per-browser identity used to reclaim a seat after a refresh or reconnect. Read once per page
 * load so a socket reconnect always presents the same identity as the original join.
 */
export function getSessionToken(): string {
  if (token) return token;
  try {
    token = localStorage.getItem(KEY);
    if (!token) {
      token = crypto.randomUUID();
      localStorage.setItem(KEY, token);
    }
  } catch {
    // Storage blocked (private mode etc.): fall back to a per-tab token.
    token = crypto.randomUUID();
  }
  return token;
}
