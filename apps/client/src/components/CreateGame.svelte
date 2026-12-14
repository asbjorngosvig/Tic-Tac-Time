<script lang="ts">
  import { createRoom } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';
  import { timeControlPref } from '../lib/timeControl.svelte';
  import TimeControlPicker from './TimeControlPicker.svelte';

  let { size = 'big' }: { size?: 'big' | 'normal' } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);

  async function create(): Promise<void> {
    busy = true;
    error = null;
    try {
      const id = await createRoom(timeControlPref.value);
      router.go(`/game/${id}`);
    } catch {
      error = 'Could not reach the server. Try again in a moment.';
    } finally {
      busy = false;
    }
  }
</script>

<TimeControlPicker bind:value={timeControlPref.value} />
<button class="btn primary create {size}" onclick={create} disabled={busy}>
  <span>{busy ? 'Setting up…' : 'Create game'}</span>
  <span class="arrow" aria-hidden="true">→</span>
</button>
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
  .create {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 2.5rem;
  }

  .create.big {
    font-family: var(--font-display);
    font-stretch: 80%;
    font-size: 1.45rem;
    font-weight: 800;
    letter-spacing: 0.02em;
    padding: 1rem 1.3rem 1rem 1.4rem;
    min-width: 17rem;
    box-shadow: 5px 5px 0 var(--live);
  }

  .create.big:hover:not(:disabled) {
    box-shadow: 2px 2px 0 var(--live);
    transform: translate(3px, 3px);
  }

  .arrow {
    font-family: var(--font-mono);
    font-weight: 500;
  }

  .error {
    margin: 0.9rem 0 0;
    color: var(--danger);
    font-size: 0.95rem;
  }
</style>
