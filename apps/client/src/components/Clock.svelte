<script lang="ts">
  import type { Mark, PlayerView } from '@ttt/shared';
  import { MAX_PIECES } from '@ttt/shared';
  import { formatClock } from '../lib/format';
  import { pixelPath, pixelWidth, PIXEL_ROWS } from '../lib/pixelFont';
  import Piece from './Piece.svelte';
  import { serverNow } from '../lib/timeSync';

  interface Props {
    mark: Mark;
    player: PlayerView;
    /** The player's name, or a fallback ("You", "Opponent", "Player X") before they pick one. */
    label: string;
    /** This face is the viewer's own. */
    you?: boolean;
    /** Show the rating: only in quick-match rooms, the only games that can be rated. */
    showRating?: boolean;
    /** Server timestamp the clock started running, or null when stopped. */
    runningSince: number | null;
    forfeitMs: number;
  }

  let {
    mark,
    player,
    label,
    you = false,
    showRating = false,
    runningSince,
    forfeitMs,
  }: Props = $props();

  let now = $state(serverNow());

  // Re-render every animation frame while either the clock or a forfeit countdown is live.
  $effect(() => {
    if (runningSince === null && player.disconnectedAt === null) return;
    let raf = 0;
    const tick = (): void => {
      now = serverNow();
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });

  const displayMs = $derived(
    runningSince === null ? player.remainingMs : player.remainingMs - (now - runningSince),
  );
  const active = $derived(runningSince !== null);
  const low = $derived(active && displayMs < 3000);
  const forfeitIn = $derived(
    player.disconnectedAt === null
      ? null
      : Math.max(0, Math.ceil((player.disconnectedAt + forfeitMs - now) / 1000)),
  );

  // LCD digits in the site's bitmap font, centred in a fixed 13-pixel-wide window ("0:59").
  const LCD_W = 13;
  const text = $derived(formatClock(displayMs));
  const digits = $derived(pixelPath(text, Math.floor((LCD_W - pixelWidth(text)) / 2), 0));
</script>

<!-- One face of a two-faced chess clock: the running side has its plunger raised and its LCD lit. -->
<div class="face" class:active class:low data-mark={mark}>
  <span class="plunger" aria-hidden="true"></span>
  <div class="window">
    <svg
      class="lcd"
      viewBox="-1 -1 {LCD_W + 2} {PIXEL_ROWS + 2}"
      aria-hidden="true"
      shape-rendering="crispEdges"
    >
      <path d={digits} />
    </svg>
    <span class="sr-only">{text}</span>
  </div>
  <div class="who">
    <span class="glyph"><Piece {mark} /></span>
    <span class="name" class:named={player.profile !== null} title={label}
      >{label}{#if you && player.profile}<span class="sr-only"> (you)</span>{/if}</span
    >
    <span class="pieces" aria-label="{player.pieceCount} of {MAX_PIECES} pieces on board">
      {#each Array(MAX_PIECES) as _, i (i)}
        <span class="pip" class:filled={i < player.pieceCount}></span>
      {/each}
    </span>
  </div>
  {#if showRating && player.profile?.registered && player.profile.rating !== null}
    <div class="ident">
      <span class="rating tabular">Rating {player.profile.rating}</span>
    </div>
  {/if}
  {#if !player.joined}
    <div class="status">Waiting…</div>
  {:else if !player.connected}
    <div class="status away" title="Disconnected">
      {forfeitIn !== null ? `Away · forfeits in ${forfeitIn}s` : 'Away'}
    </div>
  {/if}
</div>

<style>
  .face {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    min-width: 0;
    color: var(--a-case-text);
  }

  /* Bright piece colours: the clock case is dark in both themes. */
  .face[data-mark='X'] {
    --c: var(--a-x-bright);
  }

  .face[data-mark='O'] {
    --c: var(--a-o-bright);
  }

  /* Pokes out of the top of the case (see .case in Game.svelte): down when stopped, up when running. */
  .plunger {
    position: absolute;
    left: 50%;
    bottom: 100%;
    width: 44%;
    height: 9px;
    /* The case's padding (12px) plus its border (3px). */
    margin-bottom: 15px;
    transform: translateX(-50%);
    background: var(--c);
    border: 3px solid var(--a-outline);
    border-bottom: 0;
    filter: brightness(0.6);
  }

  .active .plunger {
    height: 20px;
    filter: none;
    box-shadow: inset 0 3px 0 rgb(255 255 255 / 0.45);
  }

  .window {
    background: var(--a-lcd);
    border: 3px solid var(--a-outline);
    padding: 0.45rem 0.5rem;
  }

  .lcd {
    display: block;
    width: 100%;
    height: auto;
    fill: var(--a-lcd-dim);
  }

  .active .window {
    background: var(--a-lcd-live);
    box-shadow: 0 0 0 3px var(--c);
  }

  .active .lcd {
    fill: var(--a-lcd-ink);
  }

  .low .lcd {
    fill: var(--a-lcd-alarm);
  }

  /* Pips wrap under the name when the face is narrow, so the name never truncates. */
  .who {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.45rem;
    min-width: 0;
  }

  .glyph {
    flex: none;
    width: 1.2rem;
    height: 1.2rem;
  }

  .glyph :global(.piece) {
    fill: var(--c);
  }

  .name {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* A chosen name keeps its case (VT323); long names are cut with an ellipsis. */
  .name.named {
    font-family: var(--font-term);
    font-size: 1.35rem;
    letter-spacing: 0.02em;
    line-height: 1;
    text-transform: none;
  }

  .pieces {
    display: flex;
    gap: 3px;
    margin-left: auto;
  }

  .pip {
    width: 9px;
    height: 9px;
    border: 2px solid var(--c);
  }

  .pip.filled {
    background: var(--c);
  }

  .ident {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    min-width: 0;
    font-size: 1.25rem;
    line-height: 1;
  }

  .rating {
    flex: none;
  }

  .status {
    font-size: 1.15rem;
    line-height: 1;
  }

  .away {
    color: var(--a-danger-bright);
  }
</style>
