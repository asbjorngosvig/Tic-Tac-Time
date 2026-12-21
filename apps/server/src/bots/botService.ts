import { randomUUID } from 'node:crypto';
import {
  ELO_START,
  nicknameProblem,
  remainingAt,
  type Seat,
  type TimeControlId,
} from '@ttt/shared';
import type { Clock, TimerHandle } from '../clock.js';
import type { Matchmaker } from '../matchmaker.js';
import { sha256, type PlayerService } from '../players.js';
import type { Room } from '../room.js';
import type { RoomManager } from '../roomManager.js';
import type { Store } from '../store/store.js';
import { BOT_COUNT, BOT_NAMES, BOT_REMATCH_CHANCE, BOT_STRENGTH_FACTORS } from './config.js';
import { chooseMove, posOf, scaledStrength, type BotStrength, type Rng } from './policy.js';

export interface BotServiceOptions {
  /** Random source for every bot decision (moves, think times, rematches); seeded in tests. */
  rng?: Rng;
  names?: readonly string[];
  count?: number;
}

/** One ladder bot: a registered account the server plays with, one game at a time. */
interface Bot {
  accountId: number;
  nickname: string;
  /** A random token made at startup and linked to the account; never leaves the server. */
  token: string;
  strength: BotStrength;
  busy: boolean;
}

/** Never answer faster than this: a human needs a moment too. */
export const MIN_THINK_MS = 250;
/** Typical think time per control, before the clock is taken into account. */
const BASE_THINK_MS: Record<TimeControlId, number> = { bullet: 1100, standard: 1800, rapid: 3000 };
/** Per move: a long hesitation that ignores the clock (can lose on time in Bullet). */
const HESITATE_CHANCE = 0.06;
/** Below this, a bot hurries. */
const LOW_CLOCK_MS = 3_000;
/** After asking for a rematch, a bot waits this long for the opponent before leaving. */
const REMATCH_WAIT_MS = 30_000;
/** Between games, a bot leaves this long after its opponent disconnected. */
const OPPONENT_GONE_MS = 5_000;

/**
 * How long a bot thinks: roughly human, quicker on a low clock, now and then a long pause.
 * Never below MIN_THINK_MS.
 */
export function thinkMs(
  tc: TimeControlId,
  remainingMs: number,
  movesMade: number,
  rng: Rng,
): number {
  let ms = BASE_THINK_MS[tc] * (0.5 + rng());
  if (movesMade === 0) ms *= 0.6;
  if (rng() < HESITATE_CHANCE) ms += 1500 + rng() * 2500;
  else if (remainingMs < LOW_CLOCK_MS) ms = Math.min(ms, 200 + rng() * 450);
  else ms = Math.min(ms, remainingMs * 0.35);
  return Math.max(MIN_THINK_MS, Math.round(ms));
}

/**
 * Ladder bots for quick match: registered accounts (`is_bot`, no usable password) that the
 * server seats directly in a matched room, without a socket. A player who waits in a queue with
 * no human to pair with gets the free bot whose rating is closest to theirs (`Matchmaker.onLonely`
 * → `pairWithBot`), so the client sees an ordinary `queue:matched`. The room and its rules are
 * the normal ones: the server clock flags a bot that thinks too long, a rated game needs two
 * different registered accounts, and the snapshot never shows piece order. Each bot plays one
 * game at a time; every timer belongs to a `BotGame` and is cleared when the bot leaves or the
 * room is removed.
 */
export class BotService {
  private bots: Bot[] = [];
  private games = new Map<string, BotGame>();
  /** Players whose bot match is being looked up (it awaits the store). */
  private pending = new Set<string>();
  private readonly rng: Rng;
  private closed = false;
  /** Resolves when the bot accounts exist and are logged in. */
  readonly ready: Promise<void>;

  constructor(
    private readonly store: Store,
    private readonly players: PlayerService,
    private readonly rooms: RoomManager,
    private readonly matchmaker: Matchmaker,
    private readonly clock: Clock,
    private readonly opts: BotServiceOptions = {},
  ) {
    this.rng = opts.rng ?? Math.random;
    this.ready = this.load().catch((err: unknown) => console.error('ladder bots failed', err));
    matchmaker.onLonely = (token, tc) => void this.matchLonely(token, tc);
    rooms.onRoomRemoved = (room) => this.games.get(room.id)?.end();
  }

  /** Bot accounts (for tests and logs): name and whether it is in a game. */
  list(): { nickname: string; accountId: number; busy: boolean; token: string }[] {
    return this.bots.map(({ nickname, accountId, busy, token }) => ({
      nickname,
      accountId,
      busy,
      token,
    }));
  }

  /** Creates missing bot accounts (skipping names a human has) and links a fresh token to each. */
  private async load(): Promise<void> {
    const count = this.opts.count ?? BOT_COUNT;
    const accounts = await this.store.botAccounts();
    for (const name of this.opts.names ?? BOT_NAMES) {
      if (accounts.length >= count) break;
      if (nicknameProblem(name, await this.store.blockedWords())) continue;
      const a = await this.store.createBotAccount(name, this.clock.now());
      if (a) accounts.push(a);
    }
    const bots: Bot[] = [];
    for (const [i, a] of accounts.slice(0, count).entries()) {
      const token = randomUUID();
      const hash = sha256(token);
      // Only this run's token stays linked: tokens from earlier runs are dropped.
      await this.store.linkToken(a.id, hash, this.clock.now());
      await this.store.unlinkOtherTokens(a.id, hash);
      const factor = BOT_STRENGTH_FACTORS[i % BOT_STRENGTH_FACTORS.length] ?? 1;
      bots.push({
        accountId: a.id,
        nickname: a.nickname,
        token,
        strength: scaledStrength(factor),
        busy: false,
      });
    }
    if (this.closed) return;
    this.bots = bots;
  }

  /** A player waited long enough: pair them with the free bot closest to their rating. */
  private async matchLonely(token: string, tc: TimeControlId): Promise<void> {
    if (this.closed || this.pending.has(token) || this.bots.length === 0) return;
    this.pending.add(token);
    try {
      const me = await this.players.identify(token, tc);
      const rating = me?.accountId != null ? me.rating : ELO_START;
      const free = this.bots.filter((b) => !b.busy);
      if (free.length === 0) return;
      const scored = await Promise.all(
        free.map(async (b) => ({
          bot: b,
          exists: (await this.store.accountById(b.accountId)) !== null,
          distance: Math.abs(
            ((await this.store.rating(b.accountId, tc))?.rating ?? ELO_START) - rating,
          ),
          tie: this.rng(),
        })),
      );
      // A bot the admin tool deleted plays no more.
      for (const s of scored) if (!s.exists) this.bots = this.bots.filter((b) => b !== s.bot);
      scored.sort((a, b) => a.distance - b.distance || a.tie - b.tie);
      // Another match may have taken a bot while this one awaited the store.
      const bot = scored.find((s) => s.exists && !s.bot.busy)?.bot;
      if (!bot || this.closed) return;
      const room = this.matchmaker.pairWithBot(token, tc, bot.token);
      if (!room) return;
      this.seat(bot, room);
    } catch (err) {
      console.error('bot match failed', err);
    } finally {
      this.pending.delete(token);
    }
  }

  private seat(bot: Bot, room: Room): void {
    const seat = room.seatOf(bot.token);
    if (!seat) return;
    bot.busy = true;
    const game = new BotGame(bot, room, seat, this.clock, this.rng, () => {
      bot.busy = false;
      this.games.delete(room.id);
    });
    this.games.set(room.id, game);
    room.connect(seat);
    void this.players.refreshSeat(room, seat);
    game.update();
  }

  close(): void {
    this.closed = true;
    for (const g of [...this.games.values()]) g.end();
    this.matchmaker.onLonely = null;
  }
}

type TimerName = 'move' | 'rematch' | 'leave' | 'away';

/** A bot seated in one room: reacts to the room's changes with timers, until it leaves. */
class BotGame {
  private timers = new Map<TimerName, TimerHandle>();
  private unwatch: () => void;
  private ended = false;
  /** `gameNumber:movesMade` of the turn a move is scheduled for. */
  private moveFor: string | null = null;
  /** The game number whose end was already handled (rematch or leave decided). */
  private decidedFor = 0;

  constructor(
    private readonly bot: Bot,
    private readonly room: Room,
    private readonly seat: Seat,
    private readonly clock: Clock,
    private readonly rng: Rng,
    private readonly onEnd: () => void,
  ) {
    this.unwatch = room.watch(() => this.update());
  }

  private set(name: TimerName, ms: number, fn: () => void): void {
    this.clear(name);
    const t = this.clock.setTimeout(() => {
      this.timers.delete(name);
      if (!this.ended) fn();
    }, ms);
    this.timers.set(name, t);
  }

  private clear(name: TimerName): void {
    this.clock.clearTimeout(this.timers.get(name));
    this.timers.delete(name);
  }

  /** Looks at the room after a change and schedules what the bot does next. */
  update(): void {
    if (this.ended) return;
    const snap = this.room.snapshot();
    const mark = this.room.markOfSeat(this.seat);
    const opponent = snap.players[mark === 'X' ? 'O' : 'X'];

    if (snap.phase === 'countdown' || snap.phase === 'playing') {
      // A game is on (or about to be): no leaving now. The server clock still flags the bot.
      this.clear('rematch');
      this.clear('leave');
      this.clear('away');
      if (snap.phase === 'countdown') return;
      const g = this.room.gameState();
      if (!g || g.status !== 'playing' || g.toMove !== mark) return;
      const key = `${snap.gameNumber}:${g.players[mark].movesMade}`;
      if (this.moveFor === key) return;
      this.moveFor = key;
      const remaining = remainingAt(g, mark, this.clock.now());
      const ms = thinkMs(this.room.timeControl, remaining, g.players[mark].movesMade, this.rng);
      this.set('move', ms, () => this.move());
      return;
    }

    this.clear('move');
    if (snap.phase === 'ended' && this.decidedFor !== snap.gameNumber) {
      this.decidedFor = snap.gameNumber;
      if (this.rng() < BOT_REMATCH_CHANCE) {
        this.set('rematch', 1500 + this.rng() * 2500, () => this.room.requestRematch(this.seat));
        this.set('leave', REMATCH_WAIT_MS, () => this.leave());
      } else {
        this.set('leave', 2500 + this.rng() * 3500, () => this.leave());
      }
    }

    // Between games (never before the first: the matchmaker's join deadline covers that), an
    // opponent who left isn't coming back for a rematch.
    if (snap.gameNumber > 0 && opponent.joined && !opponent.connected) {
      if (!this.timers.has('away')) this.set('away', OPPONENT_GONE_MS, () => this.leave());
    } else {
      this.clear('away');
    }
  }

  private move(): void {
    const g = this.room.gameState();
    const mark = this.room.markOfSeat(this.seat);
    if (!g || g.status !== 'playing' || g.toMove !== mark) return;
    this.room.move(this.seat, chooseMove(posOf(g), this.bot.strength, this.rng));
  }

  /** Leaves the room (its seat shows disconnected) and frees the bot. */
  private leave(): void {
    if (this.ended) return;
    this.end();
    this.room.disconnect(this.seat);
  }

  /** Stops every timer and listener and frees the bot. Safe to call more than once. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const t of this.timers.values()) this.clock.clearTimeout(t);
    this.timers.clear();
    this.unwatch();
    this.onEnd();
  }
}
