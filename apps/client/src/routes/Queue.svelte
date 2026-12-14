<script lang="ts">
  import { untrack } from 'svelte';
  import Piece from '../components/Piece.svelte';
  import TimeControlPicker from '../components/TimeControlPicker.svelte';
  import RatedNote from '../components/RatedNote.svelte';
  import { queue } from '../lib/queue.svelte';
  import { room } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';

  let now = $state(Date.now());

  $effect(() => {
    untrack(() => queue.join());
    const timer = setInterval(() => (now = Date.now()), 250);
    return () => {
      clearInterval(timer);
      // Leaving the page any way other than a match (back button, a link) cancels the search.
      queue.leave();
    };
  });

  const elapsed = $derived.by(() => {
    const s = Math.max(0, Math.floor((now - (queue.startedAt ?? now)) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  const others = $derived(queue.waiting === null ? null : Math.max(0, queue.waiting - 1));

  function cancel(): void {
    queue.leave();
    router.go('/');
  }
</script>

<section class="queue">
  <p class="caps">Quick match</p>
  <h1>Finding an opponent</h1>

  <div class="dial" aria-hidden="true">
    <span class="mark x"><Piece mark="X" /></span>
    <span class="dots"><i></i><i></i><i></i></span>
    <span class="mark o"><Piece mark="O" /></span>
  </div>

  <TimeControlPicker bind:value={queue.timeControl} />
  <RatedNote timeControl={queue.timeControl} />

  <dl>
    <div>
      <dt class="caps">Waiting</dt>
      <dd class="tabular">{elapsed}</dd>
    </div>
    <div>
      <dt class="caps">Also searching</dt>
      <dd class="tabular">{others ?? '—'}</dd>
    </div>
  </dl>

  <!-- Only the status text is live; the ticking counters above would be announced every second. -->
  <div aria-live="polite">
    {#if queue.error}
      <p class="note error">{queue.error}</p>
    {:else if !room.connected}
      <p class="note">Reconnecting… you'll stay in the queue.</p>
    {:else}
      {#if queue.notice}
        <p class="note notice">{queue.notice}</p>
      {/if}
      <p class="note">
        You'll be paired with the next player who searches the same time control. The game opens by
        itself.
      </p>
    {/if}
  </div>

  <button class="btn" onclick={cancel}>{queue.error ? 'Back' : 'Cancel'}</button>
</section>

<style>
  .queue {
    max-width: 30rem;
    padding: 3.5rem 0 2rem;
  }

  .caps {
    margin: 0 0 0.75rem;
  }

  h1 {
    font-size: clamp(2.2rem, 7vw, 3.4rem);
    font-weight: 900;
    text-transform: uppercase;
    margin: 0 0 1.75rem;
  }

  .dial {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1.75rem;
  }

  .mark :global(.piece) {
    width: 2.4rem;
    height: 2.4rem;
  }

  .dots {
    display: flex;
    gap: 0.45rem;
  }

  .dots i {
    width: 0.5rem;
    height: 0.5rem;
    background: var(--text);
    animation: blink 1.2s infinite ease-in-out;
  }

  .dots i:nth-child(2) {
    animation-delay: 0.2s;
  }

  .dots i:nth-child(3) {
    animation-delay: 0.4s;
  }

  dl {
    display: flex;
    gap: 2.5rem;
    margin: 0 0 1.25rem;
    padding: 0.9rem 0;
    border-top: 2px solid var(--text);
    border-bottom: 1px solid var(--rule);
  }

  dt {
    margin: 0 0 0.25rem;
    color: var(--muted);
  }

  dd {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 1.8rem;
    font-weight: 600;
  }

  .note {
    margin: 0 0 1.5rem;
    color: var(--muted);
  }

  .notice {
    color: var(--text);
  }

  .error {
    color: var(--danger);
  }

  @keyframes blink {
    0%,
    100% {
      opacity: 0.2;
    }
    50% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .dots i {
      animation: none;
      opacity: 0.6;
    }
  }
</style>
