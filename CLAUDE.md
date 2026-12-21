# Tic Tac Time — context for Claude

Real-time two-player online tic-tac-toe with chess clocks and a rolling 3-piece limit.
TypeScript monorepo (pnpm workspaces): pure shared game logic, a Socket.IO server that has the
final say on game state, and a Svelte 5 client. See `README.md` for setup and the full message
list.

## Game rules (source of truth — implement exactly)

1. 3×3 board, X and O, X moves first. Three in a row wins (8 lines).
2. Chess clocks. Only the mover's clock runs. After a move: stop the clock, add the increment,
   start the opponent's clock. The room's **time control** sets the start clock and increment
   schedule; the default is **Standard**: 10.0 s each.
3. Increment by the **player's own** move number (X's 10th move = move 10, regardless of O).
   Standard: moves 1–10 → +2 s, 11–30 → +1 s, 31+ → +0 s. (The original spec said "global", but
   the user's clarification overrides it: count per player.) Other presets: **Bullet** 5 s, +1 s on
   moves 1–10, then +0; **Rapid** 30 s, no increment. Presets are data in `TIME_CONTROLS`; every
   schedule must end in a +0 phase (no draws, so clocks must run down), and a test enforces it.
4. Max 3 pieces per player. Placing a 4th removes that player's oldest piece as part of the move.
5. Clock reaching 0 → immediate loss.

How a move is resolved, in order: (a) check the target cell is empty (**the oldest piece still
counts as occupied**, so you can't place on the piece about to vanish) → (b) remove the oldest
piece if the player has 3 → (c) place → (d) check for a win → (e) if there is no win, add the
increment and switch turns. **No increment on a winning move.** No draws. A game ends only by a
line, timeout, resignation, or abandonment (30 s disconnected).

**The UI must never show which piece is a player's oldest.** The server also never sends
placement order to clients (only cell contents and `pieceCount`), so it can't be read from
devtools either. Keep it that way.

## Layout

```
packages/shared/src/
  rules.ts      Mark/Cell types, WIN_LINES, findWin, constants
  timeControl.ts  TimeControl data (TIME_CONTROLS: bullet/standard/rapid, DEFAULT_TIME_CONTROL),
                incrementForMove(tc, n), timeControlLabel ("10 s · +2/+1"), describeIncrements
  game.ts       GameState (carries its TimeControl) + pure functions: createGame(startedAt, tc),
                applyMove, checkTimeout, resign, abandon,
                remainingAt, msUntilTimeout. No I/O, no timers, no Date.now(): time is a parameter.
  protocol.ts   zod schemas for client→server payloads (timeControlIdSchema, account/profile/
                leaderboard schemas), Snapshot/PlayerView types, account views, ErrorCode,
                typed ClientToServerEvents / ServerToClientEvents
  elo.ts        basic Elo: ELO_START 500, ELO_K 32, ELO_FLOOR 100, expectedScore, eloUpdate,
                rateGame(winner, loser) → whole-number ratings, countsForRating(movesMade)
  account.ts    name rules (NICKNAME_RE, nicknameProblem: length/chars/reserved+blocklist,
                nicknameKey = lowercase, foldNickname; nicknameProblem(name, extraBlocked) also
                checks the DB blocklist on the server), PASSWORD_MIN 8 / PASSWORD_MAX,
                NAME_GRACE_MS (5 min), LOGIN_MAX_FAILURES 5 per LOGIN_WINDOW_MS (1 min)
  *.test.ts     Vitest unit tests
apps/server/src/
  index.ts      entry: reads --port / PORT / HOST / STATIC_DIR / TTT_DB_PATH (dbPath.ts, default
                ~/ttt-data/ttt.sqlite) / TRUST_PROXY / TTT_MAX_ROOMS, friendly EADDRINUSE
                message; imports quietSqlite first and loads the app dynamically;
                TTT_LOADTEST=1 → createApp({loadtest}): LOADTEST_RATE_LIMITS + /loadtest-stats,
                warns at startup and every 10 min
                TTT_TEST_CLOCK_MS=<ms> (testClock.ts; unset/empty = off, else a positive integer
                or startup fails) → roomOptions.initialClockMs for every room (increments still
                apply), for slow AI playtesters on a LOCAL server only; warns like TTT_LOADTEST
                TTT_BOTS (bots/config.ts parseBotsEnv: unset/1 = on, 0 = off, else startup
                fails) → createApp({bots}); logs the bot count
  admin.ts      `pnpm admin` / release `node admin.mjs`: list/rename/delete/block/unblock/blocked
                on the DB (logic in adminCommands.ts, tested; `list` marks bots); safe while the
                server runs
  clientIp.ts   parseTrustProxy(TRUST_PROXY) → hop count; clientIp(handshake, hops): socket
                address, or the X-Forwarded-For entry `hops` from the right, as a rateKey
                (::ffff:-mapped → IPv4, other IPv6 → its /64 prefix)
  rateLimit.ts  RateLimiter (sliding window per key, prunes idle keys), DEFAULT_RATE_LIMITS,
                createRateLimiters; one set per app, shared by PlayerService and socket.ts
  password.ts   PasswordHasher: scrypt N=2^16 r=8 p=1, hash column `scrypt$N$r$p$hex` (bare hex
                = legacy N=2^14), outdated() → re-hash on login, dummy hash at the same cost;
                every hash goes through a process-wide Semaphore(SCRYPT_CONCURRENCY = 2)
  quietSqlite.ts  drops node:sqlite's ExperimentalWarning (also a Vitest setup file)
  app.ts        createApp({store?, trustProxy?, rateLimits?, maxRooms?, scryptParams?, bots?}):
                bots off unless set (tests opt in; index.ts turns them on); http server + sirv (serves the built client with a fallback
                for page routes) + Socket.IO + /healthz; store defaults to in-memory SQLite
  store/        store.ts (async Store interface: accounts (`isBot`), tokens, ratings, rated games,
                leaderboards, createBotAccount/botAccounts); sqliteStore.ts (migration v5 adds
                accounts.is_bot; bots get BOT_PASSWORD, which never decodes, so no login;
                node:sqlite, loaded lazily via createRequire; migrations via PRAGMA
                user_version; ':memory:' in tests)
  names.ts      NameRegistry (unregistered names held per token while any socket is connected,
                plus a grace period)
  players.ts    PlayerService: hello/setName/register/login/logout/changePassword (take a
                Caller {member, ip}; per-IP limits; PasswordHasher), onSessionChanged, profile,
                leaderboard,
                identify(token, tc) → SeatProfile, refreshSeat, attachRoom (records rated games
                one at a time: rateGame → store.saveRatedGame → room.setRatingChange)
  handler.ts    handler(): validates with zod, always replies via the ack, supports async
                handlers (rejection → SERVER_ERROR); ignores events with no ack callback
  accountSocket.ts  session:hello, name:set, account:*, profile:get, leaderboard:get handlers
  clock.ts      Clock interface; createSystemClock(); ManualClock (fake time for tests)
  room.ts       Room: time control (fixed per room), `matched` flag, `ranked` (setRanked, canStart), seats/tokens, seat profiles,
                phases (waiting→countdown→playing→ended), turn timer, 30 s forfeit timer, rematch
                (swaps X/O), rated flag fixed at game start, onGameEnded, snapshot(), isExpired();
                for server-side players only: watch(fn) (extra change listener), gameState()
                (with piece order: never send it), markOfSeat(seat)
  roomManager.ts  create/get rooms, sweep expired rooms every 30 s, onRoomRemoved (remove,
                sweep, close). Doesn't depend on Socket.IO
  matchmaker.ts Matchmaker: one quick-match FIFO per time control, keyed by session token (member
                ids = socket ids; a token is in one queue at a time);
                pairs two distinct tokens → rooms.create() → claims p1/p2 → onMatched; 15 s join
                deadline → onNoShow + room removed. onLonely(token, tc) after BOT_MATCH_AFTER_MS
                (15 s) alone in one control's queue, then every BOT_RETRY_MS (3 s) while waiting;
                pairWithBot(token, tc, botToken) → a matched room like pair(). No Socket.IO
  bots/         ladder bots (see Architecture): config.ts (BOT_NAMES, BOT_COUNT 6, per-bot
                strength factors, BOT_MATCH_AFTER_MS, BOT_REMATCH_CHANCE, parseBotsEnv);
                policy.ts (pure: Pos/play/winningMoves/safeMoves, chooseMove with BotStrength,
                BASE_STRENGTH, reference players random/greedy/minimax, seededRng);
                botService.ts (BotService: accounts + tokens on startup, matchLonely → closest
                rating, one BotGame per seated bot with all its timers; thinkMs);
                calibration.ts (playMatch) + calibrate.ts (`pnpm bots:calibrate`);
                policy.test.ts
  socket.ts     room/game/queue event handlers; refreshes a seat's profile on every room:join
  test/         helpers.ts (harness: real server + real socket.io-client + ManualClock;
                createHarness(roomOpts, appOpts): per-IP action limits OFF and cheap scrypt by
                default since every client is 127.0.0.1; h.browser(token, headers) for
                X-Forwarded-For;
                h.queue() for queue clients, h.call(event, payload), h.browser(token?), h.named(name), h.account(name, password),
                h.quickMatch(tokenA, tokenB)), game/queue/timeControl/accounts/ratings/ranked/
                hardening/bots .int.test.ts (bots: createHarness({}, {bots: {rng, names, count}}),
                then await h.app.bots.ready)
apps/client/src/
  main.ts (imports the self-hosted @fontsource fonts; no Google Fonts, licences in
                public/fonts/), App.svelte (header chips, mute toggle, page switch, quiet
                Privacy footer link), app.css (pixel-arcade design
                system: colour tokens incl. `--a-*`, `--font-pixel` Silkscreen + `--font-term`
                VT323 (<link>ed in index.html), shared classes `.page .page-title .kicker .lede
                .panel .btn .btn.primary(.big) .btn.danger .chip .chip.locked .dither-top .blink
                .sr-only .tabular .field .input .field-hint .field-error`). Reuse these instead
                of restyling per page.
  routes/       Landing (Create game + contents), Rules (/rules, figures built from shared
                incrementForMove), Profile (/profile: unregistered → add-a-password form + Log in;
                registered → own profile + change password + log out; /profile/:name: anyone
                registered),
                Leaderboards (tabs per control, one ranked table, own row
                highlighted), Privacy (/privacy: what's stored, storage keys, deletion
                contact from lib/site.ts CONTACT_EMAIL, TODO for the owner), Reserved (404 only),
                Game (clock case, board, scoresheet, resign, invite), Queue (/play: searching
                screen, elapsed time, players searching, Cancel)
  components/   OptionPicker (generic pixel radio group) → TimeControlPicker (in CreateGame and
                Queue) and RankedPicker (Casual/Ranked: only in the waiting game's invite panel; every created game
                starts casual), Board,
                Clock (one chess-clock face; redraws every animation frame, tenths under 10 s),
                Piece (pixel X/O sprite used everywhere), PixelArrow, CreateGame, Countdown,
                ResultOverlay (docks below the board under 560px; rating change after rated
                games), ProfileView (ratings + recent rated games), NameDialog (choose a
                name / log in / change name; opened by player.requireName() when acting:
                create, take a seat, queue; or from the header chip; always closable),
                RatedNote (on /play: rated or casual)
  lib/          account.svelte.ts (`player`: this browser's name/session, remembered in
                localStorage 'ttt.name' and re-sent via session:hello on every connect;
                setName/login/register/logout/changePassword, openDialog; fetchProfile, fetchLeaderboard, error texts), socket.ts (one shared socket), timeControl.svelte.ts (last-picked control, in
                localStorage), liveGame.svelte.ts (`game:live` → the
                "Back to your game" bar in App.svelte), queue.svelte.ts (quick-match store: join/leave,
                re-joins after reconnect, router.go('/game/:id') on queue:matched), room.svelte.ts (state store; rejoins on reconnect;
                triggers sounds), timeSync.ts (5 pings, keep the lowest-round-trip sample, estimate
                server-clock offset), session.ts (token in localStorage, read once per page load),
                sound.ts (bundled `lib/Sound/chess_move_sound.mp3` for moves, Web Audio
                synthesis as fallback and for the end sound), pixelFont.ts (bitmap text as SVG
                paths), router.svelte.ts (`page`/`gameId`/`profileName` getters + `link` click
                handler), format.ts (clock, date, rating delta)
```

## Architecture rules

- **The server decides everything.** Clients only send intents (`game:move {cell}`,
  `game:resign`, `rematch:request`). The server validates, applies the shared logic, and
  broadcasts a full `room:state` snapshot on every change (`seq` only ever increases; the client
  drops older snapshots).
- **The server owns the clocks:** it stores `remainingMs` per player plus `turnStartedAt`, and
  computes elapsed time itself. A server timer flags the mover at exactly 0, so going silent
  can't stall a game. `applyMove` checks for a timeout first, so a move that arrives late is
  rejected with `GAME_OVER`.
- **The client clock is cosmetic:** displayed time = `remainingMs − (serverNow() −
turnStartedAt)`, where `serverNow()` is local time plus the estimated offset.
- **Seats:** the first two distinct session tokens get p1/p2; everyone after that is a spectator.
  A client without a name joins with `watch: true` (never takes a free seat) and is asked for a
  name; reading pages and watching need none.
  Joining again with the same token reclaims the seat. A disconnected player's clock keeps
  running, and they forfeit after 30 s (`abandon`) only while **no socket with their token is
  connected to the server at all** (socket.ts tracks tokens per socket from any event's
  `token`; `Room.isOnline`/`setOnline`). Browsing other pages or watching another game isn't
  away: the opponent sees "Away" without a countdown (`disconnectedAt` null).
- **Colours:** X is random in game 1 (`pickFirstX` room option) and swaps on every rematch. Both
  players must request a rematch.
- **Cleanup:** a room is deleted 60 s after both players have left (when not mid-game), or after
  10 min of inactivity. Rooms are in memory only, so run a single process.
- Every client→server event uses a Socket.IO ack: `{ ok: true, ... } | { ok: false, error }`.
- **Time controls:** `room:create {timeControl?}`, `room:timeControl {timeControl}` (creator only, while waiting and before
  anyone else has joined; otherwise `LOCKED`) and `queue:join {token, timeControl?}` (default
  `standard`). The Snapshot carries `timeControl` (an id; clients look it up in `TIME_CONTROLS`).
  Room option `initialClockMs` (default `null`) overrides the start clock, for tests only.
- **Casual / Ranked link games:** `room:create {…, ranked?}` (default casual; ranked needs the
  token to have an account, else `ACCOUNT_REQUIRED`) and `room:ranked {ranked}` (same lock as
  `room:timeControl`; switching to ranked needs an account; quick-match rooms → `LOCKED`). The
  Snapshot carries `ranked`. In a ranked room `room:join` refuses a new seat to a guest
  (`ACCOUNT_REQUIRED`) or to the other seat's account (`SAME_ACCOUNT`); the client then joins
  with `watch` and its "Play <name>" button says "Account needed" (`room.seatBlock`,
  `player.requireAccount()` → NameDialog's `account` mode: name + password creates an account).
  `Room.canStart()` holds the countdown until both seats are two different accounts, and
  `setProfile` cancels a running countdown if one logs out (logout, name change,
  `session:ended`); that player sees "Ranked: account needed" + Log in.
- **One live game per player:** `room:create {timeControl?, token?}` is refused with `IN_GAME`
  (+ `roomId`) while that token holds a seat in a countdown/running game, like `queue:join`; the
  client then goes to that game with a flash "You're still in this game" (`backToLiveGame` in
  room.svelte.ts; no second "Back to your game" link on the page). `game:live {token}` →
  `{roomId | null}` names that game: the client (`lib/liveGame.svelte.ts`) asks on connect, on
  every page change and every 5 s while away, and shows a "Back to your game" bar under the
  header on any other page. If that game ends while you're elsewhere, the bar becomes
  "Game over · See result" (dismissable) until you open the game.
- **Screen readers:** Game.svelte has a polite live region (game start, the opponent's move as
  "square N", whose turn); the result card's heading takes focus when a game ends. Placements
  only: never announce which piece is oldest or about to vanish.
- **Ladder bots (`apps/server/src/bots/`):** registered accounts (`is_bot`) with ordinary names
  (no BOT tag, on the leaderboards) that the server seats itself, without a socket. A player
  alone in one control's queue for 15 s gets the free bot closest to their rating
  (`Matchmaker.onLonely` → `BotService` → `pairWithBot`): the client sees a normal
  `queue:matched`, and the usual rated rule applies (logged-in player → rated; guest → casual).
  Humans always pair with each other first. One game per bot. A `BotGame` watches the room
  (`Room.watch`), reads `gameState()` (a bot knows the piece order, like a player remembering
  it; it never reaches clients) and moves after a human think time (`thinkMs`, ≥ 250 ms, faster
  on a low clock, rare long pauses that can flag in Bullet). The server clock flags bots as
  usual; bots never resign. After a game: rematch request ~60%, else leave after 2.5–6 s; leave
  30 s after asking if no rematch starts, or 5 s after the opponent left between games. Every
  timer is cleared when the bot leaves or the room is removed (`onRoomRemoved`). Bot tokens are
  random per start (old ones unlinked); the password hash is unusable. `TTT_BOTS=0` = off.
  Strength (`BASE_STRENGTH`) is tuned with `pnpm bots:calibrate`: ~98% vs random, ~50% vs
  greedy win/block, ~20% vs depth-7 minimax (no clocks).
- **Quick match:** `queue:join {token, timeControl?}` / `queue:leave {}`; players are paired only
  within the same time control. The server sends `queue:status {queued, waiting}` (that control's
  count) to queued sockets and `queue:matched {roomId}` to both
  players' sockets. The room's seats are pre-claimed for the two tokens; clients then use the normal `room:join`.
  Leaving: `queue:leave`, `room:join`, or disconnect (if no other socket with that token is
  queued). `queue:join` is refused with `IN_GAME` while the token holds a seat in a
  countdown/running game. A matched room that hasn't started within 15 s
  (`MATCH_JOIN_DEADLINE_MS`) is deleted and `queue:noshow {roomId}` is sent to whoever is in it;
  the client sends players back to `/play`, which re-queues them. A room still counting down at
  the deadline is re-checked every `MATCH_RECHECK_MS` (1 s) until it is playing, so a drop-out
  during that countdown is still called off, after a `MATCH_REJOIN_GRACE_MS` (5 s) grace period
  so a refresh doesn't kill the match. `MATCH_JOIN_DEADLINE_MS` lives in `@ttt/shared`. At pairing time the matchmaker drops queued tokens
  that hold a seat in a live game (`onDropped` → `queue:status {queued:false}`; the client
  re-joins and gets `IN_GAME`). The client remembers the last matched room id
  (`sessionStorage['ttt.lastMatchedRoom']`, cleared once it sees that game start) so a missing
  room with that id reads "Match expired".

## Commands

```bash
pnpm install
pnpm dev            # server :3000 (tsx watch, --port 3000) + Vite :5173 (proxies /socket.io)
pnpm dev:alt        # server :3001 + Vite :5174 (`--mode alt` → apps/client/.env.alt), for a
                    # worktree running beside the main checkout's `pnpm dev`
pnpm test           # Vitest projects: shared + server (251 tests)
pnpm admin list     # moderate registered names (rename/delete/block); uses TTT_DB_PATH
pnpm typecheck      # tsc for shared/server, svelte-check for client
pnpm lint           # ESLint 10 flat config (eslint.config.js)
pnpm format         # Prettier (+ svelte plugin); format:check in CI
pnpm build && pnpm start   # production: one Node process serving client + Socket.IO on $PORT
pnpm release        # build + assemble release/ (app.js → server.mjs with ALL npm deps bundled,
                    # admin.mjs, public/, package.json, README.txt): copy it anywhere, `node app.js`, no
                    # install. scripts/release.mjs; Dockerfile runs it; deploy guide: DEPLOY.md
                    # deploy/: VPS kit (bootstrap.sh, compose.yml with Caddy, update.sh,
                    # install-cron.sh), see deploy/README.md; .github/workflows/image.yml → GHCR
pnpm backup         # scripts/backup.mjs (also release/backup.mjs): VACUUM INTO a dated copy of
                    # TTT_DB_PATH in TTT_BACKUP_DIR (~/ttt-backups), keeps TTT_BACKUP_KEEP (14)
pnpm loadtest --url <url> --games 50   # scripts/loadtest.mjs: simulated games, move latency,
                    # errors, server RSS/CPU. Needs TTT_LOADTEST=1 on the server (lifts per-IP
                    # limits, adds /loadtest-stats; test only, never left on). DEPLOY.md "Load testing"
pnpm bots:calibrate # ladder-bot policy vs random/greedy/minimax (no clocks), win rates
pnpm selfplay       # scripts/selfplay.mjs: rule checker. Starts the built server on 127.0.0.1:3997
                    # (TTT_LOADTEST=1, TTT_BOTS=0, scratch DB), bots play ~320 games (all controls, link + queue,
                    # resign/rematch/flag/abandon, clock pressure, racing/illegal moves, API fuzz) and
                    # every room:state is checked against its own model of the rules. --games,
                    # --concurrency, --seed; --entry <bundle> runs a mutated copy (checker self-test).
                    # Local only. Exit 1 on any violation; report.json + server.log in the temp dir
```

Run a single test file: `pnpm vitest run apps/server/src/test/game.int.test.ts`.

CI runs the same checks on push to `main` and on pull requests (`.github/workflows/ci.yml`, Node 22,
Ubuntu): typecheck, lint, format:check, test, build, plus a `pnpm release` smoke test that starts
`release/` without `node_modules` and checks `/healthz`, `/` and a Socket.IO handshake.

- **Names and accounts (like a chat room):** you pick a name to play (3–16 `[A-Za-z0-9_-]`,
  case-insensitive, reserved names + small slur blocklist); no sign-up. The client remembers it
  and sends `session:hello {token, name}` on every connect. An unregistered name lives only in
  memory (`NameRegistry`): taken while any socket of its token is connected, then for 5 min
  (`NAME_GRACE_MS`). `name:set` → `NAME_REGISTERED` (log in instead) or `NAME_IN_USE`.
  `account:register {password}` (≥ 8 chars) makes the current name an account: stats are saved
  from then on. `account:login` links the token (other tokens stay logged in); failures are
  limited to 5/min per name and 20/min per IP (not per socket: reconnecting doesn't reset it).
  Each attempt counts BEFORE hashing (a success is taken back with `RateLimiter.undo`), so a
  parallel burst is refused at the limit. `account:logout` unlinks; picking another name
  while logged in also logs out. `account:changePassword` (old + new) logs out every other
  token; their open sockets (Socket.IO room `tok:<sha256>`) get `session:ended
{reason:'passwordChanged'}` and the client drops to logged out with one line in the dialog,
  leaving the queue. No recovery codes and no reset: a forgotten password means a lost account. The server
  stores scrypt hashes with per-account salts and SHA-256 hashes of tokens, never raw values,
  and never logs or returns passwords. Seat profiles refresh when a session changes.
- **Abuse limits (per IP, `RATE_LIMITED`):** `room:create` 10/min, `name:set` (and a hello that
  takes a new name) 10/min, `account:register` 3/hour (counted only once the password passes
  validation), `queue:join` 30/min. `TTT_MAX_ROOMS` (default 5000) caps rooms for
  `room:create` (`SERVER_BUSY`, after a sweep); matchmaker rooms aren't capped. The IP is
  `clientIp(socket.handshake, TRUST_PROXY)`.
- **Moderation:** `pnpm admin` works on the DB directly. Blocked words are stored folded in the
  `blocked_words` table (migration v4) and read on every `name:set` (no cache, so the admin tool
  takes effect immediately). `delete` removes the account's tokens, ratings and every rated game
  it played; opponents keep their rating but games/wins/losses are recounted from the games left
  (a row with none left is removed). A rated game that ends after a player was deleted isn't
  recorded (`recordRated` checks both accounts still exist).
- **Ratings:** basic Elo per time control: start 500, K = 32 for everyone, rounded to whole
  numbers, floor 100 (equal ratings → ±16). A game is rated only in a `matched` (quick-match)
  or `ranked` (link, creator's choice) room with two **different** registered, logged-in players
  seated, decided when each game starts (rematches included). In quick match an opponent without
  an account → unrated for both; a ranked room never seats a guest. Casual link games are never
  rated. The leaderboard
  ranks every registered player with at least one rated game in that control (no provisional
  state). Each rated game is stored with both players'
  before/after ratings. A rated game in which a player never moved doesn't count
  (`countsForRating` in elo.ts, like an aborted game on a chess site): the result stands, no
  rating changes, the Snapshot has `ratingVoid: true` and the result card says "Not rated".
- **Storage:** `Store` interface (async, so MySQL can replace it); the SQLite file is at
  `TTT_DB_PATH`, default `~/ttt-data/ttt.sqlite` (outside any deploy folder; Docker uses
  `/data/ttt.sqlite`). Tests use `:memory:`. Still one process.

## Conventions

- Strict TypeScript everywhere (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`): use
  `import type` for type-only imports. Relative imports inside shared/server use the `.js`
  extension; the client imports `lib/*` without one.
- `@ttt/shared` ships TypeScript source (no build step). Vite and tsx consume it directly, and
  tsup bundles it into `apps/server/dist` (`noExternal`).
- Game logic belongs in `packages/shared` as pure functions with tests. `Room` handles only
  orchestration and timers.
- Server tests: drive time with `h.clock.advance(ms)` (ManualClock). **Don't use
  `vi.useFakeTimers()`**: it freezes Socket.IO's own heartbeat and network timers. Use
  `client.waitFor(pred)` to wait for broadcasts. Room options (e.g. `initialClockMs`,
  `forfeitMs`) can be overridden with `createHarness({...})`.
- Client state uses Svelte 5 runes (`$state`, `$derived`, `$effect`) in `.svelte.ts` classes.
- Prettier: single quotes, semicolons, width 100, trailing commas.

## Gotchas

- pnpm was installed with `npm i -g pnpm@10` because corepack fails on this machine (EPERM plus
  outdated signing keys).
- TypeScript is pinned to `~6.0` because typescript-eslint doesn't support TS 7 yet. Client and
  server declare it too: otherwise pnpm auto-installs TS 7 as the peer of svelte-check/tsup and
  `svelte-check` refuses to run.
- `esbuild` is allowed to run its install script via `onlyBuiltDependencies` in
  `pnpm-workspace.yaml`.
- The dev server port is pinned with `--port 3000` (which overrides `PORT`) because preview
  tools set `PORT`. In production it reads `PORT`.
- `EADDRINUSE` on 3000/5173 means another `pnpm dev` is still running somewhere.
- Changing server code in dev restarts it (tsx watch), and **all rooms are lost**, so open game
  links show "Game not found". Create a new game.
- Tabs in the same browser share the localStorage token, so they're the same player. Test with
  a second browser or a private window.
- Background tabs pause `requestAnimationFrame`, so their clock display freezes until the tab is
  visible again. That's expected; the server keeps timing correctly.
- The move sound is a bundled sample the user added on purpose (`lib/Sound/`); don't remove or
  replace it.
- Line endings: `.gitattributes` forces LF (the machine has `core.autocrlf=true`); Prettier
  fails on CRLF files, so run `pnpm format` if a merge leaves CRLF behind.
- If you add a localStorage/sessionStorage key or store a new kind of data, update
  `routes/Privacy.svelte`.
- Small text must stay readable: pixel-font text ≥ 0.75rem and ≥ 4.5:1 contrast (QA checks it).
- `node:sqlite` needs Node ≥ 22.13 (no flag) and prints an ExperimentalWarning; `quietSqlite.ts`
  filters it. Keep `sqliteStore.ts` loading it through `createRequire`, not a static import: the
  bundler hoists static imports above the filter. tsup `target: 'node22'`, `splitting: false`.
- **Behind a reverse proxy set `TRUST_PROXY` to exactly the number of proxies** (usually 1).
  Fewer → every player has the proxy's IP and shares one rate-limit budget; more (or set when
  clients connect directly) → the IP is spoofable via X-Forwarded-For.
- Memory: idle ~55–60 MB plus at most 2 × 64 MiB of scrypt during logins (~190 MB peak).
- The SQLite connection sets `busy_timeout = 5000` (and WAL for files) so the admin tool can
  write while the server runs; keep server transactions synchronous (no `await` inside) so
  locks are held only briefly.
- Integration tests all connect from 127.0.0.1: per-IP action limits are off in the harness
  unless a test passes `rateLimits`; the login limits stay on.
- Testing rated games in one browser: use different origins for separate tokens, e.g.
  `localhost:5174`, `[::1]:5174`, `third.localhost:5174`. Point `TTT_DB_PATH` at a scratch file
  so test accounts don't land in `~/ttt-data`.
- Deploying: exactly ONE instance (rooms are in memory; long-polling works without sticky
  sessions only for that reason), and the DB file (`TTT_DB_PATH`) must live outside the deploy
  folder so uploading a release can't overwrite it. The server bundle inlines every npm dep
  (tsup `noExternal: [/.*/]` + a `createRequire` banner); a new native dep (e.g.
  better-sqlite3) must be made `external` and installed on the host, see DEPLOY.md.

## Status

The MVP is complete and verified: unit and integration tests pass, lint, format and type checks
are clean, and it's been played in a browser on both the dev and production builds (create/join
by link, countdown, moves, removal, increments, timeout, resign, rematch with colour swap,
reconnect after a refresh, spectators).

Quick match (`/play`) is built and verified in a browser (two players queue → same game →
starts; Cancel; no-show → back to searching; late arrival → "Match expired"). The front page has
a **Find opponent** button next to Create a game (both share the picker's time control), and
`/play` uses the pixel-arcade design (clock-case readout, scanner animation, status note).

The whole client uses the pixel-arcade design (front page, header, game, rules, reserved pages).

Time controls (Bullet / Standard / Rapid) are built and verified in a browser: picker on create
and `/play`, bullet and rapid games, a bullet queue match, and no cross-control matching.

Accounts, Elo ratings and leaderboards are built and verified in a browser. Names work
like a chat room: the name dialog on first visit, a name in use refused on a second origin,
both names on the clock faces in a casual quick match, both players adding a password, a rated
bullet match (500 → 516 / 484 on the faces, "−16 · opponent +16" on the result card, both
ranked on the leaderboard), a wrong then right password logging in on a third
origin with the saved stats, and logging out back to the name dialog. The release
bundle runs without node_modules and creates the DB at the default path. Out of scope: chat.

Casual / Ranked link games are built and verified in a browser (phone and desktop): a guest
picking Ranked gets the create-account dialog, a ranked room refuses a guest seat ("Play Annie ·
Account needed") until they create an account, a rated private game (516 / 484), "Not rated"
with no moves, and a creator who logs out holds the game until they log back in. "New game" on
the result card joins quick match in that game's time control (no separate "Find a new
opponent" link).

Ladder bots are built and verified in a browser on a dev server with a scratch DB: queueing
alone in Rapid gave a bot ("LunaPlays") after 15 s, casual for a guest; the bot blocked, won on
time, asked for a rematch (colours swapped, it opened as X) and later left; after adding a
password, a rated Rapid game against another bot moved the ratings 500 → 484 / 516 and both
showed on the leaderboard; `pnpm admin list` marks the bots. The bots were later renamed to the owner's names
(BillyTheButcher9, Tractor65, lowmastaplaya, lowbob99, YellowSupercar, SM-65B-Atlas; 6 bots).
