# Playtest report, round 3: 2026-12-18

Local only: `pnpm dev:alt` (5174/3001) from the `playtest-3` worktree, scratch `TTT_DB_PATH`,
first with `TTT_TEST_CLOCK_MS=600000`, then restarted with real clocks for a Bullet timeout and a
full Bullet game. Players: Alice (`localhost:5174`), Bob (`[::1]:5174`), Carol
(`third.localhost:5174`), Alice again on `fourth.localhost:5174`, and a brand-new visitor Dave on
`fifth.localhost:5174`. No tabs were left over from earlier rounds. Desktop pane ~800×609, phone
375×812 (plus 360×740 for one check), dark and light.

Severity: **high** = loses a game or data, **medium** = real users will hit it, **low** = polish.

## Bugs

1. **[Fixed]** **Coming back to the site doesn't stop the 30 s abandonment forfeit**: high.
   Steps: Bob and Carol play a link game. Bob closes all his tabs, then within a few seconds opens
   `[::1]:5174/` again. What happened: the front page shows the yellow "Back to your game" bar,
   so Bob is connected, but Carol still sees "Bob · Away · forfeits in 23s" and Bob loses by
   abandonment 30 s after closing the tab, while he sits on the front page with the bar showing.
   Refreshing the game page itself is fine. Cause: the seat only counts as present again after a
   `room:join` for that room; `session:hello` / `game:live` don't touch it. The same applies to
   watching another game: `room:join` to a different room calls `leaveCurrent()`, which marks the
   seat disconnected. Expected: any connected socket with the seat's token keeps the seat present
   (or at least the bar says "Away: you forfeit in 23 s, go back now"). With real clocks this
   rarely matters (the clock flags first), but with Rapid's 30 s it's a coin flip.
2. **[Fixed]** **Changing the password doesn't tell the other browsers they were logged out**: medium.
   Steps: Alice is logged in on `localhost`. On `fourth.localhost` she logs in and changes the
   password ("Password changed."). What happened on `localhost`: the header still says
   "Alice (logged in)" and `/play` still says "Searching as Alice. Rated in Bullet if your
   opponent has an account too". When she is matched with Bob, the game is CASUAL, her own face
   says "YOU" with no name, Bob sees "OPPONENT" with no name, and Bob's result reads
   "X resigned.". After a refresh the header shows "Log in" and she is still seated nameless; no
   message ever says why. Expected: the server pushes a session change to the other tokens' open
   sockets (the header switches to "Log in" and the name dialog opens with "You were logged out
   because the password changed"), and a nameless token shouldn't be paired in quick match.
3. **[Fixed]** **A rated Bullet game can be lost without making a move**: medium.
   Steps: real clocks. Bob and Carol queue Bullet; Bob's tab is in the background when the match
   opens. What happened: the countdown runs, Bob is X, and 5 s later he loses "on time" at 0.0,
   −18 rating, without ever having seen the board. Expected: either a first-move allowance (as
   chess sites do: the first move gets its own longer timer, or a game with no move yet is
   aborted and unrated), or at least no rating change when the first move never happens.
   Standard (10 s) has the same problem to a lesser degree.
4. **[Fixed]** **Leaderboards heading runs off a 360 px phone**: low. Steps: `/leaderboards` at 360×740 (a
   common Android width). What happened: "LEADERBOARDS" is 361 px wide in a 343 px box, the final
   S is cut off and the page scrolls sideways (document 377 px wide). At 375 px it just touches the
   screen edge. Other pages fit at 360 px.

## Confusing UX

5. **[Fixed]** **When the game ends while you're away, the bar just disappears**: medium.
   Steps: Bob is in a rated quick match, clicks the header logo (bar appears), Alice resigns.
   What happened: within 5 s the bar silently vanishes. Bob never sees "You win", his +16, or
   Alice's rematch request. The same happens after an abandonment loss (bug 1): the bar goes, no
   result. Expected: the bar turns into a one-line result for a while, e.g. "You won vs Alice
   (+16) · See game", linking to the result card.
6. **"Back to your game" doesn't say how urgent it is**: low. The bar reads only "● Back to your
   game" whether it's your move with 4 s left or the opponent's move. Suggest "Your move vs Bob ·
   8.6" / "Bob to move", ideally with the clock ticking.
7. **[Fixed]** **New game on the result card while seated in another live game jumps there with no word**:
   low. Steps: Bob's old tab shows a finished game; in another tab he's playing Carol. He clicks
   "New game" on the old result card. What happened: the tab silently lands in the live game
   against Carol (opponent's move, Resign button). It works, but it's surprising. Expected: a
   one-line note ("You're still in a game against Carol") or the IN_GAME text the front page uses.
8. **The bar doesn't appear in a tab that was already open**: low. Steps: Bob has the old game's
   result page open in one tab and starts a game with Carol in another. What happened: the old tab
   never shows the bar (checked for 5 s+), because `liveGame` only asks on connect and on page
   changes, and its 5 s re-check runs only once it already knows about a game.
9. **The opponent still looks present while you search for someone else**: low. Steps: after a
   rated game, Alice clicks "Find a new opponent". What happened: Bob's result card keeps an active
   Rematch button and no "Alice has left." until Alice is actually matched into another room.
   Bob can click Rematch and wait for someone who's already queueing.
10. **Matched room shows the invite panel while waiting for a no-show**: low. Steps: Carol is
    matched in quick match, the opponent never joins. For the 15 s wait she sees "INVITE · Send this
    link. The first person to open it plays you." plus COPY, but the seat is reserved for the
    matched player, so a link would let nobody play. The opponent face says "OPPONENT · Away".
    Expected: "Waiting for your opponent to join…" without the invite panel. (No-show itself
    works: "Opponent didn't show — searching again." and re-queued.)
11. **[Fixed]** **IN_GAME pages show two or three "Back to your game" links**: low (owner dislikes text). On
    the front page after Create a game: yellow bar + "You're still in a game that's in progress.
    Finish or resign it first." + a "Back to your game" button. On `/play`: bar + "SEARCH STOPPED"
    - a long upper-case sentence + "Back to your game" + "Back to start". The bar alone (or the
      message without the bar) would do.
12. **The leaderboard opens on the visitor's last-picked control, even when it's empty**: low.
    Steps: Alice on `fourth.localhost` (last pick Standard) opens `/leaderboards`. What happened:
    "No rated Standard games yet" while Bullet has three ranked players. Expected: open on the
    player's own rated control, or the first non-empty one.
13. **The invite dialog doesn't mention the game**: low. A new visitor opening Alice's link gets
    "WELCOME · Choose a name · Just a name to show your opponents" over a dimmed board. "Choose a
    name to play Alice" would tell the invited friend what happens next.

## Visual / layout

14. **[Fixed]** **Leaderboard "You're #3 in Bullet at 483." box repeats the highlighted row** right below
    it (row with gold bar and a YOU badge): low, taste. One of the two is enough; on the phone the
    YOU badge also makes Carol's row twice as tall as the others.
15. **[Fixed]** **Phone: "Rapid" wraps to its own row** in the time-control picker (front page, `/play`) and
    in the leaderboard tabs: low, taste. Three equal narrower buttons would fit in 343 px.
16. **[Fixed]** **404 text "There's no level at this address"**: low. "Level" is game slang that doesn't fit
    here; "There's nothing at this address" reads cleaner.

## Accessibility (screen reader, from the accessibility tree)

17. **[Fixed]** **Nothing is announced during a game**: medium for screen-reader users. There is no live
    region for the turn: after the opponent moved there was no `aria-live`/`status` element on
    the page, so "Your move" and the opponent's move ("Alice played square 5") aren't announced
    (only the 4th-piece warning is a `status`). The
    result card is a `role="dialog"` but doesn't take focus or announce itself, so after the winning
    move focus stays on a board square and the user has to Tab past the rest of the board to find
    Rematch. Expected: a polite live region with turn changes, and focus moving to the result
    heading (or Rematch) when the game ends.
18. **Board semantics**: low. The board is `role="grid"` with nine buttons directly inside (no
    `row`/`gridcell`), which is invalid ARIA and some readers announce it oddly. Squares are
    "Square 1…9" with no row/column hint and no "winning" state. A plain group of buttons (or
    proper rows) would be safer.
19. **[Fixed]** **Odd accessible names**: low. The `/play` heading reads "Findingopponent" (no space between
    the two pixel-font lines); the empty "Others" counter reads "unknown searching Standard"; the
    leaderboard status reads "You're in Bullet at 483." (the "#3" is dropped); the rating line on
    the result card reads "Your rating · opponent 516 +16 484 −16".

## Nice-to-haves

20. On a phone, an invited newcomer never sees the 3-piece rule before the first piece vanishes
    ("Rules in brief" is below the fold). The in-game warning "You have 3 pieces — this move
    removes your oldest one." helps; a one-time hint the first time it shows would help more.
21. Front page first impression (both phone and desktop): within 10 s it's clear you can play
    (two big buttons, the clock graphic), but nothing says what's special: no line about "3 pieces
    max, the oldest vanishes" or chess clocks. A single subtitle under the logo (e.g. "Tic-tac-toe
    on a chess clock. 3 pieces each.") would sell it without adding much text.

## Checked and fine

- **Round 2 fixes**: the back-to-game bar shows after an in-app leave, after a refresh on
  another page, and after closing and reopening the site (but see bugs 1 and 5). IN_GAME works on
  both Create a game and Find opponent. "You got three in a row." / "You resigned." for yourself,
  "Bob got three in a row." / "Alice resigned." for the opponent and spectators ("BOB WINS").
  "Alice is waiting for an opponent" + "Play Alice" for visitors. "Alice wants a rematch. Colours
  swap." "Play as a guest" in the login dialog.
- **Keyboard play through a whole game** (Bob as X): Tab reaches the squares after 4 header stops,
  Enter and Space both place, focus stays on the board after each move (`aria-disabled`), the 4th
  piece removed the oldest, and the win landed with focus on the winning square. Arrow keys still
  do nothing (round 1 #22).
- **Accounts**: create account on three origins; log in on a fourth origin with a lower-case
  name ("alice"), wrong password → "Wrong name or password.", right one → logged in as Alice with
  the saved ratings and recent games; change password → "Password changed." (but bug 2).
- **Quick match**: Cancel (back to the front page), no cross-control pairing (Alice in Bullet,
  Bob in Standard both waited), switching to the same control pairs at once, no-show (scripted
  player never joined; after 15 s back to `/play`, "Opponent didn't show — searching again."),
  rated match (500 → 516/484), rated rematch with the colour swap (531/469, ±15), a third player
  rated (Carol 500 → 483, Alice 469 → 486).
- **Leaderboard** with three ranked players: rank, linked names, rating, won–lost, own row
  highlighted; fine on desktop dark/light and on a 375 px phone (but bug 4 at 360 px).
- **Real Bullet clock**: timeout at 0.0 "ON TIME · Bob ran out of time." (+18/−18), and a full
  Bullet game with ~1 s per move: clocks ran down slowly (5.0 → 3.5 over 7 moves with the +1 s),
  win by three in a row, rated. It feels fast but fair once both players are looking.
- **Desktop light mode** on every page: front page, `/play`, game page (result card), `/rules`,
  `/profile`, `/profile/Bob`, `/leaderboards`, `/privacy`, 404, missing game. Readable, no
  dark-mode leftovers.
- **Phone first impression**: front page fits without scrolling to the two buttons; the invite
  link → name → countdown → game flow works and the whole board fits at 375×812.

## Not covered

- Screen reader itself (NVDA/VoiceOver): only the accessibility tree and DOM were inspected.
- iOS Safari / real touch devices; Rapid with real clocks.
- Spectator view of a quick match; profile pages of deleted or blocked accounts.
