<script lang="ts">
  import {
    END_REASON_TEXT,
    TIME_CONTROLS,
    TIME_CONTROL_IDS,
    timeControlLabel,
    type PublicProfile,
  } from '@ttt/shared';
  import { fetchProfile } from '../lib/account.svelte';
  import { formatDate, formatDelta } from '../lib/format';
  import { router } from '../lib/router.svelte';

  /** A player's public profile: ratings per time control and recent rated games. */
  let { nickname, mine = false }: { nickname: string; mine?: boolean } = $props();

  let profile = $state<PublicProfile | null>(null);
  let error = $state<string | null>(null);

  $effect(() => {
    const name = nickname;
    profile = null;
    error = null;
    void fetchProfile(name).then((res) => {
      if (name !== nickname) return;
      if (res.ok) profile = res.profile;
      else error = res.message;
    });
  });

  const totals = $derived.by(() => {
    let wins = 0;
    let losses = 0;
    for (const id of TIME_CONTROL_IDS) {
      wins += profile?.ratings[id]?.wins ?? 0;
      losses += profile?.ratings[id]?.losses ?? 0;
    }
    return { wins, losses };
  });
</script>

{#if error}
  <div class="missing">
    <p class="kicker">Player</p>
    <h1 class="page-title">{nickname}</h1>
    <p class="lede">{error}</p>
    <a class="chip" href="/leaderboards" onclick={router.link}>See the leaderboards</a>
  </div>
{:else if !profile}
  <p class="kicker blink">Loading profile…</p>
{:else}
  <header class="head">
    <p class="kicker">{mine ? 'Your profile' : 'Player'}</p>
    <h1 class="page-title name">{profile.nickname}</h1>
    <p class="since">
      Playing since {formatDate(profile.createdAt)} ·
      <span class="tabular">{totals.wins}</span> won,
      <span class="tabular">{totals.losses}</span> lost (rated)
    </p>
  </header>

  <section aria-labelledby="ratings-title">
    <h2 id="ratings-title" class="caps section-title">Ratings</h2>
    <ul class="ratings">
      {#each TIME_CONTROL_IDS as id (id)}
        {@const tc = TIME_CONTROLS[id]}
        {@const r = profile.ratings[id]}
        <li class="panel rating" class:none={!r}>
          <p class="tc">
            <span class="tc-name">{tc.name}</span>
            <span class="tc-label tabular">{timeControlLabel(tc)}</span>
          </p>
          {#if r}
            <p class="value tabular">{r.rating}</p>
            <p class="meta">
              <span class="tabular">{r.wins}</span>–<span class="tabular">{r.losses}</span> in
              {r.games}
              {r.games === 1 ? 'game' : 'games'}
            </p>
          {:else}
            <p class="value tabular" aria-label="Unrated">—</p>
            <p class="meta">No rated games yet</p>
          {/if}
        </li>
      {/each}
    </ul>
  </section>

  <section aria-labelledby="recent-title">
    <h2 id="recent-title" class="caps section-title">Recent rated games</h2>
    {#if profile.recent.length === 0}
      <p class="empty">
        No rated games yet. Rated games are quick matches between two players with accounts.
        {#if mine}<a href="/play" onclick={router.link}>Find an opponent</a>.{/if}
      </p>
    {:else}
      <div class="scroll">
        <table class="games">
          <thead>
            <tr>
              <th class="caps" scope="col">Date</th>
              <th class="caps wide" scope="col">Control</th>
              <th class="caps" scope="col">Opponent</th>
              <th class="caps" scope="col">Result</th>
              <th class="caps num" scope="col">Rating</th>
            </tr>
          </thead>
          <tbody>
            {#each profile.recent as g (g.id)}
              {@const delta = g.ratingAfter - g.ratingBefore}
              <tr>
                <td class="tabular">
                  {formatDate(g.endedAt)}
                  <!-- Phones: the control moves under the date (its column is hidden). -->
                  <span class="narrow tc">{TIME_CONTROLS[g.timeControl].name}</span>
                </td>
                <td class="wide">{TIME_CONTROLS[g.timeControl].name}</td>
                <td class="opp">
                  <a href="/profile/{g.opponent}" onclick={router.link}>{g.opponent}</a>
                </td>
                <td>
                  <span class="res {g.result}">{g.result === 'win' ? 'Won' : 'Lost'}</span>
                  <span class="reason">{END_REASON_TEXT[g.reason]}</span>
                </td>
                <td class="num tabular">
                  {g.ratingAfter}
                  <span class="delta" class:up={delta > 0} class:down={delta < 0}
                    >{formatDelta(delta)}</span
                  >
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
{/if}

<style>
  .head {
    margin-bottom: 2.25rem;
  }

  .name {
    /* Nicknames are case-sensitive to read: no forced uppercase. */
    text-transform: none;
    overflow-wrap: anywhere;
    margin: 0.5rem 0 0.75rem;
  }

  .since {
    margin: 0;
    color: var(--muted);
  }

  section {
    margin-bottom: 2.5rem;
  }

  .section-title {
    color: var(--text);
    padding-bottom: 0.5rem;
    margin-bottom: 1rem;
    border-bottom: 3px solid var(--text);
  }

  .ratings {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    gap: 1.25rem;
  }

  .rating {
    padding: 0.9rem 1rem 1rem;
  }

  .rating p {
    margin: 0;
  }

  .tc {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    align-items: baseline;
  }

  .tc-name {
    font-family: var(--font-pixel);
    font-size: 0.85rem;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .tc-label {
    color: var(--muted);
    font-size: 1.1rem;
  }

  .value {
    font-family: var(--font-pixel);
    font-weight: 700;
    font-size: 2.2rem;
    line-height: 1.1;
    margin: 0.5rem 0 0.25rem !important;
  }

  .none .value {
    color: var(--muted);
  }

  .meta {
    color: var(--muted);
    line-height: 1.1;
  }

  .empty {
    margin: 0;
    color: var(--muted);
    max-width: 44rem;
  }

  .scroll {
    overflow-x: auto;
  }

  .games {
    width: 100%;
    border-collapse: collapse;
  }

  .narrow {
    display: none;
  }

  /* Phones: drop the control column and the end reason so Result and Rating always fit. */
  @media (max-width: 559px) {
    .games .wide,
    .reason {
      display: none;
    }
    .narrow {
      display: block;
    }
    .tc {
      color: var(--muted);
    }
  }

  .games th {
    text-align: left;
    padding: 0 0.75rem 0.4rem 0;
    border-bottom: 2px solid var(--text);
  }

  .games td {
    padding: 0.45rem 0.75rem 0.4rem 0;
    border-bottom: 2px dotted var(--rule);
    vertical-align: baseline;
  }

  .games .num {
    text-align: right;
    padding-right: 0;
    white-space: nowrap;
  }

  .opp {
    overflow-wrap: anywhere;
  }

  .res {
    font-family: var(--font-pixel);
    font-size: 0.75rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    padding: 0.1rem 0.35rem;
    border: 2px solid currentColor;
  }

  .res.win {
    background: var(--text);
    color: var(--bg);
    border-color: var(--text);
  }

  .reason {
    color: var(--muted);
    margin-left: 0.3rem;
  }

  .delta {
    display: inline-block;
    min-width: 3.2ch;
    margin-left: 0.35rem;
    color: var(--muted);
  }

  .delta.up {
    color: var(--o);
  }

  .delta.down {
    color: var(--danger);
  }

  .missing .page-title {
    text-transform: none;
    overflow-wrap: anywhere;
    margin: 0.5rem 0 1rem;
  }

  .missing .lede {
    margin: 0 0 1.5rem;
  }
</style>
