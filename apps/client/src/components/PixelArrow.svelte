<script lang="ts">
  /** A small pixel-art triangle, drawn rather than typed so it never turns into an emoji. */
  let { dir = 'right', class: cls = '' }: { dir?: 'right' | 'down'; class?: string } = $props();
</script>

<svg
  class="pixel-arrow is-{dir} {cls}"
  viewBox={dir === 'right' ? '0 0 4 7' : '0 0 7 4'}
  aria-hidden="true"
  shape-rendering="crispEdges"
>
  <path
    d={dir === 'right'
      ? 'M0 0h1v7h-1zM1 1h1v5h-1zM2 2h1v3h-1zM3 3h1v1h-1z'
      : 'M0 0h7v1h-7zM1 1h5v1h-5zM2 2h3v1h-3zM3 3h1v1h-1z'}
  />
</svg>

<style>
  .pixel-arrow {
    flex: none;
    fill: currentColor;
    width: 0.6em;
    height: 1em;
  }

  .is-down {
    width: 0.9em;
    height: 0.5em;
  }
</style>
