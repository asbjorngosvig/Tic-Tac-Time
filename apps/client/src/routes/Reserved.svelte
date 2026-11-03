<script lang="ts">
  import CreateGame from '../components/CreateGame.svelte';
  import { router } from '../lib/router.svelte';

  /** Placeholder pages for sections that don't exist yet (and unknown paths). */
  let { kind }: { kind: 'profile' | 'leaderboards' | 'missing' } = $props();

  const COPY = {
    profile: {
      n: '02',
      kicker: 'Section reserved',
      title: 'Profile',
      body: [
        "There are no accounts yet. You play by link, and nobody's record is kept once a room closes.",
        'When accounts exist, your games and results will be listed here.',
      ],
    },
    leaderboards: {
      n: '03',
      kicker: 'Section reserved',
      title: 'Leaderboards',
      body: [
        'Every game is unrated for now, so there is no table to print.',
        'Ratings need accounts first. Until then, the only standings are the ones you keep yourself.',
      ],
    },
    missing: {
      n: '—',
      kicker: 'Page not found',
      title: 'Nothing here',
      body: ['This page is not in the manual. Check the address, or start a game instead.'],
    },
  } as const;

  const c = $derived(COPY[kind]);
</script>

<article class="reserved">
  <div class="num tabular" aria-hidden="true">{c.n}</div>
  <div class="text">
    <p class="caps">{c.kicker}</p>
    <h1 class:struck={kind !== 'missing'}>{c.title}</h1>
    {#each c.body as para, i (i)}
      <p class="body">{para}</p>
    {/each}
    <div class="actions">
      <CreateGame size="normal" />
      <a href="/rules" onclick={router.link}>Read the rules</a>
    </div>
  </div>
</article>

<style>
  .reserved {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem 2rem;
    padding: 3rem 0;
  }

  .num {
    font-size: 0.95rem;
    color: var(--muted);
    border-top: 2px solid var(--text);
    padding-top: 0.5rem;
    max-width: 6rem;
  }

  .text {
    max-width: 34rem;
  }

  .caps {
    margin: 0 0 0.75rem;
  }

  h1 {
    font-size: clamp(2.6rem, 9vw, 4.5rem);
    font-weight: 900;
    text-transform: uppercase;
    margin-bottom: 1.25rem;
  }

  .struck {
    /* Struck through like a crossed-out line on a printed form. */
    text-decoration: line-through;
    text-decoration-color: var(--x);
    text-decoration-thickness: 0.09em;
  }

  .body {
    font-size: 1.15rem;
    margin: 0 0 0.9rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem 1.5rem;
    margin-top: 2rem;
    padding-top: 1.25rem;
    border-top: 1px solid var(--rule);
  }

  .actions a {
    font-family: var(--font-mono);
    font-size: 0.82rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    text-underline-offset: 4px;
  }

  @media (min-width: 720px) {
    .reserved {
      grid-template-columns: 8rem minmax(0, 1fr);
      padding-top: 4.5rem;
    }
    .num {
      font-size: 1.1rem;
    }
  }
</style>
