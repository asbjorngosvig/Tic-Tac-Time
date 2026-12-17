# Playtest report, round 2: 2026-12-17

Local only: `pnpm dev:alt` (5174/3001) from the `playtest-2` worktree, scratch `TTT_DB_PATH`,
`TTT_TEST_CLOCK_MS=600000`, then a restart with `20000` for the timeout game. Players: Alice
(`localhost:5174`), Bobby (`[::1]:5174`), Carol (`third.localhost:5174`), plus a fresh visitor on
`fourth.localhost:5174`. Each origin's storage was cleared first, so every player started as a
first-time visitor. Desktop pane ~800×609; phone 375×812; dark and light.

Testing stopped at 65% of the 5-hour plan budget, so a few things were not covered (see the end).

Severity: **high** = loses a game or data, **medium** = real users will hit it, **low** = polish.

## Bugs

1. **[Fixed]** **"Create a game" while seated in a live game silently forfeits that game**: medium.
   Steps: Alice and Bobby start a link game, and Alice moves. Bobby clicks the header logo (no
   warning), then **Create a game** on the front page. What happened: Bobby gets a new waiting
   room straight away. In the first game Alice sees "Bobby · Away · forfeits in 30s", and Bobby
   then loses by abandonment without ever seeing a warning. Expected: the same protection as quick
   match (`IN_GAME` plus "Back to your game"), or at least a confirm saying "You're in a game
   against Alice: leave it?". `room:create` doesn't check whether the token holds a live seat,
   but `queue:join` does.
2. **[Fixed]** **Leaving a live game through in-app links gives no warning and no way back**: medium.
   Steps: during a game, click the "Tic Tac Time" header logo. What happened: the front page shows nothing about the running game. The
   socket stays connected, so the opponent doesn't even see "Away", but the leaver's clock keeps
   running. With real clocks (5–30 s) that's a loss on time within seconds. Expected: a confirm
   before leaving, or a "You're playing Alice: back to game" bar on every page while seated.
   (The header **Rules** link and "Full rules" open in a new tab, which is good.)
3. **[Fixed]** **Keyboard focus is lost after every move**: medium (accessibility). Steps: Tab to a square,
   then press Enter. What happened: the piece is placed, the square becomes disabled and
   `document.activeElement` becomes `<body>`. On your next turn you have to Tab from the top of the
   page again (5+ presses per move, under a running clock). Expected: focus stays on the board
   (on the square, or move it to the nearest enabled square when your turn comes back). Arrow
   keys still do nothing (#22 in round 1). Together these make keyboard play much slower than
   mouse play.

## Confusing UX

4. **[Fixed]** **A server restart mid-game shows "GAME NOT FOUND: does not exist or has expired"**: medium
   for production. Steps: restart the server (any deploy does this) while a game runs. What
   happened: after reconnecting, both players get the generic not-found page. Expected: wording
   that says the server restarted and the game was lost ("The server restarted, sorry: this game
   was lost"), or a heads-up before deploys. Known limitation (rooms are in memory), but the
   message blames the user's link.
5. **[Fixed]** **"Waiting for players" shown to a visitor while one player is already waiting**: low.
   Steps: open someone's invite link without a name and close the name dialog. What happened: the
   status line says "WAITING FOR PLAYERS" next to a Play button, and the empty seat is labelled
   "PLAYER O". Expected: "Alice is waiting for an opponent" plus a "Play Alice" button, which tells
   the invited friend exactly what to do.
6. **[Fixed]** **Loser's own result line uses their own name**: low. Timeout as Bobby: "YOU LOSE · Bobby ran
   out of time." The same applies to "Alice resigned." when you are Alice. Expected: "You ran out
   of time." / "You resigned." for yourself; names only for the opponent and for spectators (round
   1 #6 fixed the X/O part; this is the leftover).
7. **[Fixed]** **The login dialog offers "Pick a different name" to someone who never picked one**: low.
   Steps: a fresh visitor clicks the header **Log in** chip. The dialog ("WELCOME BACK · LOG IN")
   has "Pick a different name" as the way out. Expected: "Play as a guest" or "Choose a name
   instead".
8. **[Fixed]** **Rematch request says "Your opponent wants a rematch"**: low. Names are used everywhere else
   now; "Alice wants a rematch. Colours swap." would match.
9. **Create account: a password mismatch highlights the wrong field**: low. Steps: /profile, type
   two different passwords, then Create account. What happened: the first field gets the red border.
   The error "The two passwords don't match." appears below the long no-recovery warning box,
   far from the fields. Expected: mark the second field and put the error right under it.
10. **[Fixed]** **The guest /profile page is text-heavy**: low (taste; the owner dislikes long text). Above the
    form: "You're playing as a guest: your name is only yours while you're online. Create an
    account to keep it for good: quick matches between two players with accounts are rated, and
    your wins, losses and rating are saved for each time control." The form then repeats the
    no-recovery warning in a box. Could be one line, e.g. "Add a password to keep Alice and get
    rated quick matches."
11. **The scoresheet blanks out at game over**: low. MOVE / INCR. / TO MOVE all become "—" when
    the game ends, so you can't see how many moves the game lasted. Showing the final move number
    (or nothing at all) would look less like an error.

## Visual / layout

12. **[Fixed]** **Phone header: "LOG IN" wraps to two lines** (375×812, no name yet): low. The chip renders as
    "LOG / IN" between Rules and Sound on, and "SOUND ON" sits close to the right edge.
13. **"ROOM HKK6NYEB" on the not-found page is shown upper-case**, but room ids are case-sensitive
    (`hKK6nYeb`). Someone reading the id out would give the wrong one: low.
14. **The result card's own height changes when a rematch is requested**: low. The opponent's card
    switches from two side-by-side buttons to stacked "Accept rematch / New game" plus a two-line
    note, so the card jumps. After you click Rematch yourself, "New game" turns into the filled
    primary button, which looks like the suggested action while you're waiting for a rematch.

## Nice-to-haves

15. A persistent "in a game" indicator in the header while seated (ties into #1 and #2).
16. Spectators: say "Alice to move" instead of "O to move" in the status line.

## Checked and fine

- **Name on action**: Create a game → name dialog (focused, Enter submits) → game created in one
  go. Invite link → dialog; closing it (✕ or Escape) leaves you watching with a **Play** button,
  and Play → name → seated, countdown starts. "Name in use" is refused clearly.
- **Watching without a name**: /rules and game pages open with no dialog; the spectator sees names
  on the clock faces, a SPECTATING tag, "BOBBY WINS / Alice resigned." Their board squares are
  disabled. A spectator's **New game** asks for a name, then creates a game.
- **Log in chip** appears in the header with no name and opens the login dialog; the name chip
  opens "Change name" with "Add a password to save your stats". Escape closes both.
- **New game** on the result card creates a new room with the same control; the opponent left
  behind sees "Your opponent has left." and Rematch is disabled.
- **Ratings only in quick match**: link games show CASUAL and no "Rating" lines; quick match
  between two accounts shows RATED and Rating 500 on both faces. Result: 516/484, "Your rating 516
  +16 · opponent 484 −16". The rematch stays rated, and an abandonment win was rated (531/469, ±15).
- **Account / guest wording**: "You're playing as a guest", "Create an account", "Account created.
  Bobby is yours now…" all read consistently.
- Full link game: moves, the 4th piece removing the oldest (fade-out, "Bobby has 3 pieces: their
  oldest will vanish this move" warning), occupied squares disabled, win highlight, increments.
- Rematch with the colour swap; resign (two clicks); refresh mid-game rejoins with the correct
  clocks; abandonment countdown "Away · forfeits in Ns" → win by abandonment; timeout with a
  20 s test clock ("ON TIME", 0.0, tenths under 10 s).
- Quick match: Find opponent → searching screen → paired in seconds, both land in the game.
- Phone 375×812, light mode: front page, game page, result card docked below the board, rules
  diagrams all fit.
- **Readability audit** (script: every visible text node, pixel-font size and WCAG contrast
  against its real background, including `color(srgb…)` backgrounds): `/`, `/play`, `/rules`,
  `/profile`, `/profile/:name`, unknown profile, `/leaderboards`, `/privacy`, 404, missing game,
  game page and name dialog, in both light and dark mode. No text under 0.75rem in the pixel font
  and nothing under 4.5:1 (the LCD clock digits are SVG with hidden text, so they're excluded).
- Keyboard: the board focus ring (round 1 #3) is now clearly visible (gold), and the ghost piece
  shows on focus; Enter places.

## Not covered this round (budget)

- Light mode on desktop; dark mode only checked by the audit script on the phone, plus desktop
  screenshots.
- Logging in on a second origin with an existing account, change password, leaderboard page
  visuals (only the audit ran on it).
- Quick match: Cancel, no-show, cross-control. All passed in round 1 and weren't re-tested.
