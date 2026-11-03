<script lang="ts">
  import type { Mark, PlayerView } from '@ttt/shared';
  import { MAX_PIECES } from '@ttt/shared';
  import { formatClock } from '../lib/format';
  import Piece from './Piece.svelte';
  import { serverNow } from '../lib/timeSync';

  interface Props {
    mark: Mark;
    player: PlayerView;
    label: string;
    /** Server timestamp the clock started running, or null when stopped. */
    runningSince: number | null;
    forfeitMs: number;
  }

  let { mark, player, label, runningSince, forfeitMs }: Props = $props();

  let now = $state(serverNow());

  // Re-render every animation frame while either the clock or a forfeit countdown is live.
  $effect(() => {
    if (runningSince === null && player.disconnectedAt === null) return;
    let raf = 0;
    const tick = (): void => {
      now = serverNow();
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });

  const displayMs = $derived(
    runningSince === null ? player.remainingMs : player.remainingMs - (now - runningSince),
  );
  const active = $derived(runningSince !== null);
  const low = $derived(active && displayMs < 3000);
  const forfeitIn = $derived(
    player.disconnectedAt === null
      ? null
      : Math.max(0, Math.ceil((player.disconnectedAt + forfeitMs - now) / 1000)),
  );
</script>

<!-- One face of a two-faced chess clock: the running side has its plunger raised. -->
<div class="face" class:active class:low data-mark={mark}>
  <span class="plunger" aria-hidden="true"></span>
  <div class="window">
    <div class="time tabular" aria-live="off">{formatClock(displayMs)}</div>
  </div>
  <div class="who">
    <span class="glyph"><Piece {mark} /></span>
    <span class="name">{label}</span>
    <span class="pieces" aria-label="{player.pieceCount} of {MAX_PIECES} pieces on board">
      {#each Array(MAX_PIECES) as _, i (i)}
        <span class="pip" class:filled={i < player.pieceCount}></span>
      {/each}
    </span>
  </div>
  {#if !player.joined}
    <div class="status">Waiting…</div>
  {:else if !player.connected}
    <div class="status away" title="Disconnected">
      {forfeitIn !== null ? `Away · forfeits in ${forfeitIn}s` : 'Away'}
    </div>
  {/if}
</div>

<style>
  .face {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .face[data-mark='X'] {
    --c: var(--x);
  }

  .face[data-mark='O'] {
    --c: var(--o);
  }

  /* Sits on top of the clock case (see .case in Game.svelte). */
  .plunger {
    position: absolute;
    left: 50%;
    bottom: 100%;
    width: 44%;
    height: 5px;
    /* The case's padding (12px) plus its border (2px). */
    margin-bottom: 14px;
    transform: translateX(-50%);
    background: var(--text);
    transition:
      height 120ms,
      background 120ms;
  }

  .active .plunger {
    height: 14px;
    background: var(--live);
    outline: 1.5px solid var(--text);
  }

  .window {
    background: var(--surface-2);
    border: 1.5px solid var(--rule);
    padding: 0.35rem 0.6rem 0.25rem;
    transition:
      background 120ms,
      border-color 120ms;
  }

  .active .window {
    background: var(--bg);
    border: 2px solid var(--text);
    padding: calc(0.35rem - 0.5px) calc(0.6rem - 0.5px) calc(0.25rem - 0.5px);
  }

  .time {
    font-size: clamp(2.1rem, 9.5vw, 3rem);
    font-weight: 600;
    line-height: 1.05;
    letter-spacing: -0.02em;
    text-align: center;
    color: var(--muted);
  }

  .active .time {
    color: var(--text);
  }

  .low .time {
    color: var(--danger);
  }

  .who {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
  }

  .glyph {
    flex: none;
    width: 1rem;
    height: 1rem;
  }

  .glyph :global(.piece) {
    stroke-width: 16;
  }

  .name {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pieces {
    display: flex;
    gap: 3px;
  }

  .pip {
    width: 7px;
    height: 7px;
    border: 1.5px solid var(--c);
  }

  .pip.filled {
    background: var(--c);
  }

  .status {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    letter-spacing: 0.04em;
    color: var(--muted);
  }

  .away {
    color: var(--danger);
    font-weight: 600;
  }
</style>
