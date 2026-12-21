# Tic Tac Time

[![CI](https://github.com/asbjorngosvig/Tic-Tac-Time/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/asbjorngosvig/Tic-Tac-Time/actions/workflows/ci.yml)

Real-time, two-player tic-tac-toe with chess clocks and a rolling three-piece limit.

**Play it live: <https://tictactime.dk>**

- Chess clocks; only the player to move is ticking. In the default **Standard** time control
  each player starts with 10 s.
- After each non-winning move the mover gets an increment based on **their own** move number
  (Standard: moves 1–10 → +2 s, 11–30 → +1 s, 31+ → +0 s). See [Time controls](#time-controls).
- Each player has at most 3 pieces. Placing a 4th removes your oldest piece (which still counts
  as occupied, so you can't place on it). The UI never marks which piece is oldest.
- You win with three in a row, or when your opponent flags, resigns, or leaves the site for
  30 s (browsing other pages or watching another game doesn't count). There are no draws.

## Time controls

Picked when creating a game or searching for a quick match; a room keeps its control across
rematches. Presets are data (`TIME_CONTROLS` in `packages/shared/src/timeControl.ts`):

| id         | Name     | Start | Increment (by the player's own move number) | Label          |
| ---------- | -------- | ----- | ------------------------------------------- | -------------- |
| `bullet`   | Bullet   | 5 s   | +1 s on moves 1–10, then +0                 | `5 s · +1`     |
| `standard` | Standard | 10 s  | +2 s on 1–10, +1 s on 11–30, then +0        | `10 s · +2/+1` |
| `rapid`    | Rapid    | 30 s  | none                                        | `30 s · +0`    |

`standard` is the default (`DEFAULT_TIME_CONTROL`). Every schedule must end in a +0 phase (or
have no increment): there are no draws, so clocks have to run down eventually. A unit test checks
this for every preset. The client remembers the last choice in `localStorage`
(`ttt.timeControl`).

## Stack

| Package           | What                                                                             |
| ----------------- | -------------------------------------------------------------------------------- |
| `packages/shared` | Pure game logic (no I/O, no timers, time passed in) + zod protocol schemas       |
| `apps/server`     | Node + Socket.IO, server-authoritative rooms and clocks; serves the built client |
| `apps/client`     | Svelte 5 + Vite, plain DOM/CSS board                                             |

TypeScript strict end to end, pnpm workspaces, Vitest, ESLint + Prettier. The fonts (Silkscreen,
VT323; SIL OFL, licences in `apps/client/public/fonts/`) are bundled from `@fontsource`, so the
page loads nothing from third parties.

## Setup

Requires Node ≥ 22.13 (for the built-in `node:sqlite`) and pnpm 10 (`npm i -g pnpm` or `corepack enable pnpm`).

```bash
pnpm install
```

## Running

```bash
pnpm dev          # server on :3000 (tsx watch) + Vite on :5173 (proxies /socket.io)
pnpm dev:alt      # same on :3001 + :5174, for a second checkout running beside the first
```

Open http://localhost:5173, click **Create game**, and open the link in a second browser or a
private window. (Tabs in the same browser share the localStorage session token, so they are the
same player.) Or open http://localhost:5173/play in two browsers to be paired by the quick-match
queue.

Note: in dev the server restarts when its code changes, and rooms live in memory, so open games
are lost on restart.

### Production (single Node process)

```bash
pnpm build        # builds apps/client/dist and bundles apps/server/dist/index.js
pnpm start        # serves the client and Socket.IO on $PORT (default 3000)
```

Environment: `PORT` (default 3000), `HOST` (default `0.0.0.0`), `STATIC_DIR` (default
`apps/client/dist`), `TTT_DB_PATH` (SQLite file for accounts and ratings, default
`~/ttt-data/ttt.sqlite`; the folder is created on start), `TRUST_PROXY` (set to `1`, or the
number of proxies, behind a reverse proxy so per-IP rate limits read `X-Forwarded-For`; off by
default), `TTT_MAX_ROOMS` (default 5000; `room:create` then answers `SERVER_BUSY`), `TTT_BOTS`
(ladder bots in quick match; on by default, `0` turns them off, see
[Ladder bots](#ladder-bots)). `GET /healthz` returns `ok`. Rooms are kept in memory, so run one instance
(or add sticky sessions + a shared store before scaling out).

To deploy, `pnpm release` builds a self-contained `release/` folder (start it with
`node app.js`; no `node_modules` needed). There's also a `Dockerfile`. **[DEPLOY.md](DEPLOY.md)**
has step-by-step guides for shared Node hosting (Passenger), a VPS with Docker, and Railway,
plus backups and a launch checklist. The live site runs on a VPS with the kit in
**[deploy/](deploy/README.md)** (bootstrap script for Ubuntu 24.04 / Debian 13, Docker Compose
with Caddy for HTTPS and further websites, `deploy/update.sh` for updates, daily backups by cron).

```bash
pnpm backup       # dated copy of TTT_DB_PATH in TTT_BACKUP_DIR (default ~/ttt-backups), keeps 14
pnpm loadtest --url <url> --games 50   # simulated games; server needs TTT_LOADTEST=1 (DEPLOY.md)
pnpm bots:calibrate [games]   # ladder-bot move policy vs random / greedy / minimax, win rates
```

The privacy page (`/privacy`, linked in the footer) lists what is stored. Before launch, set
`CONTACT_EMAIL` in `apps/client/src/lib/site.ts` so it shows where to ask for account deletion.

Visit counts: set `GOATCOUNTER_CODE` in the same file to your GoatCounter site code (the `xyz` in
`xyz.goatcounter.com`). Page views are then counted on `SITE_HOST` (tictactime.dk) only, without
cookies or a third-party script; game ids and player names are replaced by `/game` and
`/profile/player`. The stats are on your GoatCounter dashboard. `null` turns counting off.

## Quality

```bash
pnpm test         # Vitest: shared unit tests + server integration tests
pnpm typecheck    # tsc for shared/server, svelte-check for the client
pnpm lint
pnpm format       # or format:check
```

Server integration tests use real Socket.IO clients against a real server, with an injected
`ManualClock` in place of `vi.useFakeTimers()`. Faking global timers would also freeze Socket.IO's
own heartbeats and I/O; the injected clock drives only game time (turn timers, countdown,
forfeit, cleanup).

## Sound

Move sounds are synthesised with Web Audio (a short wooden "thock" for a move, a double knock when
a move removes your oldest piece, a chime when the game ends). To use your own samples, drop
`move.mp3` (and optionally `capture.mp3`) into `apps/client/public/sounds/`. Use files you have
the rights to; the chess sites' own sound files are not bundled.

## Architecture

- **Server-authoritative.** Clients send intents only (`{ cell }`). The server validates each
  payload with zod, applies it with the shared logic, and broadcasts a full snapshot.
- **Clocks.** The server stores `remainingMs` per player plus `turnStartedAt`. When a move arrives
  it computes the elapsed time itself; a server timer ends the game the moment the active clock
  hits zero, so going silent doesn't stall the game.
- **Client clock display** interpolates from the last snapshot using a clock offset estimated
  from 5 pings on connect (lowest round trip wins), redrawn with `requestAnimationFrame`. Shows
  tenths below 10 s. It's cosmetic; the server decides.
- **Hidden information.** Snapshots contain cell contents and piece counts only, never the
  placement order, so the oldest piece can't be read from devtools either.
- **Seats & reconnection.** The client keeps a random session token in localStorage. Re-joining
  with the same token reclaims the seat. Clocks keep running while a player is away. A player
  with no socket connected at all (any page) forfeits after 30 s; one still on the site, on
  another page or watching another game, doesn't (the opponent sees "Away" without a countdown).
- **Room lifecycle.** `waiting → countdown (3 s) → playing → ended → (rematch) countdown …`. X is
  random in game 1 and swaps on each rematch. A room is deleted 60 s after both players have left
  (outside a running game), or after 10 min with no activity.
- **Matchmaking-ready.** `RoomManager` is transport-agnostic. A quick-match queue only needs to
  pair two sockets, call `rooms.create()`, and send both players the room id.

## Ladder bots

So a quick match always finds a game, the server runs a few **ladder bots**: registered accounts
with ordinary-looking names (no BOT tag) that it seats itself, without a socket
(`apps/server/src/bots/`).

- **When.** Someone who has waited **15 s** in one time control's queue with no human to pair
  with gets a bot (switching control starts the wait over). Two humans are always paired with
  each other first. The bot comes through the normal quick-match path, so the player sees an
  ordinary `queue:matched` and room.
- **Who.** 6 bots (names in `apps/server/src/bots/config.ts`), created on startup if missing (a name a human already registered is
  skipped). Each plays one game at a time; the free bot whose rating is closest to the player's
  is picked (500 for a guest). Nobody can log in as a bot: its password hash is unusable, and the
  server links a fresh random token to it on every start.
- **Rated like anyone.** A bot game is rated when the player is logged in (two different
  accounts in a matched room), casual for a guest. Bots are on the leaderboards.
- **Strength.** Around a 400–600 player: it mostly takes a win and blocks an immediate loss, but
  often enough misses one, plans poorly or plays a random move, and the bots differ a little.
  `pnpm bots:calibrate` plays the move policy against reference players without clocks:
  it beats a random mover about 93% of the time, wins about 26% against a greedy win/block
  player, and about 6% against a depth-7 minimax search. Tune `BASE_STRENGTH` in
  `apps/server/src/bots/policy.ts`.
- **Like a person at the board.** Think times are human (roughly 0.6–4.5 s, quicker on a low
  clock, now and then a long pause that can lose on time in Bullet); never instant. The server
  clock flags a bot like anyone else. After a game a bot asks for a rematch about 60% of the
  time, otherwise it leaves after a few seconds; it never resigns. A bot knows its own piece
  order (as a player remembers it); the server still never sends placement order to clients.
- **Ops.** `TTT_BOTS=0` turns bots off. `pnpm admin list` marks bot accounts with `bot`.

## Accounts and ratings

- **Pick a name and play as a guest, no sign-up.** Reading the site and watching games need no
  name. When you first act (create a game, take a free seat from a link, or search for an
  opponent) a small dialog asks for a name (3–16 letters, digits, `_`, `-`; reserved names and a
  small slur blocklist are refused); closing it cancels that action. That's all you need to
  play. The browser remembers it and sends it with its session token on every connect
  (`session:hello`). It shows in the header (click it to change name or log in) and on the
  clock faces. An unregistered name is only reserved while in use: nobody else can take it while
  any of your tabs is connected, or for 5 minutes after the last one disconnects (so a refresh
  doesn't lose it). No stats are kept for it.
- **Create an account to keep it.** On `/profile` you can turn the name you're using into an
  account by choosing a password (at least 8 characters). The name is then yours for good, and rated games, wins, losses and
  rating are saved. There is no reset: forget the password and the account is lost (the form
  says so). Passwords are hashed with scrypt (N = 2^16, r = 8, p = 1, stored with the hash as
  `scrypt$N$r$p$…` so older hashes still verify and are upgraded on login) and a random
  per-account salt, and compared in constant time; session tokens are stored as SHA-256 hashes.
- **Log in / log out.** Picking a registered name asks for its password; the right one links this
  browser's token to the account (other browsers stay logged in). Failed passwords are limited to
  5 a minute per name and 20 a minute per IP (`RATE_LIMITED`). Log out unlinks this browser and goes
  back to picking a name. Changing the password (with the old one) logs out every other browser;
  their open pages get `session:ended` and ask to log in again.
- **What's rated.** Quick-match games and **ranked** link games between two **different**
  registered, logged-in players, including rematches in the same room (decided when each game
  starts). In quick match, if either player is a guest the game is casual for both (the `/play`
  page says so). A link game is **casual** unless its creator picks **Ranked** (in the game's
  invite panel, next to the time control, until someone joins; needs an account; the front page
  has no Casual/Ranked choice, every new game starts casual). In a
  ranked room a guest can watch but not take the seat (`ACCOUNT_REQUIRED`), the same account
  can't take both seats (`SAME_ACCOUNT`), and a game starts only once both seated players are
  logged in (a player who logs out while waiting holds it up until they log back in). Wins by line, timeout, resignation and abandonment all count; a game that never
  started doesn't, and neither does one in which a player never made a move (like an aborted
  game on a chess site: the result stands, no rating changes, the result card says so).
- **Elo**, a separate rating per time control. Everyone starts at **500**. After each rated game:
  expected score `E = 1 / (1 + 10^((Rb − Ra) / 400))`, new rating `R + K·(S − E)` with `K = 32`,
  `S = 1` for a win and `0` for a loss, rounded to a whole number and never below **100**. Equal
  ratings move ±16; a 100-point favourite gains 12 for a win. The two changes mirror each other
  unless the floor kicks in. The leaderboard ranks every registered player with at least one
  rated game in that control (`packages/shared/src/elo.ts`).
- **Storage.** One SQLite file (Node's built-in `node:sqlite`) behind a `Store` interface
  (`apps/server/src/store/`), with tables for accounts (name, password hash and salt), linked tokens, ratings and rated
  games. Names in use without a password live only in memory.
  `TTT_DB_PATH` sets the file (default `~/ttt-data/ttt.sqlite`, outside the app and release
  folders). Tables are created and migrated on start. Back it up with `pnpm backup` /
  `node backup.mjs` (see DEPLOY.md).
- **Abuse limits.** Per IP: `room:create` 10/min, `name:set` 10/min, `account:register` 3/hour,
  `queue:join` 30/min (`RATE_LIMITED`), plus a room cap (`TTT_MAX_ROOMS`, `SERVER_BUSY`).
  Behind a proxy, set `TRUST_PROXY` so the IP is the player's, not the proxy's.
- **Moderation.** `pnpm admin list|rename|delete|block|unblock|blocked` (in `release/`:
  `node admin.mjs …`) edits the database at `TTT_DB_PATH` directly, also while the server runs.
  Blocked words live in the database and are checked on top of the built-in list. See
  [DEPLOY.md](DEPLOY.md#configuration).

## Protocol

Socket.IO events. Every client → server event takes a payload and an **ack callback**, answered
with `{ ok: true, ... }` or `{ ok: false, error }`. Malformed payloads get
`INVALID_PAYLOAD`; messages without an ack callback are ignored. Types live in
`packages/shared/src/protocol.ts`.

### Client → server

| Event              | Payload                                                                           | Ack (success)                                                                    | Errors                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room:create`      | `{ timeControl?, token?, ranked? }` (default `standard`, casual)                  | `{ ok, roomId }`                                                                 | `IN_GAME` + `roomId` (that token is seated in a countdown/running game), `ACCOUNT_REQUIRED` (ranked without an account), `RATE_LIMITED`, `SERVER_BUSY`, `INVALID_PAYLOAD` |
| `room:join`        | `{ roomId, token, watch? }` (token 16–128 chars; `watch`: don't take a free seat) | `{ ok, role, snapshot }`                                                         | `ROOM_NOT_FOUND`, `ACCOUNT_REQUIRED` / `SAME_ACCOUNT` (a seat in a ranked room), `INVALID_PAYLOAD`                                                                        |
| `room:timeControl` | `{ timeControl }` (creator, before anyone else joins)                             | `{ ok }`                                                                         | `LOCKED`, `NOT_A_PLAYER`, `NOT_IN_ROOM`, `INVALID_PAYLOAD`                                                                                                                |
| `room:ranked`      | `{ ranked }` (creator, before anyone else joins)                                  | `{ ok }`                                                                         | `ACCOUNT_REQUIRED` (to ranked as a guest), `LOCKED` (also quick-match rooms), `NOT_A_PLAYER`, `NOT_IN_ROOM`                                                               |
| `game:move`        | `{ cell: 0–8 }`                                                                   | `{ ok }`                                                                         | `NOT_YOUR_TURN`, `OCCUPIED`, `GAME_OVER`, `NOT_PLAYING`, `NOT_A_PLAYER`, `NOT_IN_ROOM`, `INVALID_PAYLOAD`                                                                 |
| `game:resign`      | `{}`                                                                              | `{ ok }`                                                                         | `NOT_PLAYING`, `GAME_OVER`, `NOT_A_PLAYER`, `NOT_IN_ROOM`                                                                                                                 |
| `rematch:request`  | `{}`                                                                              | `{ ok }` (starts when both asked)                                                | `NOT_ENDED`, `NOT_A_PLAYER`, `NOT_IN_ROOM`                                                                                                                                |
| `time:ping`        | `{ t0 }`                                                                          | `{ ok, t0, serverNow }`                                                          | `INVALID_PAYLOAD`                                                                                                                                                         |
| `queue:join`       | `{ token, timeControl? }`                                                         | `{ ok }`                                                                         | `IN_GAME` + `roomId` (seated in that countdown/running game), `INVALID_PAYLOAD`                                                                                           |
| `queue:leave`      | `{}`                                                                              | `{ ok }`                                                                         | `INVALID_PAYLOAD`                                                                                                                                                         |
| `game:live`        | `{ token }`                                                                       | `{ ok, roomId }` (the countdown/running game that token is seated in, or `null`) | `INVALID_PAYLOAD`                                                                                                                                                         |

Accounts, profiles and leaderboards (`SERVER_ERROR` if storage fails; `INVALID_PAYLOAD` for
malformed payloads):

| Event                    | Payload                                                | Ack (success)                                           | Errors                                                                       |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `session:hello`          | `{ token, name? }` (on every connect)                  | `{ ok, session: SessionView \| null, nameError }`       | (`nameError`: why the remembered name couldn't be taken back)                |
| `name:set`               | `{ token, name }`                                      | `{ ok, session }` (a new name while logged in logs out) | `NICKNAME_INVALID`, `NICKNAME_UNAVAILABLE`, `NAME_REGISTERED`, `NAME_IN_USE` |
| `account:register`       | `{ token, password }`                                  | `{ ok, session }`                                       | `NO_NAME`, `ALREADY_REGISTERED`, `PASSWORD_TOO_SHORT`, `NAME_REGISTERED`     |
| `account:login`          | `{ token, name, password }`                            | `{ ok, session }`                                       | `BAD_LOGIN` (unknown name or wrong password), `RATE_LIMITED`                 |
| `account:logout`         | `{ token }`                                            | `{ ok, session: null }`                                 |                                                                              |
| `account:changePassword` | `{ token, oldPassword, newPassword }`                  | `{ ok }` (other browsers are logged out)                | `NOT_REGISTERED`, `BAD_LOGIN`, `PASSWORD_TOO_SHORT`, `RATE_LIMITED`          |
| `profile:get`            | `{ nickname }` (case-insensitive)                      | `{ ok, profile: PublicProfile }`                        | `PLAYER_NOT_FOUND`                                                           |
| `leaderboard:get`        | `{ timeControl, limit? (1–100, 25), offset?, token? }` | `{ ok, timeControl, total, offset, entries, me }`       |                                                                              |

`SessionView = { name, registered }`. `PublicProfile` (registered names only) has
`ratings` per control (`{ rating, games, wins, losses } | null`) and the last 20 rated games
(`opponent`, `result`, `reason`, `ratingBefore`, `ratingAfter`, `endedAt`). Leaderboard `entries`
are players with a rated game in that control, best first, with `rank`; `me` is the caller's own
entry when the token is logged in with games in that control.

`role` is `"p1" | "p2" | "spectator"`. The first two distinct tokens get the seats; everyone else
spectates. A `watch: true` join never takes a free seat (it still takes back one the token holds):
the client joins that way until the visitor has a name.

### Server → client

`room:state` → `Snapshot`, sent to everyone in the room on every change:

```ts
{
  roomId: string;
  seq: number;                       // increases on every change; drop older snapshots
  timeControl: 'bullet' | 'standard' | 'rapid'; // details in TIME_CONTROLS; fixed per room
  serverNow: number;                 // server time when the snapshot was built
  phase: 'waiting' | 'countdown' | 'playing' | 'ended';
  countdownEndsAt: number | null;
  players: Record<'X' | 'O', {
    seat: 'p1' | 'p2';
    joined: boolean;
    connected: boolean;
    disconnectedAt: number | null;   // forfeit countdown start: no socket of the token connected
    remainingMs: number;             // as of turnStartedAt for the mover, else frozen
    movesMade: number;
    pieceCount: number;
    profile: { name: string; registered: boolean; rating: number | null } | null; // null = no name picked; Elo only when registered
  }>;
  board: ('X' | 'O' | null)[];       // 9 cells, no placement order
  toMove: 'X' | 'O';
  turnStartedAt: number | null;      // null unless playing
  lastMove: { by, cell, removed: number | null } | null;
  result: { winner: 'X' | 'O'; reason: 'line' | 'timeout' | 'resign' | 'abandon'; line? } | null;
  rematch: { p1: boolean; p2: boolean };
  gameNumber: number;
  forfeitMs: number;
  matched: boolean;                  // room came from the quick-match queue
  ranked: boolean;                   // ranked link game: accounts only, rated
  rated: boolean;                    // this game is rated (fixed at its start; before: will it be)
  ratingVoid: boolean;               // ended rated game didn't count: a player never moved
  ratingChange: Record<'X' | 'O', { before: number; after: number }> | null; // after a rated game
}
```

Live clock for the mover = `remainingMs − (serverTime − turnStartedAt)`.

`session:ended` → `{ reason: 'passwordChanged' }`, sent to every open socket of a token that
another browser's `account:changePassword` logged out.

Quick match:

- `queue:status` → `{ queued: boolean, waiting: number }`, sent to every queued socket whenever
  the number of distinct players searching **in its time control** changes (and `queued: false`
  to a socket that leaves).
- `queue:matched` → `{ roomId }`, sent to every queued socket of both paired players. The room
  already has their tokens in p1/p2 (longest-waiting player is p1), so they open `/game/:roomId`
  and `room:join` as usual; the countdown starts once both are connected.

There is one FIFO queue per time control, and players are only paired within the same control;
the matched room uses that control. Each queue is keyed by session token: several tabs with one
token count as one player and are never paired with each other. A token sits in one queue at a
time: queueing in another control (say from a second tab) moves the player, with all their
sockets, to the back of that queue. A socket leaves the queue on `queue:leave`, on `room:join`, and
on disconnect (the player stays queued while another of their sockets is).

Both matched players must connect within 15 s (`MATCH_JOIN_DEADLINE_MS`). If the room hasn't
started by then, the server sends `queue:noshow { roomId }` to everyone in it and deletes the
room; the client takes a player who showed up back to `/play`, which queues them again with a
"didn't show up" notice.
