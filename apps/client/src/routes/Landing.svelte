<script lang="ts">
  import { DEFAULT_TIME_CONTROL, TIME_CONTROLS, incrementForMove } from '@ttt/shared';

  // The demo clock shows the default (Standard) control.
  const TC = TIME_CONTROLS[DEFAULT_TIME_CONTROL];
  import CreateGame from '../components/CreateGame.svelte';
  import PixelArrow from '../components/PixelArrow.svelte';
  import { router } from '../lib/router.svelte';
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';

  // The front page runs edge to edge: tag <html> so the shell drops its page column, only here.
  $effect(() => {
    const root = document.documentElement;
    root.classList.add('landing');
    return () => root.classList.remove('landing');
  });

  /* ---------- Logo ---------- */

  const LOGO = 'TIC TAC TIME';
  const logoW = pixelWidth(LOGO);
  const logoD = pixelPath(LOGO);

  /* ---------- Attract-mode chess clock ---------- */

  // Two clocks playing a pretend game by the real rules, like an arcade cabinet's demo loop.
  const SECS = TC.initialMs;
  let times = $state([SECS, SECS - 600]);
  let side = $state(0);
  let flagged = $state(false);

  let scene = $state<SVGSVGElement>();

  $effect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !scene) return;
    const moves = [0, 0];
    let turnLeft = 1800;
    let flagFor = 0;
    let last = performance.now();
    let id: ReturnType<typeof setInterval> | undefined;
    let onScreen = true;

    // Only tick while the clock is on screen and the tab is visible.
    const sync = (): void => {
      const run = onScreen && !document.hidden;
      if (run && id === undefined) {
        last = performance.now();
        id = setInterval(step, 100);
      } else if (!run && id !== undefined) {
        clearInterval(id);
        id = undefined;
      }
    };
    const io = new IntersectionObserver(([e]) => {
      onScreen = e?.isIntersecting ?? true;
      sync();
    });
    io.observe(scene);
    document.addEventListener('visibilitychange', sync);

    function step(): void {
      const now = performance.now();
      const dt = Math.min(now - last, 250);
      last = now;
      if (flagged) {
        flagFor -= dt;
        if (flagFor <= 0) {
          times = [SECS, SECS];
          moves[0] = moves[1] = 0;
          side = 0;
          flagged = false;
          turnLeft = 1500;
        }
        return;
      }
      const t = times[side]! - dt;
      if (t <= 0) {
        times[side] = 0;
        flagged = true;
        flagFor = 2600;
        return;
      }
      times[side] = t;
      turnLeft -= dt;
      if (turnLeft <= 0) {
        moves[side]! += 1;
        times[side] = t + incrementForMove(TC, moves[side]!);
        side = side === 0 ? 1 : 0;
        turnLeft = 1100 + Math.random() * 2600;
      }
    }

    sync();
    return () => {
      clearInterval(id);
      io.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  });

  const show = (ms: number): string => (Math.floor(ms / 100) / 10).toFixed(1);

  /** Digits right-aligned inside a clock face whose inner area starts at `x`. */
  function faceDigits(ms: number, x: number): string {
    const s = show(ms);
    return pixelPath(s, x + 32 - 3 - pixelWidth(s) * 2, 21, 2);
  }

  /* ---------- The countdown (scroll = time running out) ---------- */

  const inc = (n: number): number => incrementForMove(TC, n) / 1000;

  type Marker = { t: number; title: string; body: string; board?: boolean };
  const markers: Marker[] = [
    {
      t: 10,
      title: 'The clock starts',
      body: `${SECS / 1000} seconds each. Only the player who has to move is losing time. The other one gets to watch.`,
    },
    {
      t: 8,
      title: `+${inc(1)} a move`,
      body: `Your first ten moves each put ${inc(1)} seconds back. Your moves, not the game's: you count your own.`,
    },
    {
      t: 6,
      title: 'Three pieces, tops',
      body: 'Place a fourth and your oldest one leaves the board. Nothing marks which one is oldest. Keep count.',
      board: true,
    },
    {
      t: 4,
      title: `+${inc(11)}, then +${inc(31)}`,
      body: `Moves 11 to 30 give back ${inc(11)} second. From move 31 on, the refills stop. Hurry up.`,
    },
    {
      t: 2,
      title: 'No draws',
      body: 'No handshakes. It ends with a line, a flag, a resignation, or a walk-out (30 seconds gone and it counts).',
    },
  ];

  // A board mid-game: three of each, no line. (It doesn't say which piece is oldest. Neither does the game.)
  const demoBoard = ['X', 'O', '', 'O', '', 'X', '', 'X', 'O'];

  let countdown = $state<HTMLElement>();
  let left = $state(10);
  let started = $state(false);

  $effect(() => {
    let raf = 0;
    const read = (): void => {
      raf = 0;
      if (!countdown) return;
      const r = countdown.getBoundingClientRect();
      const p = (innerHeight - r.top) / r.height;
      started = p > 0;
      left = Math.round(Math.min(1, Math.max(0, 1 - p)) * 100) / 10;
    };
    const onScroll = (): void => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll, { passive: true });
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onScroll);
      cancelAnimationFrame(raf);
    };
  });
</script>

{#snippet bar(t: number)}
  <span class="bar" aria-hidden="true">
    {#each { length: 10 } as _, i (i)}
      <span class="cell" class:on={i < t}></span>
    {/each}
  </span>
{/snippet}

<div class="landing">
  <section class="band hero">
    <div class="wrap">
      <h1>
        <svg
          class="logo"
          viewBox="-1 -1 {logoW + 2} {PIXEL_ROWS + 2}"
          aria-hidden="true"
          shape-rendering="crispEdges"
        >
          <path class="ghost-x" d={logoD} transform="translate(-0.45 0)" />
          <path class="ghost-o" d={logoD} transform="translate(0.45 0)" />
          <path class="ink" d={logoD} />
        </svg>
        <span class="sr-only">Tic Tac Time</span>
      </h1>

      <p class="tag">Tic-tac-toe on a chess clock.</p>

      <svg
        class="scene"
        bind:this={scene}
        viewBox="0 0 88 48"
        aria-hidden="true"
        shape-rendering="crispEdges"
      >
        <!-- sparkles -->
        <path class="spark s1" d="M8 3h1v1h-1zM7 4h3v1h-3zM8 5h1v1h-1z" />
        <path class="spark s2" d="M79 1h1v1h-1zM78 2h3v1h-3zM79 3h1v1h-1z" />
        <path class="spark s3" d="M44 2h1v1h-1z" />
        <path class="spark s2" d="M3 22h1v1h-1z" />
        <path class="spark s1" d="M85 18h1v1h-1z" />

        <!-- plungers: the running clock's button is up -->
        {#each [0, 1] as i (i)}
          {@const cx = i === 0 ? 19 : 57}
          {@const up = side === i && !flagged}
          <rect class="outline" x={cx} y={up ? 5 : 9} width="12" height={up ? 7 : 3} />
          <rect
            class="cap {i === 0 ? 'cx' : 'co'}"
            x={cx + 1}
            y={up ? 6 : 10}
            width="10"
            height={up ? 6 : 2}
          />
          {#if up}<rect class="cap-hi" x={cx + 1} y="6" width="10" height="1" />{/if}
        {/each}

        <!-- case -->
        <rect class="outline" x="4" y="12" width="80" height="30" />
        <rect class="case" x="5" y="13" width="78" height="28" />
        <rect class="case-hi" x="5" y="13" width="78" height="1" />
        <rect class="case-lo" x="5" y="38" width="78" height="3" />
        <rect class="case-lo" x="43" y="17" width="2" height="18" />

        <!-- faces -->
        {#each [0, 1] as i (i)}
          {@const fx = i === 0 ? 8 : 46}
          {@const live = side === i}
          {@const out = flagged && live}
          <rect class="outline" x={fx} y="17" width="34" height="18" />
          <rect class="lcd" class:live x={fx + 1} y="18" width="32" height="16" />
          <path class="digits" class:dim={!live} class:out d={faceDigits(times[i] ?? 0, fx + 1)} />
          <path
            class={i === 0 ? 'mark-x' : 'mark-o'}
            d={pixelPath(i === 0 ? 'X' : 'O', fx + 2, 36, 0.4)}
          />
        {/each}

        <!-- table -->
        <rect class="outline" x="0" y="42" width="88" height="1" />
        <rect class="table" x="0" y="43" width="88" height="5" />
        <path class="table-lo" d="M6 45h10v1h-10zM30 46h14v1h-14zM58 44h8v1h-8zM74 46h10v1h-10z" />
      </svg>

      <div class="cta">
        <CreateGame>
          <a class="btn primary big" href="/play" onclick={router.link}>
            <PixelArrow /><span>Find opponent</span>
          </a>
        </CreateGame>
        <p class="hint">Start a game to get a link for a friend, or find whoever is searching.</p>
      </div>

      <nav class="chips" aria-label="More">
        <a class="chip" href="/rules" onclick={router.link}>Rules</a>
        <a class="chip locked" href="/profile" onclick={router.link}>
          Profile <span class="lock">Locked</span>
        </a>
        <a class="chip locked" href="/leaderboards" onclick={router.link}>
          Leaderboards <span class="lock">Locked</span>
        </a>
      </nav>

      <a class="down" href="#countdown">
        <PixelArrow dir="down" class="bob" /><span>Run the clock down</span><PixelArrow
          dir="down"
          class="bob"
        />
      </a>
    </div>
  </section>

  <div id="countdown" bind:this={countdown}>
    {#each markers as m (m.t)}
      <section class="band dither-top t{m.t}" aria-labelledby="m{m.t}">
        <div class="wrap marker">
          <div class="when">
            <p class="time">{m.t.toFixed(1)}</p>
            {@render bar(m.t)}
          </div>
          <div class="what">
            <h2 id="m{m.t}">{m.title}</h2>
            <p>{m.body}</p>
            {#if m.board}
              <svg class="mini" viewBox="0 0 23 23" aria-hidden="true" shape-rendering="crispEdges">
                <path class="grid" d="M7 0h1v23h-1zM15 0h1v23h-1zM0 7h23v1h-23zM0 15h23v1h-23z" />
                {#each demoBoard as c, i (i)}
                  {#if c}
                    <path
                      class={c === 'X' ? 'mark-x' : 'mark-o'}
                      d={pixelPath(c, (i % 3) * 8 + 1, Math.floor(i / 3) * 8 + 1)}
                    />
                  {/if}
                {/each}
              </svg>
            {/if}
          </div>
        </div>
      </section>
    {/each}

    <section class="band dither-top t0" aria-labelledby="m0">
      <div class="wrap marker">
        <div class="when">
          <p class="time">0.0</p>
          {@render bar(0)}
        </div>
        <div class="what">
          <h2 id="m0">Flag fall</h2>
          <p>
            Your clock hits zero, you lose. Right then, mid-thought. Winning moves get no refill.
          </p>
          <p class="over">Game over. Unless you start one.</p>
          <div class="cta"><CreateGame /></div>
        </div>
      </div>
    </section>
  </div>

  <div class="readout" class:started aria-hidden="true">
    <span class="label">Time</span>
    <span class="val" class:low={left <= 2}>{left.toFixed(1)}</span>
  </div>
</div>

<style>
  :global(html.landing main) {
    max-width: none;
    padding: 0;
  }

  :global(html.landing header) {
    border-bottom-color: transparent;
  }

  /* ---------- Bands: each one a stretch of the clock, joined by a pixel dither ---------- */

  .landing {
    color: var(--a-ink);
    font-family: var(--font-term);
    font-size: 1.55rem;
    line-height: 1.15;
  }

  .wrap {
    max-width: 1040px;
    margin: 0 auto;
    padding: 0 var(--gutter);
  }

  .band {
    position: relative;
    background: var(--c);
  }

  .hero {
    --c: var(--a-sky);
    --picker-justify: center;
    text-align: center;
    padding: 1.5rem 0 4rem;
  }
  .t10 {
    --c: var(--a-t10);
  }
  .t8 {
    --c: var(--a-t8);
  }
  .t6 {
    --c: var(--a-t6);
  }
  .t4 {
    --c: var(--a-t4);
  }
  .t2 {
    --c: var(--a-t2);
  }
  .t0 {
    --c: var(--a-t0);
    color: var(--a-alarm-text);
    min-height: 80vh;
    padding-bottom: 6rem;
  }

  /* ---------- Hero ---------- */

  h1 {
    margin: 0 auto;
    max-width: 760px;
  }

  .logo {
    display: block;
    width: 100%;
    height: auto;
  }

  .logo .ink {
    fill: var(--a-ink);
  }
  .logo .ghost-x {
    fill: var(--a-x);
  }
  .logo .ghost-o {
    fill: var(--a-o);
  }

  .tag {
    font-family: var(--font-pixel);
    font-size: clamp(0.8rem, 2.6vw, 1.05rem);
    letter-spacing: 0.18em;
    text-transform: uppercase;
    margin: 1.1rem 0 1.75rem;
  }

  .scene {
    display: block;
    width: min(100%, 560px);
    margin: 0 auto;
    height: auto;
  }

  .outline {
    fill: #120e1f;
  }
  .case {
    fill: var(--a-case);
  }
  .case-hi {
    fill: var(--a-case-hi);
  }
  .case-lo {
    fill: var(--a-case-lo);
  }
  .cap.cx {
    fill: var(--a-x);
  }
  .cap.co {
    fill: var(--a-o);
  }
  .cap-hi {
    fill: #ffffff;
    opacity: 0.45;
  }
  .lcd {
    fill: var(--a-lcd);
  }
  .lcd.live {
    fill: var(--a-lcd-live);
  }
  .digits {
    fill: var(--a-lcd-ink);
  }
  .digits.dim {
    fill: var(--a-lcd-dim);
  }
  .digits.out {
    fill: #b8322b;
    animation: blink 0.5s steps(1) infinite;
  }
  .table {
    fill: var(--a-table);
  }
  .table-lo {
    fill: var(--a-table-lo);
  }
  .mark-x {
    fill: var(--a-x);
  }
  .mark-o {
    fill: var(--a-o);
  }
  .scene .mark-x,
  .scene .mark-o {
    fill: var(--a-lcd);
  }
  .spark {
    fill: var(--a-spark);
    animation: twinkle 2.4s steps(1) infinite;
  }
  .s2 {
    animation-delay: -0.8s;
  }
  .s3 {
    animation-delay: -1.6s;
  }

  /* ---------- Start ---------- */

  .cta {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
  }

  .hero .cta {
    margin-top: 2.5rem;
  }

  .hint {
    margin: 0.4rem 0 0;
    color: var(--a-soft);
  }

  /* ---------- Chips ---------- */

  .chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.6rem;
    margin: 2.25rem 0 0;
  }

  .down {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    margin-top: 3rem;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    text-decoration: none;
    color: var(--a-soft);
    line-height: 1;
  }

  /* ---------- Countdown markers ---------- */

  .marker {
    display: grid;
    gap: 0.75rem 3rem;
    padding: 3.5rem var(--gutter) 3.75rem;
  }

  @media (min-width: 760px) {
    .marker {
      grid-template-columns: 16rem 1fr;
      align-items: start;
      padding-top: 5rem;
      padding-bottom: 5rem;
    }
  }

  .time {
    margin: 0;
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: clamp(3.4rem, 15vw, 5.6rem);
    line-height: 0.9;
    letter-spacing: 0.02em;
  }

  .bar {
    display: flex;
    gap: 3px;
    margin-top: 0.9rem;
  }

  .cell {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
  }

  .cell.on {
    background: currentColor;
  }

  .t2 .cell.on {
    background: var(--a-x);
    border-color: var(--a-x);
  }

  h2 {
    font-family: var(--font-pixel);
    font-weight: 700;
    font-stretch: normal;
    font-size: clamp(1.15rem, 4.4vw, 1.6rem);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    line-height: 1.2;
    margin: 0.2rem 0 0.6rem;
  }

  .what p {
    margin: 0;
    max-width: 34ch;
  }

  .mini {
    display: block;
    width: 138px;
    margin-top: 1.4rem;
  }

  .grid {
    fill: currentColor;
  }

  .over {
    font-family: var(--font-pixel);
    font-size: 0.85rem;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    margin: 2rem 0 1.5rem !important;
  }

  .t0 .cta {
    align-items: flex-start;
  }

  .t0 :focus-visible {
    outline-color: var(--a-alarm-text);
  }

  /* ---------- Pinned time readout: scrolling spends the clock ---------- */

  .readout {
    position: fixed;
    right: 12px;
    bottom: 12px;
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 4.6rem;
    padding: 0.35rem 0.5rem 0.4rem;
    background: var(--a-lcd-live);
    color: var(--a-lcd-ink);
    border: 3px solid #120e1f;
    box-shadow: 4px 4px 0 #120e1f;
    font-family: var(--font-pixel);
    pointer-events: none;
    visibility: hidden;
  }

  .readout.started {
    visibility: visible;
  }

  .label {
    font-size: 0.75rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }

  .val {
    font-weight: 700;
    font-size: 1.25rem;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .val.low {
    color: #b8322b;
  }

  /* ---------- Motion ---------- */

  @keyframes twinkle {
    0%,
    60% {
      opacity: 1;
    }
    61%,
    100% {
      opacity: 0.15;
    }
  }

  .down :global(.bob) {
    animation: bob 1.2s steps(2) infinite;
  }

  @keyframes bob {
    50% {
      translate: 0 3px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spark,
    .digits.out,
    .down :global(.bob) {
      animation: none;
    }
  }
</style>
