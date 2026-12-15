<script lang="ts">
  import CreateGame from '../components/CreateGame.svelte';
  import { router } from '../lib/router.svelte';
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';

  /** The not-found page (unknown paths). */
  const c = {
    kicker: 'Page not found',
    title: 'Nothing here',
    body: ["There's no level at this address. Check the link, or create a game instead."],
  };

  const notFoundW = pixelWidth('404');
  const notFoundD = pixelPath('404');
</script>

<article class="page reserved">
  <div class="sprite" aria-hidden="true">
    <svg viewBox="-1 -1 {notFoundW + 2} {PIXEL_ROWS + 2}" shape-rendering="crispEdges">
      <path d={notFoundD} />
    </svg>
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
