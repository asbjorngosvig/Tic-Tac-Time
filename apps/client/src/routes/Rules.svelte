<script lang="ts">
  import type { Mark } from '@ttt/shared';
  import {
    DEFAULT_TIME_CONTROL,
    TIME_CONTROL_IDS,
    TIME_CONTROLS,
    describeIncrements,
  } from '@ttt/shared';
  import CreateGame from '../components/CreateGame.svelte';
  import Piece from '../components/Piece.svelte';
  import PixelArrow from '../components/PixelArrow.svelte';

  interface DiagramCell {
    mark: Mark;
    /** Age label, shown only in this diagram. The live game never marks the oldest piece. */
    age?: number;
    state?: 'new' | 'gone';
  }
  type Diagram = (DiagramCell | null)[];

  const x = (age: number, state?: DiagramCell['state']): DiagramCell => ({ mark: 'X', age, state });
  const o: DiagramCell = { mark: 'O' };

  const before: Diagram = [x(1), null, x(2), o, o, null, o, x(3), null];
  const placing: Diagram = [x(1, 'gone'), null, x(2), o, o, null, o, x(3), x(4, 'new')];

  // Table rows come straight from the shared presets, so the page can't drift from the game.
  const sec = (ms: number) => `${ms / 1000} s`;
  const controls = TIME_CONTROL_IDS.map((id) => {
    const tc = TIME_CONTROLS[id];
    // "+2 s on moves 1–10, +1 s on moves 11–30, then +0" → one line per step.
    return {
      id,
      name: tc.name,
      start: sec(tc.initialMs),
      added: describeIncrements(tc).split(', '),
    };
  });
</script>

{#snippet board(cells: Diagram, caption: string)}
  <figure class="mini">
    <div class="grid">
      {#each cells as c, i (i)}
        <div class="sq" class:new={c?.state === 'new'} class:gone={c?.state === 'gone'}>
          {#if c}
            <Piece mark={c.mark} />
            {#if c.age}<span class="age tabular">{c.age}</span>{/if}
          {/if}
        </div>
      {/each}
    </div>
    <figcaption>{caption}</figcaption>
  </figure>
{/snippet}

<article class="page manual">
  <h1 class="page-title">How to play</h1>

  <section class="basics" aria-labelledby="core">
    <h2 id="core" class="sr-only">The basics</h2>
    <ol class="core">
      <li>Get three in a row: across, down or diagonal. X goes first.</li>
      <li>Your clock runs only on your turn. If it hits zero, you lose.</li>
      <li>
        You can only have 3 pieces. Placing a 4th removes your oldest. Nothing shows which one that
        is, so you have to remember.
      </li>
    </ol>

    <div class="fig">
      <div class="row">
        {@render board(before, 'X has 3 pieces.')}
        <span class="arrow"><PixelArrow /></span>
        {@render board(placing, 'X places a 4th. Piece 1 vanishes.')}
      </div>
      <p class="figcap">Numbers show the order. In a real game there are none.</p>
    </div>
  </section>

  <section aria-labelledby="time">
    <h2 id="time">Time controls</h2>
    <p>
      After each move you get some time back. It depends on how many moves <em>you</em> have made.
    </p>
    <table class="panel">
      <thead>
        <tr>
          <th scope="col">Mode</th>
          <th scope="col">Start</th>
          <th scope="col">Time added</th>
        </tr>
      </thead>
      <tbody>
        {#each controls as c (c.id)}
          <tr>
            <th scope="row">
              {c.name}
              {#if c.id === DEFAULT_TIME_CONTROL}<span class="caps default">default</span>{/if}
            </th>
            <td class="tabular">{c.start}</td>
            <td>
              {#each c.added as line, i (i)}<span class="line">{line}</span>{/each}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>

  <section aria-labelledby="small">
    <h2 id="small">Good to know</h2>
    <ul class="small">
      <li>You can't place on the piece that's about to vanish.</li>
      <li>A winning move adds no time.</li>
      <li>There are no draws. Someone always wins.</li>
      <li>Resign, or stay disconnected for 30 s, and you lose.</li>
      <li>Rematch: if you both ask, you play again with colours swapped.</li>
    </ul>
  </section>

  <footer class="end">
    <CreateGame size="normal" />
  </footer>
</article>

<style>
  .page-title {
    padding-bottom: 1.75rem;
  }

  section {
    padding: 1.75rem 0;
    border-top: 3px dashed var(--rule);
    max-width: 40rem;
  }

  h2 {
    font-size: clamp(1.1rem, 4.4vw, 1.4rem);
    margin: 0 0 0.8rem;
  }

  p {
    margin: 0 0 1rem;
  }

  .core {
    margin: 0;
    padding: 0;
    list-style: none;
    counter-reset: core;
  }

  .core li {
    counter-increment: core;
    display: grid;
    grid-template-columns: 2.25rem 1fr;
    gap: 0.75rem;
    align-items: start;
    font-size: 1.55rem;
    line-height: 1.15;
    padding: 0.45rem 0;
  }

  .core li::before {
    content: counter(core);
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: 1rem;
    line-height: 1;
    text-align: center;
    padding: 0.4rem 0;
    color: var(--bg);
    background: var(--text);
  }

  .fig {
    margin: 1.25rem 0 0 3rem;
  }

  .row {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
  }

  .arrow {
    color: var(--muted);
    padding-top: 2.2rem;
    font-size: 1.2rem;
  }

  .mini {
    margin: 0;
    flex: 1;
    max-width: 130px;
  }

  .mini figcaption {
    font-size: 1.15rem;
    line-height: 1.1;
    margin-top: 0.4rem;
  }

  .figcap {
    margin: 0.6rem 0 0;
    color: var(--muted);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
    background: var(--grid);
    border: 3px solid var(--grid);
    aspect-ratio: 1;
  }

  .sq {
    position: relative;
    background: var(--cell);
    padding: 12%;
  }

  .sq.new {
    background: color-mix(in srgb, var(--live) 45%, var(--cell));
  }

  .sq.gone :global(.piece) {
    opacity: 0.3;
  }

  .sq.gone {
    outline: 2px dashed var(--x);
    outline-offset: -5px;
  }

  .age {
    position: absolute;
    left: 3px;
    top: 1px;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    line-height: 1;
    color: var(--muted);
  }

  /* --muted on the amber tint is too faint in dark mode. */
  .sq.new .age {
    color: var(--text);
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 0.5rem 0.7rem;
    border-top: 2px dotted var(--rule);
  }

  thead th {
    border-top: 0;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    font-weight: 400;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--muted);
  }

  tbody th {
    font-weight: 400;
  }

  .default {
    display: block;
  }

  .line {
    display: block;
    white-space: nowrap;
  }

  .small {
    margin: 0;
    padding-left: 1.2rem;
    list-style: square;
  }

  .small li {
    padding: 0.2rem 0;
  }

  .end {
    padding-top: 2rem;
    border-top: 3px dashed var(--rule);
  }

  @media (min-width: 900px) {
    .basics {
      max-width: none;
      display: grid;
      grid-template-columns: minmax(0, 36rem) auto;
      column-gap: 3rem;
      align-items: start;
    }
    .basics .fig {
      margin: 0.45rem 0 0;
    }
  }

  @media (max-width: 420px) {
    .fig {
      margin-left: 0;
    }
    th,
    td {
      padding: 0.4rem 0.35rem;
      font-size: 1.15rem;
    }
  }
</style>
