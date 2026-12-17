<script lang="ts">
  import type { Snippet } from 'svelte';
  import { player } from '../lib/account.svelte';
  import { CREATE_ERROR_TEXT, CreateRoomError, createRoom } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';
  import { timeControlPref } from '../lib/timeControl.svelte';
  import PixelArrow from './PixelArrow.svelte';
  import TimeControlPicker from './TimeControlPicker.svelte';

  /** `children` renders beside the start button (e.g. the front page's Find-opponent link). */
  let { size = 'big', children }: { size?: 'big' | 'normal'; children?: Snippet } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);
  /** The live game we're still seated in, after an `IN_GAME` refusal. */
  let inGame = $state<string | null>(null);

  async function create(): Promise<void> {
    if (busy) return;
    // Playing needs a name: ask for one first (closing the dialog cancels).
    if (!(await player.requireName())) return;
    busy = true;
    error = null;
    inGame = null;
    try {
      const id = await createRoom(timeControlPref.value);
      router.go(`/game/${id}`);
    } catch (err) {
      const code = err instanceof CreateRoomError ? err.code : null;
      inGame = err instanceof CreateRoomError ? err.inGame : null;
      error =
        (code && CREATE_ERROR_TEXT[code]) ??
        "Couldn't reach the server. Give it a second and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<TimeControlPicker bind:value={timeControlPref.value} />
<div class="actions">
  <button class="btn primary" class:big={size === 'big'} onclick={create} disabled={busy}>
    <PixelArrow />
    <span>{busy ? 'Loading…' : 'Create a game'}</span>
  </button>
  {@render children?.()}
</div>
{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if inGame}
  <a class="btn primary back" href="/game/{inGame}" onclick={router.link}
    ><PixelArrow /><span>Back to your game</span></a
  >
{/if}

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1.25rem 1.5rem;
  }

  .btn:disabled {
    cursor: progress;
  }

  .error {
    margin: 0.75rem 0 0;
    max-width: 30ch;
    font-size: 1.3rem;
  }

  .back {
    margin-top: 0.75rem;
  }

  .error::before {
    content: '! ';
    font-family: var(--font-pixel);
  }
</style>
