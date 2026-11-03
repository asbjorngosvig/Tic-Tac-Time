<script lang="ts">
  import type { Cell, LastMove, Mark } from '@ttt/shared';
  import Piece from './Piece.svelte';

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
            <Piece mark={cell} />
          </span>
        {/key}
      {:else if lastMove?.removed === i && moveKey > 0}
        {#key moveKey}
          <span class="ghost"><Piece mark={lastMove.by} /></span>
        {/key}
      {:else if playable}
        <span class="preview"><Piece mark={playable} /></span>
      {/if}
    </button>
  {/each}
</div>

<style>
  /* Drawn like a hash on paper: ink lines between the squares, no outer frame. */
  .board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
    width: 100%;
    aspect-ratio: 1;
    background: var(--grid);
  }

  .cell {
    position: relative;
    display: grid;
    place-items: center;
    border: none;
    border-radius: 0;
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
    background: color-mix(in srgb, var(--win) 38%, var(--cell));
  }

  .placed,
  .ghost,
  .preview {
    position: absolute;
    inset: 14%;
    display: grid;
  }

  .preview {
    opacity: 0;
    transition: opacity 100ms;
  }

  .cell:hover .preview {
    opacity: 0.2;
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
