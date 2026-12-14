<script lang="ts">
  import { TIME_CONTROLS, type TimeControlId } from '@ttt/shared';
  import { account } from '../lib/account.svelte';
  import { router } from '../lib/router.svelte';

  /** Quick-match hint: whether the game you're searching for will be rated. */
  let { timeControl }: { timeControl: TimeControlId } = $props();
</script>

{#if account.loaded}
  <p class="rated-note">
    {#if account.account}
      Searching as <strong>{account.account.nickname}</strong>. Rated in
      {TIME_CONTROLS[timeControl].name} if your opponent has a nickname too.
    {:else}
      Casual game: you have no nickname.
      <a href="/profile" onclick={router.link}>Pick one</a> to play rated.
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
