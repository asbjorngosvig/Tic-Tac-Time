<script lang="ts">
  import { router } from './lib/router.svelte';
  import { room } from './lib/room.svelte';
  import { isMuted, setMuted } from './lib/sound';
  import Landing from './routes/Landing.svelte';
  import Game from './routes/Game.svelte';

  let muted = $state(isMuted());

  function toggleMute(): void {
    muted = !muted;
    setMuted(muted);
  }

  function home(e: MouseEvent): void {
    e.preventDefault();
    router.go('/');
  }
</script>

<header>
  <a class="logo" href="/" onclick={home}>
    <span class="x">✕</span><span class="o">◯</span> Tic Tac Time
  </a>
  <div class="right">
    {#if !room.connected}
      <span class="offline" role="status">Reconnecting…</span>
    {/if}
    <button class="icon" onclick={toggleMute} aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}>
      {muted ? '🔇' : '🔊'}
    </button>
  </div>
</header>

<main>
  {#if router.gameId}
    {#key router.gameId}
      <Game roomId={router.gameId} />
    {/key}
  {:else}
    <Landing />
  {/if}
</main>

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.9rem 1.25rem;
    max-width: 960px;
    margin: 0 auto;
  }

  .logo {
    font-weight: 800;
    font-size: 1.1rem;
    letter-spacing: -0.01em;
    color: var(--text);
    text-decoration: none;
  }

  .x {
    color: var(--x);
  }

  .o {
    color: var(--o);
    margin-right: 0.35rem;
  }

  .right {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .offline {
    font-size: 0.85rem;
    color: var(--danger);
    font-weight: 600;
  }

  .icon {
    border: none;
    background: transparent;
    font-size: 1.15rem;
    padding: 0.25rem;
  }

  main {
    max-width: 960px;
    margin: 0 auto;
    padding: 0 1rem 2rem;
  }
</style>
