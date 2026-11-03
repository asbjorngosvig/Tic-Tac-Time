<script lang="ts">
  import type { Mark } from '@ttt/shared';

  /** The X / O glyph, drawn the same way on the board, clocks, logo and rules figures. */
  let { mark, class: cls = '' }: { mark: Mark; class?: string } = $props();
</script>

{#if mark === 'X'}
  <svg viewBox="0 0 100 100" class="piece x {cls}" aria-hidden="true">
    <path d="M24 24 L76 76 M76 24 L24 76" />
  </svg>
{:else}
  <svg viewBox="0 0 100 100" class="piece o {cls}" aria-hidden="true">
    <circle cx="50" cy="50" r="27" />
  </svg>
{/if}

<style>
  .piece {
    display: block;
    width: 100%;
    height: 100%;
    fill: none;
    stroke-width: 12;
  }

  .x {
    stroke: var(--x);
    stroke-linecap: square;
  }

  .o {
    stroke: var(--o);
  }
</style>
