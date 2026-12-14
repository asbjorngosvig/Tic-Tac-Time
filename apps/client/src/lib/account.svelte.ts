import {
  NICKNAME_PROBLEM_TEXT,
  type AccountView,
  type ErrorCode,
  type LeaderboardPage,
  type PublicProfile,
  type TimeControlId,
} from '@ttt/shared';
import { getSessionToken } from './session';
import { socket } from './socket';

export const ACCOUNT_ERROR_TEXT: Partial<Record<ErrorCode, string>> = {
  NICKNAME_INVALID: 'Use 3 to 16 letters, digits, _ or -.',
  NICKNAME_UNAVAILABLE: NICKNAME_PROBLEM_TEXT.unavailable,
  NICKNAME_TAKEN: 'Someone already has that name.',
  HAS_ACCOUNT: 'This browser already has a nickname.',
  NO_ACCOUNT: "This browser doesn't have a nickname yet.",
  RENAME_TOO_SOON: 'You can change your name once a day.',
  BAD_RECOVERY_CODE: "That code doesn't match any account. Check it and try again.",
  PLAYER_NOT_FOUND: 'No player has that name.',
  SERVER_ERROR: 'Something went wrong on the server. Try again.',
  INVALID_PAYLOAD: "That doesn't look right.",
};

export const errorText = (e: ErrorCode): string => ACCOUNT_ERROR_TEXT[e] ?? 'Something went wrong.';

/** Result of an account action: ok, or a sentence to show next to the form. */
export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const TIMEOUT_MS = 8000;

/** This browser's account (nickname tied to the session token). */
class AccountStore {
  account = $state<AccountView | null>(null);
  /** False until the first `account:get` answer arrives. */
  loaded = $state(false);

  constructor() {
    socket.on('connect', () => void this.refresh());
    if (socket.connected) void this.refresh();
  }

  async refresh(): Promise<void> {
    try {
      const res = await socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('account:get', { token: getSessionToken() });
      if (res.ok) this.account = res.account;
      this.loaded = true;
    } catch {
      /* offline: retried on the next connect */
    }
  }

  private async call<T extends { ok: boolean }>(
    fn: () => Promise<T>,
  ): Promise<T | { ok: false; error: ErrorCode }> {
    try {
      return await fn();
    } catch {
      return { ok: false, error: 'SERVER_ERROR' };
    }
  }

  async claim(nickname: string): Promise<Outcome<{ recoveryCode: string }>> {
    const res = await this.call(() =>
      socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('account:claim', { token: getSessionToken(), nickname }),
    );
    if (!res.ok) return { ok: false, message: errorText(res.error) };
    this.account = res.account;
    return { ok: true, recoveryCode: res.recoveryCode };
  }

  async rename(nickname: string): Promise<Outcome> {
    const res = await this.call(() =>
      socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('account:rename', { token: getSessionToken(), nickname }),
    );
    if (!res.ok) return { ok: false, message: errorText(res.error) };
    this.account = res.account;
    return { ok: true };
  }

  async recover(code: string): Promise<Outcome> {
    const res = await this.call(() =>
      socket.timeout(TIMEOUT_MS).emitWithAck('account:recover', { token: getSessionToken(), code }),
    );
    if (!res.ok) return { ok: false, message: errorText(res.error) };
    this.account = res.account;
    return { ok: true };
  }

  async newRecoveryCode(): Promise<Outcome<{ recoveryCode: string }>> {
    const res = await this.call(() =>
      socket
        .timeout(TIMEOUT_MS)
        .emitWithAck('account:newRecoveryCode', { token: getSessionToken() }),
    );
    if (!res.ok) return { ok: false, message: errorText(res.error) };
    return { ok: true, recoveryCode: res.recoveryCode };
  }
}

export const account = new AccountStore();

export async function fetchProfile(nickname: string): Promise<Outcome<{ profile: PublicProfile }>> {
  try {
    const res = await socket.timeout(TIMEOUT_MS).emitWithAck('profile:get', { nickname });
    return res.ok
      ? { ok: true, profile: res.profile }
      : { ok: false, message: errorText(res.error) };
  } catch {
    return { ok: false, message: 'The server did not answer. Try again.' };
  }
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
    if (!res.ok) return { ok: false, message: errorText(res.error) };
    const { ok: _ok, ...page } = res;
    return { ok: true, page };
  } catch {
    return { ok: false, message: 'The server did not answer. Try again.' };
  }
}
