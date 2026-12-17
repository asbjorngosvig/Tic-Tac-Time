<script lang="ts">
  import { untrack } from 'svelte';
  import { player } from '../lib/account.svelte';
  import { TIME_CONTROLS } from '@ttt/shared';
  import Piece from '../components/Piece.svelte';
  import PixelArrow from '../components/PixelArrow.svelte';
  import TimeControlPicker from '../components/TimeControlPicker.svelte';
  import RatedNote from '../components/RatedNote.svelte';
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';
  import { queue } from '../lib/queue.svelte';
  import { room } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';

  let now = $state(Date.now());

  $effect(() => {
    let alive = true;
    // Queueing needs a name: ask first; closing the dialog goes back to the start.
    untrack(() => {
      void player.requireName().then((named) => {
        if (!alive) return;
        if (named) queue.join();
        else router.go('/');
      });
    });
    const timer = setInterval(() => (now = Date.now()), 250);
    return () => {
      alive = false;
      clearInterval(timer);
      // Leaving the page any way other than a match (back button, a link) cancels the search.
      queue.leave();
    };
  });

  const elapsedSec = $derived(Math.max(0, Math.floor((now - (queue.startedAt ?? now)) / 1000)));
  const elapsed = $derived(
    `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`,
  );
  const others = $derived(queue.waiting === null ? null : Math.max(0, queue.waiting - 1));
  const tcName = $derived(TIME_CONTROLS[queue.timeControl].name);

  const offline = $derived(!room.connected);
  // The scanner runs only while a search is really in flight.
  const scanning = $derived(queue.searching && !offline);

  /** LCD digits as one SVG path (the same bitmap font as the game clocks). */
  function lcd(text: string): { d: string; w: number } {
    return { d: pixelPath(text), w: pixelWidth(text) };
  }

  const elapsedLcd = $derived(lcd(queue.searching ? elapsed : '0:00'));
  const othersLcd = $derived(lcd(others === null || !queue.searching ? '..' : String(others)));

  function cancel(): void {
    queue.leave();
    router.go('/');
  }

  function retry(): void {
    queue.join();
  }
</script>

<section class="page queue">
  <p class="kicker">Quick match</p>
  <h1 class="page-title">
    {#if queue.error}Search stopped{:else}Finding<br />opponent{/if}
  </h1>

  <!-- A chess-clock case reading out the search: how long, and how many others are looking. -->
  <div class="case" class:idle={!scanning}>
    <div class="faces">
      <div class="face">
        <span class="lbl">Waiting</span>
        <span class="window">
          <svg
            class="digits"
            viewBox="-1 -1 {elapsedLcd.w + 2} {PIXEL_ROWS + 2}"
            shape-rendering="crispEdges"
            aria-hidden="true"
          >
            <path d={elapsedLcd.d} />
          </svg>
          <span class="sr-only">{elapsed}</span>
        </span>
      </div>
      <div class="face">
        <span class="lbl">Others</span>
        <span class="window">
          <svg
            class="digits"
            viewBox="-1 -1 {othersLcd.w + 2} {PIXEL_ROWS + 2}"
            shape-rendering="crispEdges"
            aria-hidden="true"
          >
            <path d={othersLcd.d} />
          </svg>
          <span class="sr-only">
            {others === null ? 'unknown' : `${others} other ${others === 1 ? 'player' : 'players'}`}
            searching {tcName}
          </span>
        </span>
      </div>
    </div>

    <div class="scanner" aria-hidden="true">
      <span class="mark x"><Piece mark="X" /></span>
      <span class="track">
        {#each { length: 9 } as _, i (i)}<i></i>{/each}
        <b class="blip"></b>
      </span>
      <span class="mark o"><Piece mark="O" /></span>
    </div>
  </div>

  <TimeControlPicker bind:value={queue.timeControl} />
  {#if !queue.error}<RatedNote timeControl={queue.timeControl} />{/if}

  <!-- Only the status note is live; the ticking counters would be announced every second. -->
  <div class="status" aria-live="polite">
    {#if queue.error}
      <p class="note error">{queue.error}</p>
    {:else if offline}
      <p class="note warn"><span class="blink">Reconnecting…</span> You stay in the queue.</p>
    {:else}
      {#if queue.notice}
        <p class="note notice">{queue.notice}</p>
      {/if}
      <p class="note">
        You'll play the next person who searches {tcName}. The game opens by itself.
      </p>
    {/if}
  </div>

  <div class="actions">
    {#if queue.error && queue.inGameRoom}
      <a class="btn primary big" href="/game/{queue.inGameRoom}" onclick={router.link}
        ><PixelArrow /><span>Back to your game</span></a
      >
      <button class="btn" onclick={cancel}>Back to start</button>
    {:else if queue.error}
      <button class="btn primary big" onclick={retry}
        ><PixelArrow /><span>Search again</span></button
      >
      <button class="btn" onclick={cancel}>Back to start</button>
    {:else}
      <button class="btn primary big" onclick={cancel}>Cancel</button>
    {/if}
  </div>
</section>

<style>
  .queue {
    max-width: 34rem;
  }

  .page-title {
    margin: 0.75rem 0 1.75rem;
  }

  /* ---------- The case (same build as the game's clock case) ---------- */

  .case {
    --c: var(--a-amber);
    display: grid;
    gap: 14px;
    margin: 0 0 2rem;
    padding: 12px 12px 18px;
    color: var(--a-case-text);
    background: var(--a-case);
    border: 3px solid var(--a-outline);
    box-shadow:
      inset 0 3px 0 var(--a-case-hi),
      inset 0 -6px 0 var(--a-case-lo),
      var(--shadow);
  }

  .faces {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }

  .face {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .lbl {
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    line-height: 1;
  }

  .window {
    display: block;
    background: var(--a-lcd-live);
    border: 3px solid var(--a-outline);
    padding: 0.5rem 0.6rem;
  }

  .idle .window {
    background: var(--a-lcd);
  }

  .digits {
    display: block;
    height: 2.6rem;
    max-width: 100%;
    margin-left: auto;
    fill: var(--a-lcd-ink);
  }

  /* ---------- Scanner: a blip sweeps between X and O while searching ---------- */

  .scanner {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }

  .mark {
    width: 2rem;
    height: 2rem;
    flex: none;
  }

  .mark.x {
    --x: var(--a-x-bright);
  }

  .mark.o {
    --o: var(--a-o-bright);
  }

  /* 9 cells of 16px with 4px gaps: the blip moves 20px a step, 8 steps end to end. */
  .track {
    position: relative;
    display: flex;
    gap: 4px;
  }

  .track i {
    width: 16px;
    height: 16px;
    background: var(--a-case-lo);
    border: 2px solid var(--a-outline);
  }

  .blip {
    position: absolute;
    left: 0;
    top: 0;
    width: 16px;
    height: 16px;
    background: var(--c);
    border: 2px solid var(--a-outline);
    animation: sweep 1.6s steps(8, jump-none) infinite alternate;
  }

  .idle .blip {
    animation: none;
    left: 80px;
    background: var(--a-case-hi);
  }

  @keyframes sweep {
    to {
      translate: 160px 0;
    }
  }

  /* ---------- Status and actions ---------- */

  .status {
    min-height: 3.5rem;
  }

  .note {
    margin: 0 0 0.75rem;
    max-width: 34ch;
  }

  .notice,
  .warn,
  .error {
    font-family: var(--font-pixel);
    font-size: 0.78rem;
    letter-spacing: 0.08em;
    line-height: 1.5;
    text-transform: uppercase;
  }

  .notice::before,
  .error::before {
    content: '! ';
  }

  .notice {
    padding: 0.5rem 0.65rem;
    border: 2px solid var(--live-strong);
    color: var(--text);
  }

  .error {
    color: var(--danger);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.25rem 1.5rem;
    margin-top: 1.25rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .blip {
      animation: none;
      left: 80px;
    }
  }
</style>
