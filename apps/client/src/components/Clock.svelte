<script lang="ts">
  import type { Mark, PlayerView } from '@ttt/shared';
  import { MAX_PIECES } from '@ttt/shared';
  import { formatClock } from '../lib/format';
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

<div class="clock" class:active class:low data-mark={mark}>
  <div class="who">
    <span class="mark">{mark === 'X' ? '✕' : '◯'}</span>
    <span class="label">{label}</span>
    {#if !player.joined}
      <span class="waiting">waiting…</span>
    {:else if !player.connected}
      <span class="away" title="Disconnected">
        {forfeitIn !== null ? `away · forfeits in ${forfeitIn}s` : 'away'}
      </span>
    {/if}
  </div>
  <div class="pieces" aria-label="{player.pieceCount} of {MAX_PIECES} pieces on board">
    {#each Array(MAX_PIECES) as _, i (i)}
      <span class="dot" class:filled={i < player.pieceCount}></span>
    {/each}
  </div>
  <div class="time tabular" aria-live="off">{formatClock(displayMs)}</div>
</div>

<style>
  .clock {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: 1rem;
    padding: 0.7rem 1rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    transition:
      border-color 150ms,
      background 150ms;
  }

  .clock[data-mark='X'] {
    --c: var(--x);
  }

  .clock[data-mark='O'] {
    --c: var(--o);
  }

  .clock.active {
    border-color: var(--c);
    box-shadow:
      0 0 0 2px color-mix(in srgb, var(--c) 35%, transparent),
      var(--shadow);
  }

  .who {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .mark {
    color: var(--c);
    font-weight: 900;
    font-size: 1.15rem;
  }

  .label {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .away {
    font-size: 0.78rem;
    color: var(--danger);
    font-weight: 600;
  }

  .waiting {
    font-size: 0.78rem;
    color: var(--muted);
  }

  .pieces {
    display: flex;
    gap: 4px;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid var(--c);
  }

  .dot.filled {
    background: var(--c);
  }

  .time {
    font-size: 1.9rem;
    font-weight: 700;
    min-width: 4.5ch;
    text-align: right;
    padding: 0.1rem 0.5rem;
    border-radius: 8px;
    color: var(--muted);
  }

  .active .time {
    color: var(--text);
    background: color-mix(in srgb, var(--c) 14%, transparent);
  }

  .low .time {
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 14%, transparent);
  }
</style>
