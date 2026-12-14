<script lang="ts">
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';
  import { serverNow } from '../lib/timeSync';

  let { endsAt }: { endsAt: number } = $props();

  let now = $state(serverNow());

  $effect(() => {
    let raf = 0;
    const tick = (): void => {
      now = serverNow();
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });

  const n = $derived(Math.max(1, Math.ceil((endsAt - now) / 1000)));
  const d = $derived(pixelPath(String(n)));
  const w = $derived(pixelWidth(String(n)));
</script>

<div class="overlay" role="status" aria-live="assertive">
  {#key n}
    <svg
      class="n"
      viewBox="-1 -1 {w + 2} {PIXEL_ROWS + 2}"
      aria-hidden="true"
      shape-rendering="crispEdges"
    >
      <path class="gx" {d} transform="translate(-0.4 0)" />
      <path class="go" {d} transform="translate(0.4 0)" />
      <path class="ink" {d} />
    </svg>
    <span class="sr-only">{n}</span>
  {/key}
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--bg) 80%, transparent);
    z-index: 2;
  }

  .n {
    height: 40%;
    width: auto;
    animation: tick 900ms steps(3, jump-start);
  }

  .ink {
    fill: var(--text);
  }
  .gx {
    fill: var(--x);
  }
  .go {
    fill: var(--o);
  }

  @keyframes tick {
    from {
      transform: scale(1.6);
      opacity: 0;
    }
    35% {
      opacity: 1;
      transform: scale(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .n {
      animation: none;
    }
  }
</style>
