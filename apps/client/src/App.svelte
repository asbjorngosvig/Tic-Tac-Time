<script lang="ts">
  import { router } from './lib/router.svelte';
  import { countPageView } from './lib/analytics';
  import { room } from './lib/room.svelte';
  import { isMuted, setMuted } from './lib/sound';
  import { player } from './lib/account.svelte';
  import { liveGame } from './lib/liveGame.svelte';
  import PixelArrow from './components/PixelArrow.svelte';
  import Piece from './components/Piece.svelte';
  import NameDialog from './components/NameDialog.svelte';
  import Landing from './routes/Landing.svelte';
  import Game from './routes/Game.svelte';
  import Rules from './routes/Rules.svelte';
  import Queue from './routes/Queue.svelte';
  import Profile from './routes/Profile.svelte';
  import Leaderboards from './routes/Leaderboards.svelte';
  import Reserved from './routes/Reserved.svelte';
  import Privacy from './routes/Privacy.svelte';

  let muted = $state(isMuted());

  function toggleMute(): void {
    muted = !muted;
    setMuted(muted);
  }

  const TITLES = {
    landing: 'Tic Tac Time',
    rules: 'Rules · Tic Tac Time',
    privacy: 'Privacy · Tic Tac Time',
    profile: 'Profile · Tic Tac Time',
    leaderboards: 'Leaderboards · Tic Tac Time',
    game: 'Game · Tic Tac Time',
    queue: 'Finding an opponent · Tic Tac Time',
    missing: 'Not found · Tic Tac Time',
  } as const;

  $effect(() => {
    const name = router.profileName;
    document.title = name ? `${name} · Tic Tac Time` : TITLES[router.page];
  });

  $effect(() => {
    countPageView(router.page, router.profileName !== null);
  });
</script>

<header>
  <a class="logo" href="/" onclick={router.link} aria-label="Tic Tac Time, home">
    <span class="glyphs"><Piece mark="X" /><Piece mark="O" /></span>
    <span class="word">Tic Tac Time</span>
  </a>
  <div class="right">
    {#if !room.connected}
      <span class="chip offline" role="status">Reconnecting…</span>
    {/if}
    {#if router.page !== 'rules'}
      <a
        class="chip nav"
        href="/rules"
        onclick={router.link}
        target={router.gameId ? '_blank' : null}>Rules</a
      >
    {/if}
    {#if player.session}
      <button
        class="chip me"
        onclick={() => player.openDialog()}
        aria-haspopup="dialog"
        title={player.session.registered ? 'Logged in' : 'Change name or log in'}
      >
        <span class="me-name">{player.session.name}</span>
        {#if player.session.registered}<span class="sr-only">(logged in)</span>{/if}
      </button>
    {:else if player.loaded}
      <button class="chip me" onclick={() => player.openDialog('login')} aria-haspopup="dialog"
        >Log in</button
      >
    {/if}
    <button class="chip sound" onclick={toggleMute} aria-pressed={!muted}>
      Sound <span class="state">{muted ? 'off' : 'on'}</span>
    </button>
  </div>
</header>

{#if liveGame.away}
  <!-- Seated in a running game elsewhere: its clock may be ticking. -->
  <a class="live-bar" href="/game/{liveGame.roomId}" onclick={router.link}>
    <span class="blink" aria-hidden="true">●</span>
    <span class="go">Back to your game <PixelArrow /></span>
  </a>
{:else if liveGame.endedId}
  <!-- That game ended while you were away: its result, rating change and rematch are there. -->
  <div class="live-bar ended">
    <a class="go" href="/game/{liveGame.endedId}" onclick={router.link}
      >Game over · See result <PixelArrow /></a
    >
    <button class="dismiss" onclick={() => liveGame.dismissEnded()} aria-label="Dismiss">✕</button>
  </div>
{/if}

<NameDialog />

<main>
  {#if router.page === 'game' && router.gameId}
    {#key router.gameId}
      <Game roomId={router.gameId} />
    {/key}
  {:else if router.page === 'queue'}
    <Queue />
  {:else if router.page === 'rules'}
    <Rules />
  {:else if router.page === 'privacy'}
    <Privacy />
  {:else if router.page === 'profile'}
    <Profile />
  {:else if router.page === 'leaderboards'}
    <Leaderboards />
  {:else if router.page === 'missing'}
    <Reserved />
  {:else}
    <Landing />
  {/if}
</main>

{#if router.page !== 'game' && router.page !== 'privacy'}
  <footer>
    <a href="/privacy" onclick={router.link}>Privacy</a>
  </footer>
{/if}

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    max-width: var(--page);
    margin: 0 auto;
    padding: 1rem var(--gutter) 0.85rem;
    border-bottom: 3px solid var(--text);
  }

  .logo {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 44px;
    text-decoration: none;
  }

  /* 44px tap targets for the header controls; never wrap ("Log in" on a phone). */
  .right .chip {
    min-height: 44px;
    white-space: nowrap;
  }

  .live-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.35rem 0.9rem;
    min-height: 44px;
    padding: 0.4rem var(--gutter);
    background: var(--a-amber);
    color: var(--a-outline);
    border-bottom: 3px solid var(--a-outline);
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    text-decoration: none;
  }

  .live-bar .go {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .live-bar:hover .go,
  .live-bar:focus-visible .go,
  .live-bar .go:hover,
  .live-bar .go:focus-visible {
    text-decoration-thickness: 3px;
  }

  .live-bar.ended {
    position: relative;
    background: var(--surface);
    color: var(--text);
    border-bottom-color: var(--text);
  }

  .live-bar.ended .go {
    color: inherit;
    min-height: 44px;
  }

  .live-bar .dismiss {
    position: absolute;
    right: var(--gutter);
    top: 50%;
    transform: translateY(-50%);
    min-width: 44px;
    min-height: 44px;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .glyphs {
    display: flex;
    gap: 2px;
  }

  .glyphs :global(.piece) {
    width: 1.5rem;
    height: 1.5rem;
  }

  .word {
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: 1rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .right {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .me-name {
    display: inline-block;
    max-width: 10ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: bottom;
    /* VT323 keeps the name's case (Silkscreen has no lowercase). */
    font-family: var(--font-term);
    font-size: 1.3rem;
    letter-spacing: 0.02em;
    line-height: 0.6;
    text-transform: none;
  }

  .offline {
    color: var(--danger);
    border-color: var(--danger);
  }

  .state {
    display: inline-block;
    min-width: 3ch;
    text-align: left;
  }

  .sound[aria-pressed='false'] {
    border-style: dashed;
    color: var(--muted);
    border-color: var(--muted);
  }

  main {
    max-width: var(--page);
    margin: 0 auto;
    padding: 0 var(--gutter) 4rem;
  }

  footer {
    max-width: var(--page);
    margin: 0 auto;
    padding: 0 var(--gutter) 1.5rem;
  }

  footer a {
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--muted);
  }

  @media (max-width: 479px) {
    .word {
      display: none;
    }

    header {
      gap: 0.5rem;
    }

    .right {
      gap: 0.4rem;
    }

    .right .chip {
      padding-inline: 0.5rem;
    }
  }
</style>
