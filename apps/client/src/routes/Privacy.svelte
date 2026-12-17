<script lang="ts">
  import { router } from '../lib/router.svelte';
  import { CONTACT_EMAIL, GOATCOUNTER_CODE } from '../lib/site';
</script>

<article class="page privacy">
  <a class="btn back" href="/" onclick={router.link}
    ><span aria-hidden="true">←</span> Back to menu</a
  >
  <h1 class="page-title">Privacy</h1>

  <section aria-labelledby="stored">
    <h2 id="stored">What we store</h2>
    <ul>
      <li>
        <strong>Accounts</strong>: the name, the password as a salted hash (never the password
        itself), when the account was created, your ratings and your rated games (opponent, result,
        ratings, time). Kept on our server until the account is deleted.
      </li>
      <li>
        <strong>Guest names</strong> and games in progress: in the server's memory only. A name is gone
        5 minutes after you leave.
      </li>
      <li>
        <strong>Logins</strong>: only a hash of your browser's login token, and when you logged in.
      </li>
      <li>
        <strong>Public</strong>: account names, ratings and rated game results (with opponents'
        names) are shown to anyone on profiles and the leaderboard.
      </li>
      <li>
        <strong>IP addresses</strong>: every connection shows yours to our server and to the host's
        proxy and access logs. It's used to run the game and limit abuse; how long the host keeps
        logs depends on the host.
      </li>
      <li>
        <strong>Backups</strong>: daily, kept for 14 days, so a deleted account can stay in a backup
        for up to 14 days.
      </li>
      {#if GOATCOUNTER_CODE}
        <li>
          <strong>Visit counts</strong>: page views are counted with
          <a href="https://www.goatcounter.com/help/privacy">GoatCounter</a>, without cookies. It
          sees your IP address but doesn't store it; we see only totals (page, the site you came
          from, browser, screen size, country). Game ids and names are never sent.
        </li>
      {/if}
    </ul>
    <p>We use it only to run games and keep your name and rating.</p>
  </section>

  <section aria-labelledby="browser">
    <h2 id="browser">In your browser</h2>
    <p>
      No cookies, tracking or ads{GOATCOUNTER_CODE ? '' : ' or analytics'}. The game keeps a few
      items in local storage:
    </p>
    <dl>
      <dt><code>ttt.sessionToken</code></dt>
      <dd>a random token that keeps you the same player</dd>
      <dt><code>ttt.name</code></dt>
      <dd>your name</dd>
      <dt><code>ttt.muted</code>, <code>ttt.timeControl</code></dt>
      <dd>sound and time-control settings</dd>
      <dt><code>ttt.lastMatchedRoom</code></dt>
      <dd>your last quick-match game (session storage, gone when you close the tab)</dd>
    </dl>
  </section>

  <section aria-labelledby="delete">
    <h2 id="delete">Deleting your account</h2>
    <p>
      {#if CONTACT_EMAIL}
        Email <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a> from
      {:else}
        Contact the site owner with
      {/if}
      your name and we'll delete it.
    </p>
  </section>
</article>

<style>
  .back {
    margin-bottom: 2rem;
  }

  .privacy .page-title {
    margin: 0 0 1.5rem;
  }

  .privacy section {
    max-width: 40rem;
    margin-top: 2rem;
  }

  h2 {
    font-family: var(--font-pixel);
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin: 0 0 0.6rem;
  }

  p,
  ul,
  dl {
    margin: 0 0 0.75rem;
  }

  ul {
    padding-left: 1.2em;
  }

  li + li {
    margin-top: 0.5rem;
  }

  dt {
    margin-top: 0.5rem;
  }

  dd {
    margin: 0;
    color: var(--muted);
  }

  code {
    font-family: var(--font-term);
  }
</style>
