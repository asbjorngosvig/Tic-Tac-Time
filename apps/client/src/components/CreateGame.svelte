<script lang="ts">
  import type { Snippet } from 'svelte';
  import { player } from '../lib/account.svelte';
  import {
    CREATE_ERROR_TEXT,
    CreateRoomError,
    backToLiveGame,
    createPref,
    createRoom,
  } from '../lib/room.svelte';
  import { router } from '../lib/router.svelte';
  import { timeControlPref } from '../lib/timeControl.svelte';
  import PixelArrow from './PixelArrow.svelte';
  import RankedPicker from './RankedPicker.svelte';
  import TimeControlPicker from './TimeControlPicker.svelte';

  /** `children` renders beside the start button (e.g. the front page's Find-opponent link). */
  let { size = 'big', children }: { size?: 'big' | 'normal'; children?: Snippet } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);

  async function create(): Promise<void> {
    if (busy) return;
    // Playing needs a name, ranked an account: ask first (closing the dialog cancels).
    const ranked = createPref.ranked;
    if (!(await (ranked ? player.requireAccount() : player.requireName()))) return;
    busy = true;
    error = null;
    try {
      const id = await createRoom(timeControlPref.value, ranked);
      router.go(`/game/${id}`);
    } catch (err) {
      // Seated in another live game: go back to it rather than start a second one.
      if (err instanceof CreateRoomError && err.inGame) return backToLiveGame(err.inGame);
      const code = err instanceof CreateRoomError ? err.code : null;
      error =
        (code && CREATE_ERROR_TEXT[code]) ??
        "Couldn't reach the server. Give it a second and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<TimeControlPicker bind:value={timeControlPref.value} />
<!-- Ranked asks a guest for an account right away; closing that keeps it casual. -->
<RankedPicker
  bind:value={
    () => (createPref.ranked ? 'ranked' : 'casual'),
    (v) => {
      createPref.ranked = v === 'ranked';
      if (v === 'ranked') {
        void player.requireAccount().then((ok) => {
          if (!ok) createPref.ranked = false;
        });
      }
    }
  }
/>
<div class="actions">
  <button class="btn primary" class:big={size === 'big'} onclick={create} disabled={busy}>
    <PixelArrow />
    <span>{busy ? 'Loading…' : 'Create a game'}</span>
  </button>
  {@render children?.()}
</div>
{#if error}<p class="error" role="alert">{error}</p>{/if}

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

  .error::before {
    content: '! ';
    font-family: var(--font-pixel);
  }
</style>
