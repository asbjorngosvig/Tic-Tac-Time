<script lang="ts">
  import { router } from '../lib/router.svelte';
  import PixelArrow from './PixelArrow.svelte';
  import {
    END_REASON_TEXT,
    type GameResult,
    type Mark,
    type RatingChangeView,
    type Role,
    type Seat,
  } from '@ttt/shared';
  import { formatDelta } from '../lib/format';

  interface Props {
    result: GameResult;
    myMark: Mark | null;
    role: Role | null;
    rematch: Record<Seat, boolean>;
    rated: boolean;
    /** Rated, but a player never moved: no rating changed. */
    ratingVoid: boolean;
    ratingChange: Record<Mark, RatingChangeView> | null;
    opponentConnected: boolean;
    /** Each side's chosen name (null before they picked one: the mark stands in). */
    names: Record<Mark, string | null>;
    onRematch: () => void;
    onNewGame: () => void;
  }

  let {
    result,
    myMark,
    role,
    rematch,
    rated,
    ratingVoid,
    ratingChange,
    opponentConnected,
    names,
    onRematch,
    onNewGame,
  }: Props = $props();

  const delta = (c: RatingChangeView): string => formatDelta(c.after - c.before);

  const isPlayer = $derived(role === 'p1' || role === 'p2');
  const won = $derived(myMark !== null && result.winner === myMark);
  /** "You" for the viewer's own side; the name (or mark) for anyone else. */
  const who = (m: Mark): string => (m === myMark ? 'You' : (names[m] ?? m));
  const title = $derived(
    myMark === null ? `${who(result.winner)} wins` : won ? 'You win' : 'You lose',
  );
  const detail = $derived.by(() => {
    const loser = who(result.winner === 'X' ? 'O' : 'X');
    switch (result.reason) {
      case 'line':
        return `${who(result.winner)} got three in a row.`;
      case 'timeout':
        return `${loser} ran out of time.`;
      case 'resign':
        return `${loser} resigned.`;
      case 'abandon':
        return `${loser} left the game.`;
    }
  });
  // The opponent, by name where they picked one.
  const them = $derived(myMark ? (names[myMark === 'X' ? 'O' : 'X'] ?? 'Your opponent') : null);
  const iAsked = $derived(isPlayer && rematch[role as Seat]);
  const theyAsked = $derived(isPlayer && rematch[role === 'p1' ? 'p2' : 'p1']);

  // On narrow screens the card docks below the board (so the winning line stays visible):
  // bring it into view once. Keyboard and screen-reader focus moves to the result.
  let card = $state<HTMLElement>();
  let heading = $state<HTMLElement>();
  $effect(() => {
    heading?.focus({ preventScroll: true });
    if (!card || !matchMedia('(max-width: 559px)').matches) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
  });

  /** The rating line as one sentence for screen readers (the visual one is split in spans). */
  const ratingSpoken = $derived.by(() => {
    if (!ratingChange) return '';
    const say = (label: string, c: RatingChangeView) => `${label} ${c.after} (${delta(c)})`;
    if (!myMark) return `${say('X', ratingChange.X)}, ${say('O', ratingChange.O)}`;
    const o = ratingChange[myMark === 'X' ? 'O' : 'X'];
    return `${say('Your rating', ratingChange[myMark])}, ${say('opponent', o)}`;
  });
</script>

<div class="overlay" role="dialog" aria-labelledby="result-title" aria-describedby="result-detail">
  <div class="slip panel" bind:this={card} data-winner={result.winner}>
    <div class="stamp">{END_REASON_TEXT[result.reason]}</div>
    <h2 id="result-title" tabindex="-1" bind:this={heading}>{title}</h2>
    <p id="result-detail">{detail}</p>
    {#if rated && ratingVoid}
      <p class="rating">Not rated: a player never moved.</p>
    {:else if rated}
      <p class="rating" role="status">
        {#if !ratingChange}
          Updating ratings…
        {:else}
          <span class="sr-only">{ratingSpoken}</span>
          <span aria-hidden="true">
            {#if myMark}
              {@const c = ratingChange[myMark]}
              {@const o = ratingChange[myMark === 'X' ? 'O' : 'X']}
              Your rating <span class="tabular">{c.after}</span>
              <span class="delta tabular" class:up={c.after > c.before}>{delta(c)}</span>
              · opponent <span class="tabular">{o.after}</span>
              <span class="delta tabular" class:up={o.after > o.before}>{delta(o)}</span>
            {:else}
              X <span class="tabular">{ratingChange.X.after}</span>
              <span class="delta tabular">{delta(ratingChange.X)}</span>
              · O <span class="tabular">{ratingChange.O.after}</span>
              <span class="delta tabular">{delta(ratingChange.O)}</span>
            {/if}
          </span>
        {/if}
      </p>
    {/if}
    <div class="actions">
      {#if isPlayer}
        <button class="btn primary" onclick={onRematch} disabled={iAsked || !opponentConnected}>
          {iAsked ? 'Waiting for opponent…' : theyAsked ? 'Accept rematch' : 'Rematch'}
        </button>
      {/if}
      <button class="btn" onclick={onNewGame}>New game</button>
    </div>
    <!-- Shown to spectators too on purpose: watching a game is a natural moment to want one. -->
    <a class="find" href="/play" onclick={router.link}
      ><PixelArrow /><span>Find a new opponent</span></a
    >
    {#if isPlayer && theyAsked && !iAsked}
      <p class="hint">{them} wants a rematch. Colours swap.</p>
    {:else if isPlayer && !opponentConnected}
      <p class="hint">{them} has left.</p>
    {/if}
  </div>
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: end start;
    padding: 0 0 6% 6%;
    background: color-mix(in srgb, var(--bg) 35%, transparent);
    z-index: 3;
    animation: fade 200ms steps(2);
  }

  /* A game-over card: pixel box, the winner's colour on the stamp and the shadow. */
  .slip {
    width: min(90%, 330px);
    padding: 1rem 1.1rem 1.15rem;
    box-shadow: 6px 6px 0 var(--c);
  }

  .slip[data-winner='X'] {
    --c: var(--x);
  }

  .slip[data-winner='O'] {
    --c: var(--o);
  }

  .stamp {
    display: inline-block;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--on-mark);
    background: var(--c);
    padding: 0.3rem 0.5rem;
  }

  h2 {
    margin: 0.8rem 0 0.35rem;
    outline: none;
    font-size: clamp(1.5rem, 7vw, 2rem);
    overflow-wrap: anywhere;
  }

  p {
    margin: 0 0 1rem;
    color: var(--muted);
  }

  .rating {
    margin-top: -0.5rem;
    color: var(--text);
  }

  .delta {
    font-size: 1.5rem;
    margin-left: 0.15rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .actions .btn {
    flex: 1 1 auto;
    padding-inline: 0.7rem;
  }

  .find {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.9rem;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    text-underline-offset: 4px;
  }

  .hint {
    margin: 0.9rem 0 0;
    color: var(--text);
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  /* Small screens: dock under the board instead of covering it. */
  @media (max-width: 559px) {
    .overlay {
      position: static;
      display: block;
      padding: 1.4rem 0 0;
      background: none;
    }
    .slip {
      width: 100%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .overlay {
      animation: none;
    }
  }
</style>
