<script lang="ts">
  import { MAX_PIECES, incrementForMove, other, type Mark } from '@ttt/shared';
  import Board from '../components/Board.svelte';
  import Clock from '../components/Clock.svelte';
  import Countdown from '../components/Countdown.svelte';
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
  const bottom = $derived<Mark>(me ?? 'X');
  const top = $derived(other(bottom));
  const playing = $derived(s?.phase === 'playing');
  const myTurn = $derived(playing && me !== null && s?.toMove === me);
  const mover = $derived(s ? s.players[s.toMove] : null);
  const moveNumber = $derived(mover ? mover.movesMade + 1 : 1);
  const increment = $derived(incrementForMove(moveNumber));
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
        return me ? 'Waiting for an opponent to join…' : 'Waiting for players…';
      case 'countdown':
        return me ? `Get ready — you play ${me}` : 'Game starting…';
      case 'playing':
        if (me === null) return `${s.toMove} to move`;
        return myTurn ? 'Your move' : "Opponent's move";
      case 'ended':
        return 'Game over';
    }
  });
</script>

{#if room.error}
  <div class="panel center">
    <h2>Game not found</h2>
    <p class="muted">{room.error}</p>
    <button class="btn primary" onclick={() => router.go('/')}>Back to start</button>
  </div>
{:else if !s}
  <div class="panel center muted">Joining game…</div>
{:else}
  <div class="game">
    <div class="column">
      <Clock
        mark={top}
        player={s.players[top]}
        label={labelFor(top)}
        runningSince={runningSince(top)}
        forfeitMs={s.forfeitMs}
      />

      <div class="status" class:mine={myTurn}>
        <span>{statusText}</span>
        {#if room.role === 'spectator'}<span class="tag">Spectating</span>{/if}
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

      <Clock
        mark={bottom}
        player={s.players[bottom]}
        label={labelFor(bottom)}
        runningSince={runningSince(bottom)}
        forfeitMs={s.forfeitMs}
      />
    </div>

    <aside class="side">
      {#if s.phase === 'waiting'}
        <div class="panel">
          <h3>Invite a friend</h3>
          <p class="muted">Send this link. The first person to open it plays against you.</p>
          <div class="link">
            <input readonly value={link} onfocus={(e) => e.currentTarget.select()} />
            <button class="btn" onclick={copyLink}>{copied ? 'Copied!' : 'Copy'}</button>
          </div>
        </div>
      {/if}

      <div class="panel stats">
        <div>
          <span class="k">Move</span>
          <span class="v tabular">{s.phase === 'playing' ? moveNumber : '—'}</span>
        </div>
        <div>
          <span class="k">Increment</span>
          <span class="v tabular">{s.phase === 'playing' ? `+${increment / 1000}s` : '—'}</span>
        </div>
        <div>
          <span class="k">To move</span>
          <span class="v" data-mark={s.toMove}>{s.phase === 'playing' ? s.toMove : '—'}</span>
        </div>
      </div>

      {#if playing && mover && mover.pieceCount >= MAX_PIECES}
        <div class="panel oldest" role="status">
          {#if myTurn}
            You have {MAX_PIECES} pieces — this move removes your <strong>oldest</strong> one.
          {:else}
            {labelFor(s.toMove)} has {MAX_PIECES} pieces — their oldest will vanish this move.
          {/if}
        </div>
      {/if}

      {#if me && playing}
        <button class="btn danger" class:confirm={confirmResign} onclick={resign}>
          {confirmResign ? 'Click again to resign' : 'Resign'}
        </button>
      {/if}

      <details class="panel rules">
        <summary>Rules</summary>
        <ul>
          <li>Three in a row wins. X moves first.</li>
          <li>10 s each. Your clock only runs on your turn.</li>
          <li>After your move: +2 s (your moves 1–10), +1 s (11–30), then +0.</li>
          <li>Max 3 pieces each — a 4th removes your oldest. You can't place on it.</li>
          <li>Clock at zero, resigning, or leaving for 30 s loses.</li>
        </ul>
      </details>
    </aside>
  </div>
{/if}

<style>
  .game {
    display: grid;
    grid-template-columns: minmax(0, 460px) minmax(220px, 300px);
    gap: 1.5rem;
    justify-content: center;
    align-items: start;
    padding-top: 0.5rem;
  }

  @media (max-width: 760px) {
    .game {
      grid-template-columns: minmax(0, 460px);
    }
  }

  .column {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .board-wrap {
    position: relative;
  }

  .status {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    font-weight: 600;
    color: var(--muted);
    min-height: 1.5rem;
  }

  .status.mine {
    color: var(--text);
  }

  .tag {
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    background: var(--surface-2);
    padding: 0.15rem 0.5rem;
    border-radius: 999px;
  }

  .side {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.1rem;
    box-shadow: var(--shadow);
  }

  .panel h3 {
    margin: 0 0 0.35rem;
    font-size: 1rem;
  }

  .panel p {
    margin: 0 0 0.75rem;
  }

  .center {
    max-width: 420px;
    margin: 4rem auto;
    text-align: center;
  }

  .muted {
    color: var(--muted);
  }

  .link {
    display: flex;
    gap: 0.5rem;
  }

  .link input {
    flex: 1;
    min-width: 0;
    font: inherit;
    font-size: 0.85rem;
    padding: 0.5rem 0.6rem;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--cell);
    color: var(--text);
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    text-align: center;
    padding: 0.8rem 0.5rem;
  }

  .k {
    display: block;
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
  }

  .v {
    font-size: 1.35rem;
    font-weight: 700;
  }

  .v[data-mark='X'] {
    color: var(--x);
  }

  .v[data-mark='O'] {
    color: var(--o);
  }

  .oldest {
    font-size: 0.9rem;
    line-height: 1.4;
    border-color: color-mix(in srgb, var(--win) 60%, var(--border));
    background: color-mix(in srgb, var(--win) 12%, var(--surface));
  }

  .rules summary {
    cursor: pointer;
    font-weight: 600;
  }

  .rules ul {
    margin: 0.6rem 0 0;
    padding-left: 1.1rem;
    color: var(--muted);
    font-size: 0.88rem;
    line-height: 1.5;
  }

  .notice {
    position: absolute;
    left: 50%;
    bottom: 12px;
    transform: translateX(-50%);
    background: var(--accent);
    color: var(--accent-text);
    padding: 0.4rem 0.85rem;
    border-radius: 999px;
    font-size: 0.85rem;
    font-weight: 600;
    z-index: 4;
  }
</style>
