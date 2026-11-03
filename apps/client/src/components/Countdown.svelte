<script lang="ts">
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
</script>

<div class="overlay" role="status" aria-live="assertive">
  {#key n}
    <span class="n">{n}</span>
  {/key}
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--bg) 55%, transparent);
    backdrop-filter: blur(2px);
    border-radius: 18px;
    z-index: 2;
  }

  .n {
    font-size: 7rem;
    font-weight: 900;
    animation: tick 900ms ease-out;
  }

  @keyframes tick {
    from {
      transform: scale(1.5);
      opacity: 0;
    }
    30% {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
