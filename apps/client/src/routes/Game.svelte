<script lang="ts">
  import {
    MATCH_JOIN_DEADLINE_MS,
    MAX_PIECES,
    TIME_CONTROLS,
    describeIncrements,
    incrementForMove,
    other,
    timeControlLabel,
    type Mark,
    type Snapshot,
  } from '@ttt/shared';
  import Board from '../components/Board.svelte';
  import Clock from '../components/Clock.svelte';
  import Countdown from '../components/Countdown.svelte';
  import Piece from '../components/Piece.svelte';
  import PixelArrow from '../components/PixelArrow.svelte';
  import RankedPicker from '../components/RankedPicker.svelte';
  import ResultOverlay from '../components/ResultOverlay.svelte';
  import TimeControlPicker from '../components/TimeControlPicker.svelte';
  import { player } from '../lib/account.svelte';
  import { queue } from '../lib/queue.svelte';
  import {
    CREATE_ERROR_TEXT,
    CreateRoomError,
    backToLiveGame,
    createRoom,
    room,
  } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';
  import { timeControlPref } from '../lib/timeControl.svelte';

  let { roomId }: { roomId: string } = $props();

  $effect(() => {
    room.join(roomId);
    return () => room.leave();
  });

  // The last snapshot of this room. Going straight to another game (New game) clears the store
  // before this page is torn down; holding on keeps its clocks from reading a missing snapshot.
  let held: Snapshot | null = null;
  const s = $derived.by(() => {
    const next = room.snapshot;
    if (next?.roomId === roomId) held = next;
    return next?.roomId === roomId ? next : held;
  });
  const me = $derived(room.myMark);
  // Your face sits on the left of the clock; spectators see X on the left.
  const left = $derived<Mark>(me ?? 'X');
  const right = $derived(other(left));
  const playing = $derived(s?.phase === 'playing');
  const myTurn = $derived(playing && me !== null && s?.toMove === me);
  const mover = $derived(s ? s.players[s.toMove] : null);
  const moveNumber = $derived(mover ? mover.movesMade + 1 : 1);
  const tc = $derived(TIME_CONTROLS[s?.timeControl ?? 'standard']);
  const increment = $derived(incrementForMove(tc, moveNumber));
  const link = $derived(`${location.origin}/game/${roomId}`);
  /** Seated and still waiting for someone to take the other seat. */
  const inviting = $derived(
    !!s && me !== null && s.phase === 'waiting' && !s.players[other(me)].joined,
  );

  /** The player's chosen name; before they have one, who they are to you. */
  function labelFor(mark: Mark): string {
    const name = s?.players[mark].profile?.name;
    if (name) return name;
    if (me === null)
      return s?.phase === 'waiting' && !s.players[mark].joined ? 'Open seat' : `Player ${mark}`;
    return mark === me ? 'You' : 'Opponent';
  }

  // Opening a link to a game with a free seat: ask for a name (once) before taking it, or an
  // account in a ranked game. Without one you just watch.
  const takeSeat = (): Promise<boolean> =>
    s?.ranked ? player.requireAccount() : player.requireName();
  /** A guest seated (or about to sit) in a ranked game: needs to log in or create an account. */
  const needAccount = $derived(!!s?.ranked && !player.session?.registered);
  let asked = false;
  $effect(() => {
    if (room.seatFree && !asked) {
      asked = true;
      void takeSeat();
    }
  });

  /** "New game" on the result card: a fresh room with this game's control, straight in. */
  let creating = false;
  async function newGame(): Promise<void> {
    if (creating || !s) return;
    const timeControl = s.timeControl;
    // Same control, and ranked again if this one was (while logged in).
    const ranked = s.ranked && !!player.session?.registered;
    if (!(await player.requireName())) return;
    creating = true;
    try {
      timeControlPref.value = timeControl;
      router.go(`/game/${await createRoom(timeControl, ranked)}`);
    } catch (err) {
      // Seated in another live game: go back to it rather than forfeit it.
      if (err instanceof CreateRoomError && err.inGame) {
        backToLiveGame(err.inGame);
        return;
      }
      const code = err instanceof CreateRoomError ? err.code : null;
      room.flash((code && CREATE_ERROR_TEXT[code]) ?? "Couldn't create a game. Try again.");
    } finally {
      creating = false;
    }
  }

  function runningSince(mark: Mark): number | null {
    return s && s.phase === 'playing' && s.toMove === mark ? s.turnStartedAt : null;
  }

  let copied = $state(false);
  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      /* clipboard unavailable: the link is selectable */
    }
  }

  let confirmResign = $state(false);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  function resign(): void {
    if (!confirmResign) {
      confirmResign = true;
      confirmTimer = setTimeout(() => (confirmResign = false), 3000);
      return;
    }
    clearTimeout(confirmTimer);
    confirmResign = false;
    void room.resign();
  }

  /** In a waiting room, the name of the player already there (for visitors with the link). */
  const host = $derived.by(() => {
    if (!s || s.phase !== 'waiting') return null;
    const seated = (['X', 'O'] as const).filter((m) => s.players[m].joined);
    return seated.length === 1 ? (s.players[seated[0]!].profile?.name ?? null) : null;
  });

  /**
   * Screen readers (a polite live region): game start, the opponent's move by square, whose turn
   * it is, game over. Only placements: never which piece is oldest or about to vanish. The
   * result itself is read from the result card, which takes focus.
   */
  let announcement = $state('');
  let seen = '';
  let seenMoves = 0;
  $effect(() => {
    if (!s) return;
    const moves = s.players.X.movesMade + s.players.O.movesMade;
    const key = `${s.roomId}:${s.gameNumber}:${s.phase}:${moves}`;
    if (key === seen) return;
    const first = seen === '';
    const sameGame = seen.startsWith(`${s.roomId}:${s.gameNumber}:`);
    seen = key;
    if (first) {
      seenMoves = moves;
      return; // just opened the page: the status line says it
    }
    const turn = (mark: Mark): string =>
      mark === me ? 'Your move.' : `${labelFor(mark)} to move.`;
    // A new placement since the last announcement (not an old move again on a timeout).
    const isNew = sameGame && moves > seenMoves;
    seenMoves = moves;
    const last = s.lastMove;
    const played =
      isNew && last && last.by !== me
        ? `${labelFor(last.by)} played square ${last.cell + 1}. `
        : '';
    if (s.phase === 'playing') {
      announcement =
        moves === 0
          ? `Game started.${me ? ` You play ${me}.` : ''} ${turn(s.toMove)}`
          : played + turn(s.toMove);
    } else if (s.phase === 'ended') {
      announcement = `${played}Game over.`;
    }
  });

  const statusText = $derived.by(() => {
    if (!s) return '';
    switch (s.phase) {
      case 'waiting':
        if (me && needAccount) return 'Ranked: account needed';
        if (
          me &&
          s.ranked &&
          s.players[other(me)].joined &&
          !s.players[other(me)].profile?.registered
        )
          return 'Waiting for your opponent to log in';
        if (me) return 'Waiting for an opponent';
        return host ? `${host} is waiting for an opponent` : 'Waiting for players';
      case 'countdown':
        return me ? `Get ready — you play ${me}` : 'Game starting';
      case 'playing':
        if (me === null) return `${s.toMove} to move`;
        return myTurn ? 'Your move' : "Opponent's move";
      case 'ended':
        return 'Game over';
    }
  });
</script>

{#if room.errorCode === 'ROOM_NOT_FOUND' && queue.lastMatched === roomId}
  <div class="message">
    <p class="kicker">Quick match</p>
    <h1 class="page-title">Match expired</h1>
    <p>
      You and your opponent didn't both make it in within {MATCH_JOIN_DEADLINE_MS / 1000} seconds, so
      the game was called off.
    </p>
    <div class="actions">
      <button class="btn primary" onclick={() => router.go('/play')}>
        <PixelArrow /><span>Search again</span>
      </button>
      <button class="btn" onclick={() => router.go('/')}>Back to start</button>
    </div>
  </div>
{:else if room.error}
  <div class="message">
    <p class="kicker">Room {roomId}</p>
    <h1 class="page-title">Game unavailable</h1>
    <p>{room.error}</p>
    {#if room.errorCode === 'ROOM_NOT_FOUND'}
      <p class="sub">It may have ended a while ago, or the server restarted.</p>
    {/if}
    <button class="btn primary" onclick={() => router.go('/')}>Back to start</button>
  </div>
{:else if !s}
  <div class="message"><p class="kicker blink">Joining game…</p></div>
{:else}
  <div class="game">
    <div class="play">
      <div class="case">
        {#each [left, right] as mark (mark)}
          <Clock
            {mark}
            player={s.players[mark]}
            label={labelFor(mark)}
            you={mark === me}
            showRating={s.matched || s.ranked}
            runningSince={runningSince(mark)}
            forfeitMs={s.forfeitMs}
          />
        {/each}
      </div>

      <div class="status" class:mine={myTurn}>
        {#if myTurn}<PixelArrow class="blink" />{/if}
        <span>{statusText}</span>
        {#if room.seatFree}
          <button class="btn primary sit" onclick={() => void takeSeat()}>
            <span>{host ? `Play ${host}` : 'Play'}</span>
            {#if needAccount}<small>Account needed</small>{/if}
          </button>
        {:else if me && needAccount && s.phase !== 'playing'}
          <button class="btn primary sit" onclick={() => void player.requireAccount()}
            >Log in</button
          >
        {:else if room.role === 'spectator'}<span class="chip tag">Spectating</span>{/if}
      </div>

      {#if inviting}
        <!-- Phones: the invite comes before the (empty) board; the sheet's copy is hidden. -->
        <div class="invite-top">{@render invite()}</div>
      {/if}

      <div class="board-wrap">
        <Board
          board={s.board}
          playable={myTurn ? me : null}
          lastMove={s.lastMove}
          moveKey={room.moveKey}
          winLine={s.result?.line ?? null}
          onMove={(cell) => void room.move(cell)}
          keepFocus={me !== null}
        />
        {#if s.phase === 'countdown' && s.countdownEndsAt}
          <Countdown endsAt={s.countdownEndsAt} />
        {/if}
        {#if s.phase === 'ended' && s.result}
          <ResultOverlay
            result={s.result}
            myMark={me}
            role={room.role}
            rematch={s.rematch}
            rated={s.rated}
            ratingVoid={s.ratingVoid}
            ratingChange={s.ratingChange}
            opponentConnected={me ? s.players[other(me)].connected : true}
            names={{
              X: s.players.X.profile?.name ?? null,
              O: s.players.O.profile?.name ?? null,
            }}
            onRematch={() => void room.rematch()}
            onNewGame={() => void newGame()}
          />
        {/if}
        {#if room.notice}
          <div class="notice" role="alert">{room.notice}</div>
        {/if}
      </div>
      <div class="sr-only" role="status">{announcement}</div>
    </div>

    <aside class="sheet" aria-label="Scoresheet">
      <p class="sheet-head">
        <span class="tc-name">{tc.name}</span>
        <span class="tc-label tabular">{timeControlLabel(tc)}</span>
        {#if s.ranked}
          <span class="chip rated">Ranked</span>
        {:else if s.rated}
          <span class="chip rated">Rated</span>
        {:else}
          <span class="chip casual">Casual</span>
        {/if}
      </p>

      {#if inviting}
        <div class="invite-side">{@render invite()}</div>
      {/if}

      <table class="score">
        <thead>
          <tr><th class="caps">Move</th><th class="caps">Incr.</th><th class="caps">To move</th></tr
          >
        </thead>
        <tbody>
          <tr>
            <td class="tabular">{playing ? moveNumber : '—'}</td>
            <td class="tabular">{playing ? `+${increment / 1000}s` : '—'}</td>
            <td>
              {#if playing}
                <span class="to-move"><Piece mark={s.toMove} /></span>
                <span class="sr-only">{s.toMove}</span>
              {:else}
                —
              {/if}
            </td>
          </tr>
        </tbody>
      </table>

      {#if playing && mover && mover.pieceCount >= MAX_PIECES}
        <p class="oldest" role="status">
          {#if myTurn}
            You have {MAX_PIECES} pieces — this move removes your <strong>oldest</strong> one.
          {:else}
            {labelFor(s.toMove)} has {MAX_PIECES} pieces — their oldest will vanish this move.
          {/if}
        </p>
      {/if}

      {#if me && playing}
        <button class="btn danger resign" class:confirm={confirmResign} onclick={resign}>
          {confirmResign ? 'Click again to resign' : 'Resign'}
        </button>
      {/if}

      <details class="rules">
        <summary class="caps">Rules in brief</summary>
        <ol>
          <li>Three in a row wins. X moves first.</li>
          <li>{tc.initialMs / 1000} s each. Your clock only runs on your turn.</li>
          <li>After your move: {describeIncrements(tc)} (counting your own moves).</li>
          <li>Max 3 pieces each — a 4th removes your oldest. You can't place on it.</li>
          <li>Clock at zero, resigning, or leaving for 30 s loses.</li>
        </ol>
        <!-- New tab: leaving this page would leave the room. -->
        <a class="chip" href="/rules" target="_blank" rel="noopener"
          >Full rules, with diagrams <PixelArrow /></a
        >
      </details>
    </aside>
  </div>
{/if}

{#snippet invite()}
  {#if s}
    <section class="invite panel">
      <h2>
        Invite
        <span class="chip" class:rated={s.ranked} class:casual={!s.ranked}
          >{s.ranked ? 'Ranked' : 'Casual'}</span
        >
      </h2>
      <p>Send this link. The first person to open it plays you.</p>
      {#if room.canChangeTimeControl}
        <TimeControlPicker bind:value={() => s.timeControl, (v) => void room.setTimeControl(v)} />
        <RankedPicker
          bind:value={
            () => (s.ranked ? 'ranked' : 'casual'), (v) => void room.setRanked(v === 'ranked')
          }
        />
      {/if}
      <div class="link">
        <input readonly value={link} onfocus={(e) => e.currentTarget.select()} />
        <button class="btn" onclick={copyLink}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </section>
  {/if}
{/snippet}

<style>
  .game {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2.25rem;
    padding-top: 2.5rem;
  }

  @media (min-width: 820px) {
    .game {
      grid-template-columns: minmax(0, 480px) minmax(260px, 330px);
      column-gap: 3.5rem;
      padding-top: 3rem;
    }
  }

  .play {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
    width: 100%;
    max-width: 480px;
  }

  /* The chess clock: a plum pixel case; each face's plunger pokes out of the top edge. */
  .case {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin-top: 22px;
    padding: 12px;
    background: var(--a-case);
    border: 3px solid var(--a-outline);
    box-shadow:
      inset 0 3px 0 var(--a-case-hi),
      inset 0 -6px 0 var(--a-case-lo),
      var(--shadow);
  }

  .board-wrap {
    position: relative;
    margin-top: 0.25rem;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 2rem;
    font-family: var(--font-pixel);
    font-size: clamp(0.85rem, 3.6vw, 1.05rem);
    font-weight: 700;
    letter-spacing: 0.12em;
    line-height: 1.2;
    text-transform: uppercase;
    color: var(--muted);
  }

  .status.mine {
    color: var(--text);
  }

  .tag {
    font-weight: 400;
  }

  .sheet {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
  }

  /* The room's time control (fixed once an opponent has joined). */
  .sheet-head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.25rem 0.9rem;
    margin: 0;
    padding-bottom: 0.6rem;
    border-bottom: 3px solid var(--text);
    color: var(--text);
  }

  .tc-name {
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: 1.15rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .tc-label {
    font-family: var(--font-term);
    font-size: 1.3rem;
    color: var(--muted);
  }

  .chip.rated,
  .chip.casual {
    margin-left: auto;
    align-self: center;
  }

  .chip.rated {
    background: var(--text);
    color: var(--bg);
  }

  .chip.casual {
    border-style: dashed;
  }

  .invite {
    padding: 1rem;
  }

  /* One invite on screen: above the board on phones, in the sheet beside it on wide screens. */
  .invite-side {
    display: none;
  }

  @media (min-width: 820px) {
    .invite-top {
      display: none;
    }
    .invite-side {
      display: block;
    }
  }

  .sit {
    margin-left: auto;
  }

  .invite h2 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 1.1rem;
    margin-bottom: 0.4rem;
  }

  .sit {
    flex-direction: column;
    flex-shrink: 0;
    gap: 0.2rem;
    white-space: nowrap;
  }

  /* Wide screens: the sheet head right above already says Ranked / Casual. */
  .invite-side .invite h2 .chip {
    display: none;
  }

  .sit small {
    font-size: 0.75rem;
    letter-spacing: 0.06em;
    opacity: 0.85;
  }

  .invite p {
    margin: 0 0 0.8rem;
  }

  .link {
    display: flex;
  }

  .link input {
    flex: 1;
    min-width: 0;
    font-family: var(--font-term);
    font-size: 1.15rem;
    padding: 0.35rem 0.55rem;
    border: 2px solid var(--text);
    border-right: none;
    border-radius: 0;
    background: var(--bg);
    color: var(--text);
  }

  .score {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .score th {
    text-align: left;
    padding: 0 0 0.4rem;
    border-bottom: 2px solid var(--text);
  }

  .score td {
    height: 3.2rem;
    padding: 0.4rem 0 0.3rem;
    font-size: 2.2rem;
    line-height: 1;
    border-bottom: 2px dotted var(--rule);
  }

  .score th + th,
  .score td + td {
    padding-left: 0.75rem;
  }

  .to-move {
    display: inline-block;
    width: 2rem;
    height: 2rem;
    vertical-align: middle;
  }

  .oldest {
    margin: 0;
    padding: 0.6rem 0.8rem;
    border: 3px solid var(--live-strong);
    background: color-mix(in srgb, var(--live) 22%, transparent);
    line-height: 1.15;
  }

  .oldest::before {
    content: '! ';
    font-family: var(--font-pixel);
    font-weight: 700;
  }

  .resign {
    align-self: flex-start;
  }

  .rules summary {
    cursor: pointer;
    color: var(--text);
    padding: 0.7rem 0;
    border-top: 3px dashed var(--rule);
  }

  .rules ol {
    margin: 0.25rem 0 1rem;
    padding-left: 1.4rem;
    font-size: 1.2rem;
    line-height: 1.15;
  }

  .rules li {
    margin-bottom: 0.35rem;
  }

  .message {
    max-width: 32rem;
    padding: 4rem 0;
  }

  .message .page-title {
    margin: 0.75rem 0 1rem;
  }

  .message p:not(.kicker) {
    margin: 0 0 1.75rem;
  }

  .message p:has(+ .sub) {
    margin-bottom: 0.4rem;
  }

  .message .sub {
    color: var(--muted);
  }

  .message .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.25rem;
  }

  /* Just below the board: never over a square (no piece hidden) or the status line
     (e.g. "You're still in this game"). */
  .notice {
    position: absolute;
    left: 0;
    top: calc(100% + 10px);
    z-index: 4;
    padding: 0.45rem 0.7rem;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    background: var(--text);
    color: var(--bg);
    box-shadow: 4px 4px 0 var(--live);
  }
</style>
