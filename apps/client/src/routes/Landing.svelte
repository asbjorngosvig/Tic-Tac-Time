<script lang="ts">
  import { createRoom } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';

  let busy = $state(false);
  let error = $state<string | null>(null);

  async function create(): Promise<void> {
    busy = true;
    error = null;
    try {
      const id = await createRoom();
      router.go(`/game/${id}`);
    } catch {
      error = 'Could not reach the server. Try again in a moment.';
    } finally {
      busy = false;
    }
  }
</script>

<section class="hero">
  <h1>Tic-tac-toe, against the clock.</h1>
  <p class="lead">
    Ten seconds each. Only three pieces on the board. Place a fourth and your oldest disappears —
    keep track of it yourself.
  </p>
  <button class="btn primary big" onclick={create} disabled={busy}>
    {busy ? 'Creating…' : 'Create game'}
  </button>
  {#if error}<p class="error">{error}</p>{/if}
</section>

<section class="rules">
  <div class="rule">
    <h3>⏱ Chess clocks</h3>
    <p>Only your clock runs on your turn. Hit zero and you lose.</p>
  </div>
  <div class="rule">
    <h3>➕ Increments</h3>
    <p>Your moves 1–10 add +2 s, moves 11–30 add +1 s, then nothing.</p>
  </div>
  <div class="rule">
    <h3>♻ Three pieces</h3>
    <p>Placing a 4th piece removes your oldest one. No draws — someone always wins.</p>
  </div>
</section>

<style>
  .hero {
    text-align: center;
    padding: 4rem 0 2.5rem;
  }

  h1 {
    font-size: clamp(2rem, 5vw, 3.2rem);
    letter-spacing: -0.03em;
    margin: 0 0 1rem;
  }

  .lead {
    color: var(--muted);
    font-size: 1.1rem;
    max-width: 34rem;
    margin: 0 auto 2rem;
    line-height: 1.5;
  }

  .big {
    font-size: 1.1rem;
    padding: 0.9rem 2.2rem;
    border-radius: 12px;
  }

  .error {
    color: var(--danger);
  }

  .rules {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 1rem;
  }

  .rule {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1.1rem 1.25rem;
    box-shadow: var(--shadow);
  }

  .rule h3 {
    margin: 0 0 0.4rem;
    font-size: 1rem;
  }

  .rule p {
    margin: 0;
    color: var(--muted);
    line-height: 1.45;
  }
</style>
