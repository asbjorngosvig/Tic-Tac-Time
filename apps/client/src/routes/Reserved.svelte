<script lang="ts">
  import CreateGame from '../components/CreateGame.svelte';
  import { router } from '../lib/router.svelte';
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';

  /** Placeholder pages for sections that don't exist yet (and unknown paths). */
  let { kind }: { kind: 'profile' | 'leaderboards' | 'missing' } = $props();

  const COPY = {
    profile: {
      kicker: 'Locked level',
      title: 'Profile',
      body: [
        "There are no accounts yet. You play by link, and nobody's record is kept once a room closes.",
        'When accounts exist, your games and results will be listed here.',
      ],
    },
    leaderboards: {
      kicker: 'Locked level',
      title: 'Leaderboards',
      body: [
        'Every game is unrated for now, so there is no table to print.',
        'Ratings need accounts first. Until then, the only standings are the ones you keep yourself.',
      ],
    },
    missing: {
      kicker: 'Page not found',
      title: 'Nothing here',
      body: ["There's no level at this address. Check the link, or create a game instead."],
    },
  } as const;

  const c = $derived(COPY[kind]);

  // Padlock sprite for locked sections; a pixel 404 for unknown paths.
  const LOCK = [
    '..#####..',
    '.##...##.',
    '.#.....#.',
    '.#.....#.',
    '#########',
    '#########',
    '####.####',
    '####.####',
    '#########',
    '#########',
  ];
  const lockD = LOCK.flatMap((row, y) =>
    [...row].map((ch, x) => (ch === '#' ? `M${x} ${y}h1v1h-1z` : '')),
  ).join('');
  const notFoundW = pixelWidth('404');
  const notFoundD = pixelPath('404');
</script>

<article class="page reserved">
  <div class="sprite" aria-hidden="true">
    {#if kind === 'missing'}
      <svg viewBox="-1 -1 {notFoundW + 2} {PIXEL_ROWS + 2}" shape-rendering="crispEdges">
        <path d={notFoundD} />
      </svg>
    {:else}
      <svg viewBox="-1 -1 11 12" shape-rendering="crispEdges"><path d={lockD} /></svg>
    {/if}
  </div>
  <div class="text">
    <p class="kicker">{c.kicker}</p>
    <h1 class="page-title">{c.title}</h1>
    {#each c.body as para, i (i)}
      <p class="body">{para}</p>
    {/each}
    <div class="actions">
      <CreateGame size="normal" />
      <a class="chip" href="/rules" onclick={router.link}>Read the rules</a>
    </div>
  </div>
</article>

<style>
  .reserved {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem 3rem;
    padding-top: 3rem;
  }

  .sprite svg {
    display: block;
    width: 96px;
    fill: var(--muted);
  }

  .text {
    max-width: 36rem;
  }

  .kicker {
    margin: 0 0 0.9rem;
  }

  .page-title {
    margin-bottom: 1.25rem;
    overflow-wrap: anywhere;
  }

  .body {
    font-size: 1.5rem;
    line-height: 1.15;
    margin: 0 0 0.9rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.25rem 1.5rem;
    margin-top: 2.25rem;
  }

  @media (min-width: 720px) {
    .reserved {
      grid-template-columns: 9rem minmax(0, 1fr);
      padding-top: 4.5rem;
    }
    .sprite svg {
      width: 100%;
    }
  }
</style>
