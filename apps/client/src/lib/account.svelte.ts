import {
  NICKNAME_PROBLEM_TEXT,
  PASSWORD_MIN,
  type ErrorCode,
  type LeaderboardPage,
  type PublicProfile,
  type SessionView,
  type TimeControlId,
} from '@ttt/shared';
import { getSessionToken } from './session';
import { socket } from './socket';

export const ACCOUNT_ERROR_TEXT: Partial<Record<ErrorCode, string>> = {
  NICKNAME_INVALID: 'Use 3 to 16 letters, digits, _ or -.',
  NICKNAME_UNAVAILABLE: NICKNAME_PROBLEM_TEXT.unavailable,
  NAME_REGISTERED: 'That name belongs to an account. Enter its password to log in.',
  NAME_IN_USE: 'Someone is using that name right now. Pick another.',
  NO_NAME: 'Pick a name first.',
  ALREADY_REGISTERED: 'This name already has an account.',
  NOT_REGISTERED: "You're not logged in.",
  PASSWORD_TOO_SHORT: `Use at least ${PASSWORD_MIN} characters.`,
  BAD_LOGIN: 'Wrong name or password.',
  RATE_LIMITED: 'Too many tries. Wait a minute and try again.',
  SERVER_BUSY: 'The server is full right now. Try again in a few minutes.',
  PLAYER_NOT_FOUND: 'No account has that name.',
  SERVER_ERROR: 'Something went wrong on the server. Try again.',
  INVALID_PAYLOAD: "That doesn't look right.",
};

export const errorText = (e: ErrorCode): string => ACCOUNT_ERROR_TEXT[e] ?? 'Something went wrong.';

/** Result of an account action: ok, or an error code plus a sentence to show by the form. */
export type Outcome<T = object> =
  ({ ok: true } & T) | { ok: false; error: ErrorCode; message: string };

const TIMEOUT_MS = 8000;

export type DialogMode = 'pick' | 'login' | 'account';
const NAME_KEY = 'ttt.name';

function storedName(): string | null {
  try {
    return localStorage.getItem(NAME_KEY);
  } catch {
    return null;
  }
}

function storeName(name: string | null): void {
  try {
    if (name) localStorage.setItem(NAME_KEY, name);
    else localStorage.removeItem(NAME_KEY);
  } catch {
    /* storage blocked: the name lasts for this page load */
  }
}

/**
 * This browser's name. Like a chat room: you pick a name to play; adding a password to it
 * ("registering") keeps it for good and saves ratings. The server holds the name for this
 * browser's session token; we remember it in localStorage and re-take it on every connect.
 */
class PlayerStore {
  session = $state<SessionView | null>(null);
  /** False until the first `session:hello` answer arrives. */
  loaded = $state(false);
  /** Why the remembered name couldn't be taken back (shown in the name dialog). */
  helloError = $state<ErrorCode | null>(null);
  /** The name dialog was opened on purpose (header chip, Log in buttons). */
  dialogOpen = $state(false);
  /** Which form the dialog shows: pick a name, log in, or create an account (for ranked). */
  dialogMode = $state<DialogMode>('pick');
  /** Name the dialog should start with. */
  wanted = $state(storedName() ?? '');
  /** One line for the dialog to show once (e.g. why this browser was logged out). */
  notice = $state<string | null>(null);

  /** Waiters from `requireName`, answered when the dialog closes. */
  private waiting: { done: (ok: boolean) => void; account: boolean }[] = [];
  private loadedWaiters: (() => void)[] = [];

  openDialog(mode: DialogMode = 'pick'): void {
    this.dialogMode = mode;
    this.dialogOpen = true;
  }

  closeDialog(): void {
    this.dialogOpen = false;
    const named = this.session !== null;
    const registered = this.session?.registered === true;
    for (const w of this.waiting.splice(0)) w.done(w.account ? registered : named);
  }

  /** Resolves once the first `session:hello` has been answered. */
  whenLoaded(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    return new Promise((resolve) => this.loadedWaiters.push(resolve));
  }

  /**
   * A name is needed only to act (create a game, take a seat, queue); reading and watching work
   * without one. Asks for a name if there is none: true once there is one, false if the dialog
   * was closed without picking one.
   */
  async requireName(): Promise<boolean> {
    await this.whenLoaded();
    if (this.session) return true;
    if (!this.dialogOpen) this.openDialog(this.helloError === 'NAME_REGISTERED' ? 'login' : 'pick');
    return new Promise((done) => this.waiting.push({ done, account: false }));
  }

  /**
   * Ranked games need an account: asks the player to create one (or log in) if they're a guest.
   * True once logged in, false if the dialog was closed first.
   */
  async requireAccount(): Promise<boolean> {
    await this.whenLoaded();
    if (this.session?.registered) return true;
    this.openDialog(this.helloError === 'NAME_REGISTERED' ? 'login' : 'account');
    return new Promise((done) => this.waiting.push({ done, account: true }));
  }

  constructor() {
    // The account's password was changed in another browser: this one is logged out.
    socket.on('session:ended', () => {
      if (this.session) this.wanted = this.session.name;
      this.session = null;
      this.helloError = null;
      this.notice = 'You were logged out: the password was changed.';
      this.openDialog('login');
    });
    socket.on('connect', () => void this.hello());
    if (socket.connected) void this.hello();
  }

  private async hello(): Promise<void> {
    try {
      const name = this.session?.name ?? storedName() ?? undefined;
      const res = await socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('session:hello', { token: getSessionToken(), ...(name ? { name } : {}) });
      if (!res.ok) return;
      this.apply(res.session);
      this.helloError = res.nameError;
      if (!res.session && name) this.wanted = name;
      this.loaded = true;
      for (const done of this.loadedWaiters.splice(0)) done();
    } catch {
      /* offline: retried on the next connect */
    }
  }

  private apply(session: SessionView | null): void {
    this.session = session;
    if (session) {
      storeName(session.name);
      this.wanted = session.name;
      this.helloError = null;
    }
  }

  private async call<T extends { ok: true }>(
    fn: () => Promise<T | { ok: false; error: ErrorCode }>,
  ): Promise<Outcome<T>> {
    try {
      const res = await fn();
      return res.ok ? res : { ok: false, error: res.error, message: errorText(res.error) };
    } catch {
      return { ok: false, error: 'SERVER_ERROR', message: 'The server did not answer. Try again.' };
    }
  }

  async setName(name: string): Promise<Outcome> {
    const res = await this.call(() =>
      socket.timeout(TIMEOUT_MS).emitWithAck('name:set', { token: getSessionToken(), name }),
    );
    if (res.ok) this.apply(res.session);
    return res;
  }

  async login(name: string, password: string): Promise<Outcome> {
    const res = await this.call(() =>
      socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('account:login', { token: getSessionToken(), name, password }),
    );
    if (res.ok) this.apply(res.session);
    return res;
  }

  async register(password: string): Promise<Outcome> {
    const res = await this.call(() =>
      socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('account:register', { token: getSessionToken(), password }),
    );
    if (res.ok) this.apply(res.session);
    // Registering is limited per hour, not per minute.
    if (!res.ok && res.error === 'RATE_LIMITED') {
      return {
        ...res,
        message: 'Too many new accounts from your connection. Try again in an hour.',
      };
    }
    return res;
  }

  /** Unlinks this browser from its account; you pick a name again. */
  async logout(): Promise<Outcome> {
    const res = await this.call(() =>
      socket.timeout(TIMEOUT_MS).emitWithAck('account:logout', { token: getSessionToken() }),
    );
    if (res.ok) {
      this.session = null;
      this.helloError = null;
      this.wanted = '';
      storeName(null);
    }
    return res;
  }

  async changePassword(oldPassword: string, newPassword: string): Promise<Outcome> {
    const res = await this.call(() =>
      socket.timeout(TIMEOUT_MS).emitWithAck('account:changePassword', {
        token: getSessionToken(),
        oldPassword,
        newPassword,
      }),
    );
    // No name on this form: BAD_LOGIN can only mean the current password.
    if (!res.ok && res.error === 'BAD_LOGIN') {
      return { ...res, message: 'Your current password is wrong.' };
    }
    return res;
  }
}

export const player = new PlayerStore();

export async function fetchProfile(nickname: string): Promise<Outcome<{ profile: PublicProfile }>> {
  const res = await (async () => {
    try {
      return await socket.timeout(TIMEOUT_MS).emitWithAck('profile:get', { nickname });
    } catch {
      return null;
    }
  })();
  if (!res) {
    return { ok: false, error: 'SERVER_ERROR', message: 'The server did not answer. Try again.' };
  }
  return res.ok
    ? { ok: true, profile: res.profile }
    : { ok: false, error: res.error, message: errorText(res.error) };
}

export async function fetchLeaderboard(
  timeControl: TimeControlId,
  offset: number,
  limit: number,
): Promise<Outcome<{ page: LeaderboardPage }>> {
  try {
    const res = await socket
      .timeout(TIMEOUT_MS)
      .emitWithAck('leaderboard:get', { timeControl, offset, limit, token: getSessionToken() });
    if (!res.ok) return { ok: false, error: res.error, message: errorText(res.error) };
    const { ok: _ok, ...page } = res;
    return { ok: true, page };
  } catch {
    return { ok: false, error: 'SERVER_ERROR', message: 'The server did not answer. Try again.' };
  }
}
