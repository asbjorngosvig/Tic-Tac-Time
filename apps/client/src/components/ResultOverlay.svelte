<script lang="ts">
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
  const title = $derived(myMark === null ? `${result.winner} wins` : won ? 'You win!' : 'You lose');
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
  <div class="card" class:won class:lost={myMark !== null && !won}>
    <div class="badge">{END_REASON_TEXT[result.reason]}</div>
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
    place-items: end center;
    padding-bottom: 6%;
    background: color-mix(in srgb, var(--bg) 25%, transparent);
    border-radius: 18px;
    z-index: 3;
    animation: fade 200ms ease-out;
  }

  .card {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 1rem 1.4rem 1.2rem;
    text-align: center;
    width: min(92%, 320px);
    background: color-mix(in srgb, var(--surface) 94%, transparent);
  }

  .badge {
    display: inline-block;
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    background: var(--surface-2);
    border-radius: 999px;
    padding: 0.2rem 0.65rem;
  }

  h2 {
    margin: 0.5rem 0 0.15rem;
    font-size: 1.6rem;
    letter-spacing: -0.02em;
  }

  .won h2 {
    color: #2e9d57;
  }

  .lost h2 {
    color: var(--danger);
  }

  p {
    margin: 0 0 0.8rem;
    color: var(--muted);
  }

  .actions {
    display: flex;
    gap: 0.5rem;
    justify-content: center;
  }

  .actions .btn {
    flex: 1;
  }

  .hint {
    margin: 0.75rem 0 0;
    font-size: 0.85rem;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }
</style>
