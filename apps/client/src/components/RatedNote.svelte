<script lang="ts">
  import { TIME_CONTROLS, type TimeControlId } from '@ttt/shared';
  import { player } from '../lib/account.svelte';
  import { router } from '../lib/router.svelte';

  /** Quick-match hint: whether the game you're searching for will be rated. */
  let { timeControl }: { timeControl: TimeControlId } = $props();
</script>

{#if player.session}
  <p class="rated-note">
    {#if player.session.registered}
      Searching as <strong>{player.session.name}</strong>. Rated in
      {TIME_CONTROLS[timeControl].name} if your opponent has a password too; casual otherwise.
    {:else}
      Searching as <strong>{player.session.name}</strong>. Casual game: your name has no password.
      <a href="/profile" onclick={router.link}>Add one</a> to play rated.
    {/if}
  </p>
{/if}

<style>
  .rated-note {
    margin: 0 0 1rem;
    color: var(--muted);
    line-height: 1.15;
  }

  strong {
    color: var(--text);
  }
</style>
