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
    /**
     * The viewer is seated: squares stay focusable when they can't be played (aria-disabled), so
     * keyboard focus stays on the board after a move instead of dropping to the page.
     */
    keepFocus?: boolean;
  }

  let { board, playable, lastMove, moveKey, winLine, onMove, keepFocus = false }: Props = $props();
</script>

<div class="board" class:interactive={playable !== null} role="grid" aria-label="Board">
  {#each board as cell, i (i)}
    {@const winning = winLine?.includes(i) ?? false}
    {@const off = playable === null || cell !== null}
    <button
      class="cell"
      class:winning
      disabled={off && !keepFocus}
      aria-disabled={off && keepFocus ? 'true' : undefined}
      onclick={() => {
        if (!off) onMove(i);
      }}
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
  /* A pixel cabinet screen: thick ink frame and grid lines, hard shadow. */
  .board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    width: 100%;
    aspect-ratio: 1;
    background: var(--grid);
    border: 4px solid var(--grid);
    box-shadow: var(--shadow);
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

  .interactive .cell:not(:disabled, [aria-disabled='true']) {
    cursor: pointer;
  }

  .interactive .cell:not(:disabled, [aria-disabled='true']):hover {
    background: var(--cell-hover);
  }

  .cell:disabled {
    opacity: 1;
  }

  .cell.winning {
    background: color-mix(in srgb, var(--win) 30%, var(--cell));
    box-shadow: inset 0 0 0 5px var(--win);
  }

  .placed,
  .ghost,
  .preview {
    position: absolute;
    inset: 10%;
    display: grid;
  }

  .preview {
    opacity: 0;
    transition: opacity 100ms;
  }

  .cell:hover .preview,
  .cell:focus-visible .preview {
    opacity: 0.25;
  }

  /* Keyboard focus: a thick ring inside the square, a colour the grid never uses. */
  .cell:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 5px var(--focus);
  }

  .fresh {
    animation: pop 180ms steps(3, jump-start);
  }

  .ghost {
    animation: vanish 420ms steps(4) forwards;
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
