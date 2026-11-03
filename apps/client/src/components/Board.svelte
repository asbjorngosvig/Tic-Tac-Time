<script lang="ts">
  import type { Cell, LastMove, Mark } from '@ttt/shared';

  interface Props {
    board: Cell[];
    /** Mark the viewer plays when it is their turn and the game is live; null disables input. */
    playable: Mark | null;
    lastMove: LastMove | null;
    moveKey: number;
    winLine: number[] | null;
    onMove: (cell: number) => void;
  }

  let { board, playable, lastMove, moveKey, winLine, onMove }: Props = $props();
</script>

{#snippet piece(mark: Mark)}
  {#if mark === 'X'}
    <svg viewBox="0 0 100 100" class="piece x" aria-hidden="true">
      <path d="M24 24 L76 76 M76 24 L24 76" />
    </svg>
  {:else}
    <svg viewBox="0 0 100 100" class="piece o" aria-hidden="true">
      <circle cx="50" cy="50" r="27" />
    </svg>
  {/if}
{/snippet}

<div class="board" class:interactive={playable !== null} role="grid" aria-label="Board">
  {#each board as cell, i (i)}
    {@const winning = winLine?.includes(i) ?? false}
    <button
      class="cell"
      class:winning
      disabled={playable === null || cell !== null}
      onclick={() => onMove(i)}
      aria-label={cell ? `Square ${i + 1}: ${cell}` : `Square ${i + 1}: empty`}
    >
      {#if cell}
        {#key lastMove?.cell === i ? moveKey : -1}
          <span class="placed" class:fresh={lastMove?.cell === i && moveKey > 0}>
            {@render piece(cell)}
          </span>
        {/key}
      {:else if lastMove?.removed === i && moveKey > 0}
        {#key moveKey}
          <span class="ghost">{@render piece(lastMove.by)}</span>
        {/key}
      {:else if playable}
        <span class="preview">{@render piece(playable)}</span>
      {/if}
    </button>
  {/each}
</div>

<style>
  .board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    width: min(100%, 420px);
    aspect-ratio: 1;
    margin: 0 auto;
    padding: 8px;
    background: var(--surface-2);
    border-radius: 18px;
  }

  .cell {
    position: relative;
    display: grid;
    place-items: center;
    border: none;
    border-radius: 12px;
    background: var(--cell);
    padding: 0;
    cursor: default;
    transition: background 100ms;
  }

  .interactive .cell:not(:disabled) {
    cursor: pointer;
  }

  .interactive .cell:not(:disabled):hover {
    background: var(--cell-hover);
  }

  .cell:disabled {
    opacity: 1;
  }

  .cell.winning {
    background: color-mix(in srgb, var(--win) 35%, var(--cell));
  }

  .placed,
  .ghost,
  .preview {
    position: absolute;
    inset: 12%;
    display: grid;
  }

  .piece {
    width: 100%;
    height: 100%;
    fill: none;
    stroke-width: 11;
    stroke-linecap: round;
  }

  .piece.x {
    stroke: var(--x);
  }

  .piece.o {
    stroke: var(--o);
  }

  .preview {
    opacity: 0;
    transition: opacity 100ms;
  }

  .cell:hover .preview {
    opacity: 0.18;
  }

  .fresh {
    animation: pop 180ms cubic-bezier(0.3, 1.6, 0.6, 1);
  }

  .ghost {
    animation: vanish 420ms ease-out forwards;
  }

  @keyframes pop {
    from {
      transform: scale(0.55);
      opacity: 0.4;
    }
    to {
      transform: scale(1);
      opacity: 1;
    }
  }

  @keyframes vanish {
    from {
      transform: scale(1);
      opacity: 0.7;
    }
    to {
      transform: scale(0.6);
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .fresh,
    .ghost {
      animation: none;
    }
    .ghost {
      display: none;
    }
  }
</style>
