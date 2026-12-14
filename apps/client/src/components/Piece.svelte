<script lang="ts">
  import type { Mark } from '@ttt/shared';

  /** The X / O glyph, a 7×7 pixel sprite drawn the same way on the board, clocks, logo and rules. */
  let { mark, class: cls = '' }: { mark: Mark; class?: string } = $props();

  const SPRITES: Record<Mark, string[]> = {
    X: ['#.....#', '##...##', '.##.##.', '..###..', '.##.##.', '##...##', '#.....#'],
    O: ['..###..', '.#####.', '##...##', '##...##', '##...##', '.#####.', '..###..'],
  };

  function path(rows: string[]): string {
    let d = '';
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === '#') d += `M${x} ${y}h1v1h-1z`;
    });
    return d;
  }

  const PATHS: Record<Mark, string> = { X: path(SPRITES.X), O: path(SPRITES.O) };
</script>

<svg
  viewBox="-2 -2 11 11"
  class="piece {mark === 'X' ? 'x' : 'o'} {cls}"
  aria-hidden="true"
  shape-rendering="crispEdges"
>
  <path d={PATHS[mark]} />
</svg>

<style>
  .piece {
    display: block;
    width: 100%;
    height: 100%;
  }

  .x {
    fill: var(--x);
  }

  .o {
    fill: var(--o);
  }
</style>
