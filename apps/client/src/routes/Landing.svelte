<script lang="ts">
  import { DEFAULT_TIME_CONTROL, TIME_CONTROLS, incrementForMove } from '@ttt/shared';
  import CreateGame from '../components/CreateGame.svelte';
  import PixelArrow from '../components/PixelArrow.svelte';
  import { router } from '../lib/router.svelte';
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';

  // The demo clock shows the default (Standard) control.
  const TC = TIME_CONTROLS[DEFAULT_TIME_CONTROL];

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
</script>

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
        <p class="hint">Create a game to get a link for a friend, or find whoever is searching.</p>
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
    </div>
  </section>
</div>

<style>
  :global(html.landing main) {
    max-width: none;
    padding: 0;
  }

  :global(html.landing header) {
    border-bottom-color: transparent;
  }

  /* ---------- Layout ---------- */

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

  .scene {
    display: block;
    width: min(100%, 560px);
    margin: 1.75rem auto 0;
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

  @media (prefers-reduced-motion: reduce) {
    .spark,
    .digits.out {
      animation: none;
    }
  }
</style>
