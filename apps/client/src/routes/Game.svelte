<script lang="ts">
  import {
    MAX_PIECES,
    TIME_CONTROLS,
    describeIncrements,
    incrementForMove,
    other,
    timeControlLabel,
    type Mark,
  } from '@ttt/shared';
  import Board from '../components/Board.svelte';
  import Clock from '../components/Clock.svelte';
  import Countdown from '../components/Countdown.svelte';
  import Piece from '../components/Piece.svelte';
  import ResultOverlay from '../components/ResultOverlay.svelte';
  import { room } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';

  let { roomId }: { roomId: string } = $props();

  $effect(() => {
    room.join(roomId);
    return () => room.leave();
  });

  const s = $derived(room.snapshot);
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

  function labelFor(mark: Mark): string {
    if (me === null) return `Player ${mark}`;
    return mark === me ? 'You' : 'Opponent';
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

  const statusText = $derived.by(() => {
    if (!s) return '';
    switch (s.phase) {
      case 'waiting':
        return me ? 'Waiting for an opponent' : 'Waiting for players';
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

{#if room.error}
  <div class="message">
    <p class="caps">Room {roomId}</p>
    <h1>Game not found</h1>
    <p>{room.error}</p>
    <button class="btn primary" onclick={() => router.go('/')}>Back to start</button>
  </div>
{:else if !s}
  <div class="message"><p class="caps">Joining game…</p></div>
{:else}
  <div class="game">
    <div class="play">
      <div class="case">
        {#each [left, right] as mark (mark)}
          <Clock
            {mark}
            player={s.players[mark]}
            label={labelFor(mark)}
            runningSince={runningSince(mark)}
            forfeitMs={s.forfeitMs}
          />
        {/each}
      </div>

      <div class="status" class:mine={myTurn}>
        <span>{statusText}</span>
        {#if room.role === 'spectator'}<span class="tag caps">Spectating</span>{/if}
      </div>

      <div class="board-wrap">
        <Board
          board={s.board}
          playable={myTurn ? me : null}
          lastMove={s.lastMove}
          moveKey={room.moveKey}
          winLine={s.result?.line ?? null}
          onMove={(cell) => void room.move(cell)}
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
            opponentConnected={me ? s.players[other(me)].connected : true}
            onRematch={() => void room.rematch()}
            onHome={() => router.go('/')}
          />
        {/if}
        {#if room.notice}
          <div class="notice" role="alert">{room.notice}</div>
        {/if}
      </div>
    </div>

    <aside class="sheet" aria-label="Scoresheet">
      <p class="caps sheet-head">
        Scoresheet <span class="room">{tc.name} {timeControlLabel(tc)} · Room {roomId}</span>
      </p>

      {#if s.phase === 'waiting'}
        <section class="invite">
          <h2>Invite</h2>
          <p>Send this link. The first person to open it plays you.</p>
          <div class="link">
            <input readonly value={link} onfocus={(e) => e.currentTarget.select()} />
            <button class="btn" onclick={copyLink}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        </section>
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
                <span class="sr">{s.toMove}</span>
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
        <a href="/rules" target="_blank" rel="noopener">Full rules, with diagrams →</a>
      </details>
    </aside>
  </div>
{/if}

<style>
  .game {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2rem;
    padding-top: 2.25rem;
  }

  @media (min-width: 820px) {
    .game {
      grid-template-columns: minmax(0, 480px) minmax(240px, 320px);
      column-gap: 3.5rem;
      padding-top: 2.75rem;
    }
    .sheet {
      border-left: 1px solid var(--rule);
      padding-left: 2rem;
    }
  }

  .play {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    width: 100%;
    max-width: 480px;
  }

  /* The chess clock body; each face's plunger pokes out of the top edge. */
  .case {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-top: 14px;
    padding: 12px;
    background: var(--surface);
    border: 2px solid var(--text);
    box-shadow: var(--shadow);
  }

  .board-wrap {
    position: relative;
    margin-top: 0.25rem;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 1.75rem;
    font-family: var(--font-display);
    font-stretch: 72%;
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1;
    text-transform: uppercase;
    color: var(--muted);
  }

  .status.mine {
    color: var(--text);
  }

  .tag {
    border: 1px solid var(--rule);
    padding: 0.15rem 0.4rem;
  }

  .sheet {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .sheet-head {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    margin: 0;
    padding-bottom: 0.5rem;
    border-bottom: 2px solid var(--text);
  }

  .room {
    letter-spacing: 0.04em;
    text-transform: none;
  }

  .invite h2 {
    font-size: 1.6rem;
    text-transform: uppercase;
    margin-bottom: 0.35rem;
  }

  .invite p {
    margin: 0 0 0.75rem;
  }

  .link {
    display: flex;
  }

  .link input {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 0.8rem;
    padding: 0.55rem 0.6rem;
    border: 1.5px solid var(--text);
    border-right: none;
    border-radius: 0;
    background: var(--surface);
    color: var(--text);
  }

  .score {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .score th {
    text-align: left;
    font-weight: 500;
    padding: 0 0 0.3rem;
    border-bottom: 1px solid var(--rule);
  }

  .score td {
    height: 3rem;
    padding: 0.45rem 0 0.35rem;
    font-size: 1.6rem;
    font-weight: 600;
    border-bottom: 1px solid var(--rule);
  }

  .score th + th,
  .score td + td {
    padding-left: 0.75rem;
    border-left: 1px solid var(--rule);
  }

  .to-move {
    display: inline-block;
    width: 1.6rem;
    height: 1.6rem;
    vertical-align: middle;
  }

  .to-move :global(.piece) {
    stroke-width: 14;
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .oldest {
    margin: 0;
    padding: 0.6rem 0.8rem;
    border-left: 4px solid var(--live);
    background: color-mix(in srgb, var(--live) 14%, transparent);
    line-height: 1.4;
  }

  .resign {
    align-self: flex-start;
  }

  .rules summary {
    cursor: pointer;
    color: var(--text);
    padding: 0.5rem 0;
    border-top: 1px solid var(--rule);
  }

  .rules ol {
    margin: 0.25rem 0 0.75rem;
    padding-left: 1.3rem;
    font-size: 0.95rem;
    line-height: 1.45;
  }

  .rules li {
    margin-bottom: 0.25rem;
  }

  .rules a {
    font-family: var(--font-mono);
    font-size: 0.78rem;
    letter-spacing: 0.04em;
    text-underline-offset: 3px;
  }

  .message {
    max-width: 30rem;
    padding: 4rem 0;
  }

  .message h1 {
    font-size: clamp(2.6rem, 9vw, 4rem);
    font-weight: 900;
    text-transform: uppercase;
    margin: 0.5rem 0 1rem;
  }

  .message p:not(.caps) {
    margin: 0 0 1.5rem;
  }

  .notice {
    position: absolute;
    left: 12px;
    bottom: 12px;
    z-index: 4;
    padding: 0.4rem 0.75rem;
    font-family: var(--font-mono);
    font-size: 0.8rem;
    font-weight: 600;
    background: var(--accent);
    color: var(--accent-text);
    box-shadow: 3px 3px 0 var(--live);
  }
</style>
