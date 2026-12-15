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
  protocol.ts   zod schemas for client→server payloads (timeControlIdSchema), Snapshot/PlayerView types, ErrorCode,
                typed ClientToServerEvents / ServerToClientEvents
  *.test.ts     Vitest unit tests
apps/server/src/
  index.ts      entry: reads --port / PORT / HOST / STATIC_DIR, friendly EADDRINUSE message
  app.ts        createApp(): http server + sirv (serves the built client with a fallback for page
                routes) + Socket.IO + /healthz
  clock.ts      Clock interface; createSystemClock(); ManualClock (fake time for tests)
  room.ts       Room: time control (fixed per room), seats/tokens, phases (waiting→countdown→playing→ended), turn timer,
                30 s forfeit timer, rematch (swaps X/O), snapshot(), isExpired()
  roomManager.ts  create/get rooms, sweep expired rooms every 30 s. Doesn't depend on
                Socket.IO
  matchmaker.ts Matchmaker: one quick-match FIFO per time control, keyed by session token (member
                ids = socket ids; a token is in one queue at a time);
                pairs two distinct tokens → rooms.create() → claims p1/p2 → onMatched; 15 s join
                deadline → onNoShow + room removed. No Socket.IO
  socket.ts     event handlers; `handler()` wrapper validates with zod and always replies via
                the ack; ignores events with no ack callback
  test/         helpers.ts (harness: real server + real socket.io-client + ManualClock;
                h.queue() for queue clients), game.int.test.ts, queue.int.test.ts,
                timeControl.int.test.ts
apps/client/src/
  main.ts, App.svelte (header chips, mute toggle, page switch), app.css (pixel-arcade design
                system: colour tokens incl. `--a-*`, `--font-pixel` Silkscreen + `--font-term`
                VT323 (<link>ed in index.html), shared classes `.page .page-title .kicker .lede
                .panel .btn .btn.primary(.big) .btn.danger .chip .chip.locked .dither-top .blink
                .sr-only .tabular`). Reuse these instead of restyling per page.
  routes/       Landing (Create game + contents), Rules (/rules, figures built from shared
                incrementForMove), Reserved (/profile, /leaderboards, unknown paths: no fake data),
                Game (clock case, board, scoresheet, resign, invite), Queue (/play: searching
                screen, elapsed time, players searching, Cancel)
  components/   TimeControlPicker (radio group, bind:value; in CreateGame and Queue), Board,
                Clock (one chess-clock face; redraws every animation frame, tenths under 10 s),
                Piece (pixel X/O sprite used everywhere), PixelArrow, CreateGame, Countdown,
                ResultOverlay (docks below the board under 560px)
  lib/          socket.ts (one shared socket), timeControl.svelte.ts (last-picked control, in
                localStorage), queue.svelte.ts (quick-match store: join/leave,
                re-joins after reconnect, router.go('/game/:id') on queue:matched), room.svelte.ts (state store; rejoins on reconnect;
                triggers sounds), timeSync.ts (5 pings, keep the lowest-round-trip sample, estimate
                server-clock offset), session.ts (token in localStorage, read once per page load),
                sound.ts (bundled `lib/Sound/chess_move_sound.mp3` for moves, Web Audio
                synthesis as fallback and for the end sound), pixelFont.ts (bitmap text as SVG
                paths), router.svelte.ts (`page` getter + `link` click handler), format.ts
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
  Joining again with the same token reclaims the seat. A disconnected player's clock keeps
  running, and they forfeit after 30 s (`abandon`).
- **Colours:** X is random in game 1 (`pickFirstX` room option) and swaps on every rematch. Both
  players must request a rematch.
- **Cleanup:** a room is deleted 60 s after both players have left (when not mid-game), or after
  10 min of inactivity. Rooms are in memory only, so run a single process.
- Every client→server event uses a Socket.IO ack: `{ ok: true, ... } | { ok: false, error }`.
- **Time controls:** `room:create {timeControl?}`, `room:timeControl {timeControl}` (creator only, while waiting and before
  anyone else has joined; otherwise `LOCKED`) and `queue:join {token, timeControl?}` (default
  `standard`). The Snapshot carries `timeControl` (an id; clients look it up in `TIME_CONTROLS`).
  Room option `initialClockMs` (default `null`) overrides the start clock, for tests only.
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
pnpm test           # Vitest projects: shared + server (98 tests)
pnpm typecheck      # tsc for shared/server, svelte-check for client
pnpm lint           # ESLint 10 flat config (eslint.config.js)
pnpm format         # Prettier (+ svelte plugin); format:check in CI
pnpm build && pnpm start   # production: one Node process serving client + Socket.IO on $PORT
pnpm release        # build + assemble release/ (app.js → server.mjs with ALL npm deps bundled,
                    # public/, package.json, README.txt): copy it anywhere, `node app.js`, no
                    # install. scripts/release.mjs; Dockerfile runs it; deploy guide: DEPLOY.md
```

Run a single test file: `pnpm vitest run apps/server/src/test/game.int.test.ts`.

CI runs the same checks on push to `main` and on pull requests (`.github/workflows/ci.yml`, Node 22,
Ubuntu): typecheck, lint, format:check, test, build, plus a `pnpm release` smoke test that starts
`release/` without `node_modules` and checks `/healthz`, `/` and a Socket.IO handshake.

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
- Small text must stay readable: pixel-font text ≥ 0.75rem and ≥ 4.5:1 contrast (QA checks it).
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

Planned next: nickname accounts (no password, recovery code), Glicko-2 ratings per time control
from quick-match games only, Profile + Leaderboard pages, SQLite storage. Out of scope: chat.
