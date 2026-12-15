<script lang="ts">
  import {
    PROVISIONAL_RD,
    TIME_CONTROLS,
    TIME_CONTROL_IDS,
    formatRating,
    timeControlLabel,
    type LeaderboardEntry,
    type LeaderboardPage,
    type TimeControlId,
  } from '@ttt/shared';
  import { player, fetchLeaderboard } from '../lib/account.svelte';
  import { router } from '../lib/router.svelte';
  import { timeControlPref } from '../lib/timeControl.svelte';

  const PAGE = 25;

  let tc = $state<TimeControlId>(timeControlPref.value);
  let offset = $state(0);
  let page = $state<LeaderboardPage | null>(null);
  let error = $state<string | null>(null);
  let reload = $state(0);

  $effect(() => {
    const want = {
      tc,
      offset,
      reload,
      me: player.session?.registered ? player.session.name : undefined,
    };
    page = null;
    error = null;
    void fetchLeaderboard(want.tc, want.offset, PAGE).then((res) => {
      if (want.tc !== tc || want.offset !== offset) return;
      if (res.ok) page = res.page;
      else error = res.message;
    });
  });

  function pick(id: TimeControlId): void {
    tc = id;
    offset = 0;
  }

  // Arrow keys move between tabs (WAI-ARIA tabs pattern, automatic activation).
  const tabs: HTMLButtonElement[] = [];
  function onTabKey(e: KeyboardEvent, i: number): void {
    const n = TIME_CONTROL_IDS.length;
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    pick(TIME_CONTROL_IDS[next] as TimeControlId);
    tabs[next]?.focus();
  }

  const myName = $derived(player.session?.registered ? player.session.name.toLowerCase() : null);
  const isMe = (e: LeaderboardEntry): boolean => e.nickname.toLowerCase() === myName;
  const pages = $derived(page ? Math.max(1, Math.ceil(page.total / PAGE)) : 1);
</script>

{#snippet table(rows: LeaderboardEntry[], ranked: boolean, caption: string)}
  <div class="scroll">
    <table class="board">
      <caption class="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th class="caps rank" scope="col">{ranked ? '#' : ''}<span class="sr-only">Rank</span></th
          >
          <th class="caps" scope="col">Player</th>
          <th class="caps num" scope="col">Rating</th>
          <th class="caps num" scope="col">Won–lost</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as e (e.nickname)}
          <tr class:me={isMe(e)} aria-current={isMe(e) ? 'true' : undefined}>
            <td class="rank tabular">{e.rank ?? '–'}</td>
            <td class="who">
              <a href="/profile/{e.nickname}" onclick={router.link}>{e.nickname}</a>
              {#if isMe(e)}<span class="you">You</span>{/if}
            </td>
            <td class="num tabular">{formatRating(e.rating, e.provisional)}</td>
            <td class="num tabular">{e.wins}–{e.losses}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/snippet}

<article class="page boards">
  <a class="btn back" href="/" onclick={router.link}
    ><span aria-hidden="true">←</span> Back to menu</a
  >
  <p class="kicker">Hall of fame</p>
  <h1 class="page-title">Leaderboards</h1>
  <p class="lede">Rated quick matches only, one table per time control.</p>

  <div class="tabs" role="tablist" aria-label="Time control">
    {#each TIME_CONTROL_IDS as id, i (id)}
      {@const t = TIME_CONTROLS[id]}
      <button
        bind:this={tabs[i]}
        id="tab-{id}"
        class="tab"
        role="tab"
        aria-selected={tc === id}
        aria-controls="board-panel"
        tabindex={tc === id ? 0 : -1}
        onclick={() => pick(id)}
        onkeydown={(e) => onTabKey(e, i)}
      >
        <span class="tab-name">{t.name}</span>
        <span class="tab-label tabular">{timeControlLabel(t)}</span>
      </button>
    {/each}
  </div>

  <div id="board-panel" role="tabpanel" aria-labelledby="tab-{tc}" class="panel-body">
    {#if error}
      <p class="field-error" role="alert">{error}</p>
      <button class="btn" onclick={() => reload++}>Try again</button>
    {:else if !page}
      <p class="kicker blink">Loading…</p>
    {:else}
      {#if page.me}
        <p class="mine" role="status">
          {#if page.me.rank}
            You're <strong>#{page.me.rank}</strong> in {TIME_CONTROLS[tc].name} at
            {formatRating(page.me.rating, false)}.
          {:else}
            You're provisional in {TIME_CONTROLS[tc].name} ({formatRating(page.me.rating, true)}): a
            few more rated games and you'll be ranked.
          {/if}
        </p>
      {:else if player.loaded && !player.session?.registered}
        <p class="mine">
          <a href="/profile" onclick={router.link}>Add a password to your name</a> to get rated and appear
          here.
        </p>
      {/if}

      <h2 class="caps section-title">Ranked</h2>
      {#if page.total === 0}
        <p class="empty">
          Nobody is ranked in {TIME_CONTROLS[tc].name} yet. Players appear here once their rating settles
          (deviation {PROVISIONAL_RD} or less), which takes about fifteen rated games.
        </p>
      {:else}
        {@render table(page.entries, true, `${TIME_CONTROLS[tc].name} rankings`)}
        {#if pages > 1}
          <nav class="pager" aria-label="Pages">
            <button class="btn" disabled={offset === 0} onclick={() => (offset -= PAGE)}
              >Previous</button
            >
            <span class="tabular">Page {offset / PAGE + 1} of {pages}</span>
            <button
              class="btn"
              disabled={offset + PAGE >= page.total}
              onclick={() => (offset += PAGE)}>Next</button
            >
          </nav>
        {/if}
      {/if}

      {#if offset === 0}
        <h2 class="caps section-title">Provisional</h2>
        {#if page.provisional.length === 0}
          <p class="empty">
            No provisional players either: no rated {TIME_CONTROLS[tc].name} games have been played.
            <a href="/play" onclick={router.link}>Find an opponent</a> and be the first.
          </p>
        {:else}
          <p class="empty">
            Still settling: shown with a “?”, unranked. Top {page.provisional.length} by rating.
          </p>
          {@render table(page.provisional, false, `${TIME_CONTROLS[tc].name} provisional players`)}
        {/if}
      {/if}
    {/if}
  </div>
</article>

<style>
  .back {
    margin-bottom: 2rem;
  }

  .boards .page-title {
    margin: 0.5rem 0 1rem;
  }

  .lede {
    margin: 0 0 2rem;
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0;
    border-bottom: 3px solid var(--text);
  }

  .tab {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    min-height: 44px;
    padding: 0.55rem 1rem 0.5rem;
    margin-bottom: -3px;
    border: 3px solid transparent;
    border-bottom: none;
    background: none;
    color: var(--muted);
  }

  .tab[aria-selected='true'] {
    color: var(--text);
    border-color: var(--text);
    background: var(--surface);
  }

  .tab:hover {
    color: var(--text);
  }

  .tab-name {
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: 0.85rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .tab-label {
    font-size: 1.05rem;
    line-height: 1;
  }

  .panel-body {
    padding-top: 1.5rem;
  }

  .mine {
    margin: 0 0 1.75rem;
    padding: 0.55rem 0.8rem;
    border: 3px solid var(--live-strong);
    background: color-mix(in srgb, var(--live) 22%, transparent);
    max-width: 44rem;
  }

  .section-title {
    color: var(--text);
    padding-bottom: 0.5rem;
    margin: 0 0 0.75rem;
    border-bottom: 3px solid var(--text);
  }

  .section-title:not(:first-child) {
    margin-top: 2.5rem;
  }

  .empty {
    margin: 0 0 1rem;
    color: var(--muted);
    max-width: 44rem;
  }

  .scroll {
    overflow-x: auto;
  }

  .board {
    width: 100%;
    border-collapse: collapse;
  }

  .board th {
    text-align: left;
    padding: 0 0.75rem 0.4rem 0;
    border-bottom: 2px solid var(--text);
  }

  .board td {
    padding: 0.45rem 0.75rem 0.4rem 0;
    border-bottom: 2px dotted var(--rule);
    font-size: 1.4rem;
  }

  .board .num {
    text-align: right;
    white-space: nowrap;
  }

  .board th:last-child,
  .board td:last-child {
    padding-right: 0;
  }

  .rank {
    width: 3.5rem;
  }

  .who {
    overflow-wrap: anywhere;
  }

  tr.me td {
    background: color-mix(in srgb, var(--live) 28%, transparent);
  }

  tr.me td:first-child {
    box-shadow: inset 4px 0 0 var(--live-strong);
    padding-left: 0.5rem;
  }

  .you {
    margin-left: 0.4rem;
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    padding: 0.1rem 0.35rem;
    background: var(--text);
    color: var(--bg);
  }

  .pager {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-top: 1.25rem;
    flex-wrap: wrap;
  }
</style>
