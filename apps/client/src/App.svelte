<script lang="ts">
  import { router } from './lib/router.svelte';
  import { room } from './lib/room.svelte';
  import { isMuted, setMuted } from './lib/sound';
  import Piece from './components/Piece.svelte';
  import Landing from './routes/Landing.svelte';
  import Game from './routes/Game.svelte';
  import Rules from './routes/Rules.svelte';
  import Queue from './routes/Queue.svelte';
  import Reserved from './routes/Reserved.svelte';

  let muted = $state(isMuted());

  function toggleMute(): void {
    muted = !muted;
    setMuted(muted);
  }

  const TITLES = {
    landing: 'Tic Tac Time',
    rules: 'Rules · Tic Tac Time',
    profile: 'Profile · Tic Tac Time',
    leaderboards: 'Leaderboards · Tic Tac Time',
    game: 'Game · Tic Tac Time',
    queue: 'Finding an opponent · Tic Tac Time',
    missing: 'Not found · Tic Tac Time',
  } as const;

  $effect(() => {
    document.title = TITLES[router.page];
  });
</script>

<header>
  <a class="logo" href="/" onclick={router.link} aria-label="Tic Tac Time, home">
    <span class="glyphs"><Piece mark="X" /><Piece mark="O" /></span>
    <span class="word">Tic Tac Time</span>
  </a>
  <div class="right">
    {#if !room.connected}
      <span class="offline caps" role="status">Reconnecting…</span>
    {/if}
    {#if router.page !== 'rules'}
      <a
        class="nav caps"
        href="/rules"
        onclick={router.link}
        target={router.gameId ? '_blank' : null}>Rules</a
      >
    {/if}
    <button class="sound caps" onclick={toggleMute} aria-pressed={!muted}>
      Sound <span class="state">{muted ? 'off' : 'on'}</span>
    </button>
  </div>
</header>

<main>
  {#if router.page === 'game' && router.gameId}
    {#key router.gameId}
      <Game roomId={router.gameId} />
    {/key}
  {:else if router.page === 'queue'}
    <Queue />
  {:else if router.page === 'rules'}
    <Rules />
  {:else if router.page === 'profile'}
    <Reserved kind="profile" />
  {:else if router.page === 'leaderboards'}
    <Reserved kind="leaderboards" />
  {:else if router.page === 'missing'}
    <Reserved kind="missing" />
  {:else}
    <Landing />
  {/if}
</main>

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    max-width: var(--page);
    margin: 0 auto;
    padding: 0.85rem var(--gutter) 0.7rem;
    border-bottom: 3px double var(--text);
  }

  .logo {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    text-decoration: none;
  }

  .glyphs {
    display: flex;
    gap: 1px;
  }

  .glyphs :global(.piece) {
    width: 1.35rem;
    height: 1.35rem;
    stroke-width: 15;
  }

  .word {
    font-family: var(--font-display);
    font-stretch: 72%;
    font-weight: 900;
    font-size: 1.3rem;
    letter-spacing: 0.01em;
    text-transform: uppercase;
  }

  .right {
    display: flex;
    align-items: center;
    gap: 1.25rem;
  }

  .offline {
    color: var(--danger);
  }

  .nav {
    text-decoration: none;
    color: var(--text);
  }

  .nav:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .sound {
    border: none;
    background: none;
    padding: 0.25rem 0;
    color: var(--text);
  }

  .state {
    display: inline-block;
    min-width: 3ch;
    text-align: left;
    color: var(--muted);
  }

  .sound[aria-pressed='true'] .state {
    color: var(--text);
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 3px;
  }

  main {
    max-width: var(--page);
    margin: 0 auto;
    padding: 0 var(--gutter) 4rem;
  }

  @media (max-width: 420px) {
    .word {
      font-size: 1.1rem;
    }
    .right {
      gap: 0.9rem;
    }
  }
</style>
