# Playtest report — 2026-12-17

Two players (Alice on `localhost:5174`, Bob on `[::1]:5174`) plus a spectator/third browser on
`third.localhost:5174`, `pnpm dev:alt` with `TTT_TEST_CLOCK_MS=600000` and a scratch DB. The
Bullet timeout was then checked again with real clocks. Pane viewport ~800×609 unless noted.

**All of these worked:** name dialog (too short, bad characters, reserved name, name in use
(case-insensitive)), creating a game in all three controls, switching the control while waiting,
invite link, joining, spectator, countdown, moves, the 4th piece removing the oldest (no marker in
the UI or the DOM: cells carry only contents, and the one `fresh` class marks the newest piece),
occupied cells (including your own oldest) can't be clicked, win by line, resign (two clicks),
rematch with the colour swap, refresh mid-game (rejoins), closing a tab (an "Away · forfeits in
27s" countdown, then a win by abandonment), quick match (pairs, Cancel, no pairing across controls,
switching the control while searching re-queues and pairs), `IN_GAME` refusal, accounts on
both browsers, a rated Rapid match (500 → 516/484, "Your rating 484 −16 · opponent 516 +16"),
leaderboard (own row highlighted), own and other profile pages, unknown profile, change password
(wrong current password, then the right one), log out, log in from a third origin (wrong, then
right), 404 page, missing game id, Bullet with a real clock ending "on time" at 0.0, light and dark
mode, the phone layout (375×812), and keyboard play (Tab to a square, Enter places).

No game-breaking bugs found.

## Bugs

1. **Wrong current password in "Change password" says "Wrong name or password."** — clear bug
   (wrong text). Profile → Change password → enter a wrong current password + any new one →
   "Wrong name or password." The user never typed a name there. Expected something like "Current
   password is wrong." (`account.svelte.ts` maps `BAD_LOGIN` to the login wording for both forms.) **Fixed in 088e366.**
2. **Recent rated games table is cut off on a phone** (375×812, `/profile` and `/profile/:name`) —
   clear bug. The table is 544 px wide in a 343 px box, so RESULT and RATING (the two columns
   that matter) are off-screen behind a horizontal scroll; at first glance you only see date, control
   and opponent. **Fixed in 088e366.**
3. **Keyboard focus on a board square is almost invisible** (dark mode, desktop) — clear
   accessibility bug. The focus outline is 3 px cream with a 3 px offset, the same colour as the grid
   lines, so it merges into the grid; I could only find the focused square through devtools. The hover
   ghost piece also doesn't appear on focus. (Didn't check light mode on the board, but the grid
   and outline both use the text colour there too.) **Fixed in 088e366.**

## Confusing UX

4. **"You're still seated in a game that's in progress" on `/play` has no way back to that game**
   — design call. The heading says SEARCH STOPPED but the text below still says "Searching as
   Alice". A "Back to your game" link would fix the dead end. **Fixed in eb8a81c, 25220c6.**
5. **A spectator must choose a name before watching** — design call. Opening someone's game link
   in a new browser shows the name dialog over the game; Escape doesn't close it and there's no
   close button. The same applies to reading `/rules` on a first visit. **Fixed in eb8a81c, 25220c6.**
6. **Result texts use X/O instead of names**: "X got three in a row.", "O resigned.", "X left the
   game.", spectators see "X WINS". When you are X and won, "X got three in a row" reads
   oddly — design call. **Fixed in 25220c6.**
7. **"New game" on the result card goes to the front page** rather than creating a game — design
   call; the label suggests one click to a new game. **Fixed in 25220c6.**
8. **The rating shows on the clock faces in casual link games** ("Rating 500" for both) even
   though link games are never rated. Next to the CASUAL tag it's fine, but a newcomer may think the
   game counts — design call. **Fixed in 25220c6.**
9. **Resign's "Click again to resign" lasts 3 s** — fine for people; an AI tester (10–15 s per
   action) can never confirm it. Only matters for automated playtests — design call.
10. **The quick-match screen doesn't show demand in other controls**: Alice waits in Rapid with
    "0 other players searching Rapid" while Bob waits in Standard. A hint like "1 searching
    Standard" would get the two together — nice-to-have.
11. **New account shows "—" instead of the starting rating 500** on the profile cards, but the
    game page then says "Rating 500" — small inconsistency, design call.
12. **The login dialog shows the name-format hint** ("3–16 letters, digits, _ or -.") under the
    name field, which is noise when logging in — design call.
13. **After logging out, the dialog says "WELCOME"** as if it were a first visit — taste.
14. **Two different "not found" pages**: a missing game shows "GAME NOT FOUND" with a "BACK TO
    START" button and no footer, while an unknown URL shows "404 / NOTHING HERE" with "← BACK TO
    MENU" and a Privacy link. Button labels differ — taste.

## Visual / layout

15. **At 800×600 the board's bottom row is below the fold** on the game page (clock case + status
    line push it down), and the result card on desktop sits on top of the board, covering part of
    the winning line, with Rematch half below the fold — design call.
16. **Phone (375×812), waiting for an opponent: the invite link is below the empty board**, so the
    creator has to scroll past the board to find the one thing they need to do — design call. **Fixed in 25220c6.**
17. **Phone, opponent's clock face while waiting**: "OPPONENT" label, its piece pips and "Waiting…"
    wrap onto separate lines and look misaligned next to the tidy left face — minor visual.
18. **Phone `/profile`**: three tall rating cards, two of them "No rated games yet", push the one
    real rating and the recent games far down — taste.
19. With the test clock, "10:00" is clipped on the clock face ("L0:0C") — only a test-clock
    artefact (real controls are ≤ 30 s), not a real issue.

## Nice-to-haves

20. A running score across rematches in the same room (e.g. "Alice 2 – 1 Bob").
21. Clicking an occupied square does nothing at all; a tiny shake or a sound would tell new
    players why (without saying which piece is oldest: all occupied squares behave the same).
22. Arrow-key navigation on the board (one Tab stop instead of nine).

## Not a bug (checked)

- Clocks look frozen in `innerText` of a hidden tab: requestAnimationFrame pauses there, as
  CLAUDE.md says; they run as soon as the tab is shown.
- The removed piece and the result card fade/animate; mid-animation screenshots look odd but they
  settle.
