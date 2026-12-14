<script lang="ts">
  import type { Mark } from '@ttt/shared';
  import { TIME_CONTROLS, incrementForMove } from '@ttt/shared';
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

  const before: Diagram = [x(1), null, x(2), o, o, null, null, x(3), null];
  const placing: Diagram = [x(1, 'gone'), null, x(2), o, o, null, null, x(3), x(4, 'new')];
  const after: Diagram = [null, null, x(2), o, o, null, null, x(3), x(4)];

  // Increment schedule, straight from the shared rules so the chart can't drift from the game.
  const CHART_MOVES = 36;
  const bars = Array.from(
    { length: CHART_MOVES },
    (_, i) => incrementForMove(TIME_CONTROLS.standard, i + 1) / 1000,
  );
  const BAR_W = 10;
  const UNIT_H = 34;
  const BASE = 88;
</script>

{#snippet board(cells: Diagram, caption: string, step: string)}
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
    <figcaption><span class="step tabular">{step}</span> {caption}</figcaption>
  </figure>
{/snippet}

<article class="page manual">
  <header class="title">
    <p class="kicker">Instruction card</p>
    <h1 class="page-title">How to play</h1>
    <p class="lede intro">
      Two players, one board, two clocks. The game is tic-tac-toe, but you're on a clock and you
      can't keep more than three pieces.
    </p>
  </header>

  <section>
    <div class="num" aria-hidden="true">01</div>
    <div class="body">
      <h2>The board</h2>
      <p>
        A 3×3 board. X moves first. Get three of your pieces in a row, a column or a diagonal and
        you win on the spot. There are no draws: pieces keep moving, so a game always ends with a
        winner.
      </p>
    </div>
  </section>

  <section>
    <div class="num" aria-hidden="true">02</div>
    <div class="body">
      <h2>The clocks</h2>
      <p>
        In the default <strong>Standard</strong> time control, each player starts with
        <strong>10.0 seconds</strong>. Only the clock of the player to move runs. When you place a
        piece your clock stops, your increment is added, and your opponent's clock starts. If your
        clock reaches zero, you lose at once.
      </p>
      <p>
        You can also pick <strong>Bullet</strong> (5 s, +1 s on your moves 1–10, then +0) or
        <strong>Rapid</strong> (30 s, no increment) when you create a game or search for one.
      </p>
      <p class="example panel">
        <span class="caps">Example</span>
        You start on 10.0 s and take 3.4 s over your first move. That leaves 6.6 s, plus the 2 s increment:
        you begin your next turn on <strong class="tabular">8.6</strong>.
      </p>
    </div>
  </section>

  <section>
    <div class="num" aria-hidden="true">03</div>
    <div class="body">
      <h2>Increments</h2>
      <p>
        The bonus shrinks as the game goes on. It depends on <em>your own</em> move count. Your opponent's
        moves don't count towards it, so your 10th move is still worth +2 s even if they have made twelve.
      </p>
      <p>The move that wins the game gets no increment. It doesn't need one.</p>
    </div>
    <figure class="fig chart">
      <svg viewBox="0 0 {CHART_MOVES * BAR_W + 44} 130" role="img" aria-labelledby="fig2">
        <line class="axis" x1="40" y1={BASE} x2={CHART_MOVES * BAR_W + 42} y2={BASE} />
        {#each [2, 1] as v (v)}
          <text class="tick" x="34" y={BASE - v * UNIT_H + 4}>+{v}s</text>
          <line
            class="guide"
            x1="40"
            y1={BASE - v * UNIT_H}
            x2={CHART_MOVES * BAR_W + 42}
            y2={BASE - v * UNIT_H}
          />
        {/each}
        {#each bars as v, i (i)}
          {#if v > 0}
            <rect
              class="bar"
              class:two={v === 2}
              x={42 + i * BAR_W}
              y={BASE - v * UNIT_H}
              width={BAR_W - 2}
              height={v * UNIT_H}
            />
          {:else}
            <rect class="zero" x={42 + i * BAR_W} y={BASE - 1} width={BAR_W - 2} height="2" />
          {/if}
        {/each}
        {#each [1, 11, 31] as m (m)}
          <text class="move" x={42 + (m - 1) * BAR_W + (BAR_W - 2) / 2} y={BASE + 16}>{m}</text>
        {/each}
        <text class="move end" x={CHART_MOVES * BAR_W + 42} y={BASE + 16}>…</text>
        <text class="axis-label" x="42" y="126">your move number</text>
      </svg>
      <figcaption id="fig2">
        <span class="caps">Fig. 2</span> Standard: moves 1–10 add 2 s, moves 11–30 add 1 s, and from move
        31 on you get nothing.
      </figcaption>
    </figure>
  </section>

  <section>
    <div class="num" aria-hidden="true">04</div>
    <div class="body">
      <h2>Three pieces, no more</h2>
      <p>
        You can have at most three pieces on the board. Placing a fourth removes your
        <strong>oldest</strong> piece as part of the same move.
      </p>
      <p>
        The piece about to go still counts as occupied, so you can't place on it. Once it's gone,
        that square is open to both players.
      </p>
      <p class="warn panel">
        The game never shows which of your pieces is oldest. The numbers in Fig. 1 are only for this
        page. In play you have to remember the order yourself, and so does your opponent.
      </p>
    </div>
    <div class="fig boards">
      <div class="row">
        {@render board(before, 'X has three pieces.', 'a')}
        <span class="arrow"><PixelArrow /></span>
        {@render board(placing, 'X plays a fourth.', 'b')}
        <span class="arrow"><PixelArrow /></span>
        {@render board(after, 'Piece 1 is gone.', 'c')}
      </div>
      <p class="figcap">
        <span class="caps">Fig. 1</span> The oldest piece comes off as the new one goes on. Numbers show
        the order the pieces were placed.
      </p>
    </div>
  </section>

  <section>
    <div class="num" aria-hidden="true">05</div>
    <div class="body">
      <h2>What happens on a move</h2>
      <ol class="steps">
        <li>The square must be empty. Your oldest piece still counts as occupying its square.</li>
        <li>If you already have three pieces, your oldest is removed.</li>
        <li>Your new piece is placed.</li>
        <li>If that makes three in a row, you win, and no increment is added.</li>
        <li>Otherwise your increment is added and it's your opponent's turn.</li>
      </ol>
    </div>
  </section>

  <section>
    <div class="num" aria-hidden="true">06</div>
    <div class="body">
      <h2>How a game ends</h2>
      <dl class="ends">
        <dt>Three in a row</dt>
        <dd>The player who made it wins.</dd>
        <dt>Time</dt>
        <dd>A clock that reaches 0.0 loses.</dd>
        <dt>Resignation</dt>
        <dd>The player who resigns loses.</dd>
        <dt>Leaving</dt>
        <dd>Disconnected for 30 s loses. Your clock keeps running while you're away.</dd>
      </dl>
      <p>After a game, both players can ask for a rematch. If you both do, colours swap.</p>
    </div>
  </section>

  <footer class="end">
    <CreateGame size="normal" />
  </footer>
</article>

<style>
  .title {
    padding-bottom: 2.25rem;
  }

  .title .kicker {
    margin: 0 0 1rem;
  }

  .intro {
    margin: 1.25rem 0 0;
  }

  section {
    display: grid;
    grid-template-columns: 3.25rem minmax(0, 1fr);
    column-gap: 1rem;
    padding: 2rem 0;
    border-top: 3px dashed var(--rule);
  }

  .num {
    align-self: start;
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: 1rem;
    line-height: 1;
    text-align: center;
    padding: 0.45rem 0;
    color: var(--bg);
    background: var(--text);
  }

  .body,
  .fig {
    grid-column: 2;
  }

  h2 {
    font-size: clamp(1.1rem, 4.4vw, 1.5rem);
    margin: 0.15rem 0 0.8rem;
  }

  .body p {
    margin: 0 0 0.8rem;
    max-width: 36rem;
  }

  .panel {
    padding: 0.7rem 0.9rem;
    box-shadow: 4px 4px 0 var(--c);
    border-color: var(--c);
  }

  .example {
    --c: var(--o);
  }

  .warn {
    --c: var(--x);
  }

  .example .caps {
    display: block;
    margin-bottom: 0.3rem;
  }

  .steps {
    margin: 0;
    padding: 0;
    list-style: none;
    counter-reset: step;
    max-width: 36rem;
  }

  .steps li {
    counter-increment: step;
    display: grid;
    grid-template-columns: 2.25rem 1fr;
    padding: 0.45rem 0;
    border-top: 2px dotted var(--rule);
  }

  .steps li::before {
    content: counter(step, upper-alpha);
    font-family: var(--font-pixel);
    font-size: 0.8rem;
    padding-top: 0.25rem;
    color: var(--muted);
  }

  .ends {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.5rem 1.25rem;
    margin: 0 0 1rem;
    max-width: 36rem;
  }

  dt {
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    padding-top: 0.3rem;
  }

  dd {
    margin: 0;
  }

  .fig {
    grid-column: 1 / -1;
    margin: 1.5rem 0 0;
  }

  .chart svg {
    width: 100%;
    max-width: 480px;
    display: block;
  }

  .axis {
    stroke: var(--text);
    stroke-width: 2;
  }

  .guide {
    stroke: var(--rule);
    stroke-dasharray: 2 3;
  }

  .bar {
    fill: var(--muted);
  }

  .bar.two {
    fill: var(--text);
  }

  .zero {
    fill: var(--muted);
  }

  .tick,
  .move,
  .axis-label {
    font-family: var(--font-term);
    font-size: 15px;
    fill: var(--muted);
  }

  .tick {
    text-anchor: end;
  }

  .move {
    text-anchor: middle;
    fill: var(--text);
  }

  .move.end {
    text-anchor: end;
  }

  figcaption,
  .figcap {
    margin: 0.7rem 0 0;
    color: var(--muted);
    max-width: 30rem;
  }

  figcaption .caps,
  .figcap .caps {
    color: var(--text);
    margin-right: 0.35rem;
  }

  .row {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
  }

  .arrow {
    color: var(--muted);
    padding-top: 2.4rem;
    font-size: 1.2rem;
  }

  .mini {
    margin: 0;
    flex: 1;
    max-width: 150px;
  }

  .mini figcaption {
    font-size: 1.15rem;
    color: var(--text);
    margin-top: 0.4rem;
  }

  .step {
    font-family: var(--font-pixel);
    color: var(--muted);
    font-size: 0.75rem;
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

  .end {
    padding-top: 2.5rem;
    border-top: 3px dashed var(--rule);
  }

  @media (min-width: 900px) {
    section {
      grid-template-columns: 4rem minmax(0, 30rem) minmax(340px, 1fr);
      column-gap: 2rem;
    }
    .num {
      font-size: 1.2rem;
      padding: 0.6rem 0;
    }
    .fig {
      grid-column: 3;
      grid-row: 1;
      margin: 0.35rem 0 0;
    }
  }
</style>
