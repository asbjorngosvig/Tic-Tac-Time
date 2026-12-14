<script lang="ts">
  import { router } from '../lib/router.svelte';
  import { END_REASON_TEXT, type GameResult, type Mark, type Role, type Seat } from '@ttt/shared';

  interface Props {
    result: GameResult;
    myMark: Mark | null;
    role: Role | null;
    rematch: Record<Seat, boolean>;
    opponentConnected: boolean;
    onRematch: () => void;
    onHome: () => void;
  }

  let { result, myMark, role, rematch, opponentConnected, onRematch, onHome }: Props = $props();

  const isPlayer = $derived(role === 'p1' || role === 'p2');
  const won = $derived(myMark !== null && result.winner === myMark);
  const title = $derived(myMark === null ? `${result.winner} wins` : won ? 'You win' : 'You lose');
  const detail = $derived.by(() => {
    const loser = result.winner === 'X' ? 'O' : 'X';
    switch (result.reason) {
      case 'line':
        return `${result.winner} got three in a row.`;
      case 'timeout':
        return `${loser} ran out of time.`;
      case 'resign':
        return `${loser} resigned.`;
      case 'abandon':
        return `${loser} left the game.`;
    }
  });
  const iAsked = $derived(isPlayer && rematch[role as Seat]);
  const theyAsked = $derived(isPlayer && rematch[role === 'p1' ? 'p2' : 'p1']);
</script>

<div class="overlay" role="dialog" aria-labelledby="result-title">
  <div class="slip" data-winner={result.winner}>
    <div class="stamp">{END_REASON_TEXT[result.reason]}</div>
    <h2 id="result-title">{title}</h2>
    <p>{detail}</p>
    <div class="actions">
      {#if isPlayer}
        <button class="btn primary" onclick={onRematch} disabled={iAsked || !opponentConnected}>
          {iAsked ? 'Waiting for opponent…' : theyAsked ? 'Accept rematch' : 'Rematch'}
        </button>
      {/if}
      <button class="btn" onclick={onHome}>New game</button>
    </div>
    <!-- Shown to spectators too on purpose: watching a game is a natural moment to want one. -->
    <a class="find" href="/play" onclick={router.link}>Find a new opponent</a>
    {#if isPlayer && theyAsked && !iAsked}
      <p class="hint">Your opponent wants a rematch. Colours swap.</p>
    {:else if isPlayer && !opponentConnected}
      <p class="hint">Your opponent has left.</p>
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
    background: color-mix(in srgb, var(--bg) 30%, transparent);
    z-index: 3;
    animation: fade 200ms ease-out;
  }

  /* A result slip clipped to the scoresheet: square, hard shadow, winner's ink on the stamp. */
  .slip {
    width: min(90%, 320px);
    padding: 1rem 1.2rem 1.1rem;
    background: var(--surface);
    border: 2px solid var(--text);
    box-shadow: 5px 5px 0 var(--ink);
  }

  .slip[data-winner='X'] {
    --c: var(--x);
  }

  .slip[data-winner='O'] {
    --c: var(--o);
  }

  .stamp {
    display: inline-block;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--c);
    border: 2px solid var(--c);
    padding: 0.15rem 0.5rem;
    transform: rotate(-2deg);
  }

  h2 {
    margin: 0.7rem 0 0.3rem;
    font-size: 2.6rem;
    font-weight: 900;
    text-transform: uppercase;
  }

  p {
    margin: 0 0 1rem;
    color: var(--muted);
  }

  .actions {
    display: flex;
    gap: 0.6rem;
  }

  .actions .btn {
    flex: 1;
    padding-inline: 0.6rem;
  }

  .find {
    display: inline-block;
    margin-top: 0.75rem;
    font-family: var(--font-mono);
    font-size: 0.78rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    text-underline-offset: 4px;
  }

  .hint {
    margin: 0.85rem 0 0;
    font-size: 0.95rem;
    font-style: italic;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }
</style>
