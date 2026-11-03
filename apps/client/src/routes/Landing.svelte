<script lang="ts">
  import CreateGame from '../components/CreateGame.svelte';
  import { router } from '../lib/router.svelte';

  const sections = [
    { n: '01', href: '/rules', title: 'Rules', note: 'Five rules, two diagrams', open: true },
    { n: '02', href: '/profile', title: 'Profile', note: 'Not open yet', open: false },
    { n: '03', href: '/leaderboards', title: 'Leaderboards', note: 'Not open yet', open: false },
  ];
</script>

<section class="sheet">
  <p class="kicker caps">Two players · One link · No sign-up</p>

  <h1>
    <span>Ten seconds.</span>
    <span>Three pieces.</span>
    <span class="ink">No draws.</span>
  </h1>

  <aside class="margin" aria-hidden="true">
    <svg class="clock" viewBox="0 0 220 130">
      <rect class="plunger up" x="34" y="6" width="52" height="14" />
      <rect class="plunger" x="134" y="16" width="52" height="6" />
      <rect class="case" x="6" y="22" width="208" height="100" />
      <rect class="face" x="20" y="38" width="84" height="56" />
      <rect class="face" x="116" y="38" width="84" height="56" />
      <text class="digits" x="62" y="75">0:10</text>
      <text class="digits dim" x="158" y="75">0:10</text>
      <path class="x-mark" d="M28 104 l8 8 M36 104 l-8 8" />
      <circle class="o-mark" cx="192" cy="108" r="4.5" />
    </svg>
    <p class="caps">Fig. — The clock you play against.</p>
  </aside>

  <p class="lede">
    Tic-tac-toe on a chess clock. You may keep three pieces on the board. Place a fourth and your
    oldest one comes off, and the board won't remind you which one that is.
  </p>

  <div class="cta">
    <CreateGame />
    <p class="hint">You get a link to send. Whoever opens it first is your opponent.</p>
  </div>
</section>

<nav class="contents" aria-label="Sections">
  <p class="caps heading">Contents</p>
  <ol>
    {#each sections as s (s.href)}
      <li>
        <a href={s.href} onclick={router.link} class:closed={!s.open}>
          <span class="n tabular">{s.n}</span>
          <span class="t">{s.title}</span>
          <span class="dots" aria-hidden="true"></span>
          <span class="note caps">{s.note}</span>
        </a>
      </li>
    {/each}
  </ol>
</nav>

<style>
  .sheet {
    display: grid;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    column-gap: 24px;
    padding: 2.5rem 0 3rem;
  }

  .sheet > * {
    grid-column: 1 / -1;
  }

  .kicker {
    margin: 0 0 1.5rem;
  }

  h1 {
    font-size: clamp(3rem, 12.5vw, 6.6rem);
    font-weight: 900;
    font-stretch: 68%;
    text-transform: uppercase;
    line-height: 0.88;
    letter-spacing: -0.005em;
  }

  h1 span {
    display: block;
  }

  .ink {
    color: var(--x);
  }

  .margin {
    display: none;
  }

  .lede {
    font-size: 1.25rem;
    line-height: 1.45;
    max-width: 30rem;
    margin: 2rem 0 2.25rem;
  }

  .cta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem 1.75rem;
  }

  .hint {
    margin: 0;
    max-width: 17rem;
    font-style: italic;
    color: var(--muted);
    line-height: 1.35;
  }

  @media (min-width: 860px) {
    .sheet {
      padding-top: 3.5rem;
    }
    h1,
    .kicker,
    .lede,
    .cta {
      grid-column: 1 / span 8;
    }
    .kicker {
      grid-row: 1;
    }
    h1 {
      grid-row: 2;
    }
    .lede {
      grid-row: 3;
    }
    .cta {
      grid-row: 4;
    }
    .margin {
      display: block;
      grid-column: 10 / -1;
      grid-row: 2;
      align-self: end;
      padding-left: 24px;
      border-left: 1px solid var(--rule);
    }
  }

  .clock {
    width: 100%;
    max-width: 240px;
    overflow: visible;
  }

  .case {
    fill: var(--surface);
    stroke: var(--text);
    stroke-width: 2;
    filter: drop-shadow(4px 4px 0 var(--ink));
  }

  .face {
    fill: var(--bg);
    stroke: var(--text);
    stroke-width: 1.5;
  }

  .plunger {
    fill: var(--text);
  }

  .plunger.up {
    fill: var(--live);
    stroke: var(--text);
    stroke-width: 1.5;
  }

  .digits {
    font-family: var(--font-mono);
    font-size: 24px;
    font-weight: 600;
    text-anchor: middle;
    fill: var(--text);
  }

  .digits.dim {
    fill: var(--muted);
  }

  .x-mark {
    stroke: var(--x);
    stroke-width: 2.5;
    fill: none;
  }

  .o-mark {
    stroke: var(--o);
    stroke-width: 2.5;
    fill: none;
  }

  .margin p {
    margin: 0.75rem 0 0;
  }

  .contents {
    border-top: 2px solid var(--text);
    padding-top: 0.75rem;
  }

  .heading {
    margin: 0 0 0.25rem;
  }

  ol {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li {
    border-bottom: 1px solid var(--rule);
  }

  li a {
    display: flex;
    align-items: baseline;
    gap: 0.9rem;
    padding: 0.85rem 0;
    text-decoration: none;
  }

  .n {
    font-size: 0.85rem;
    color: var(--muted);
  }

  .t {
    font-family: var(--font-display);
    font-stretch: 72%;
    font-weight: 800;
    font-size: clamp(1.6rem, 5vw, 2.4rem);
    line-height: 1;
    text-transform: uppercase;
  }

  .dots {
    flex: 1;
    min-width: 1rem;
    border-bottom: 2px dotted var(--rule);
    transform: translateY(-0.3rem);
  }

  .note {
    white-space: nowrap;
  }

  li a:hover .t {
    text-decoration: underline;
    text-decoration-thickness: 3px;
    text-underline-offset: 5px;
  }

  .closed .t {
    color: var(--muted);
  }

  @media (max-width: 480px) {
    li a {
      gap: 0.6rem;
    }
    .dots {
      display: none;
    }
    .note {
      margin-left: auto;
      font-size: 0.62rem;
      letter-spacing: 0.06em;
    }
  }
</style>
