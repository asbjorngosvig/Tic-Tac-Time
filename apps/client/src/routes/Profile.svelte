<script lang="ts">
  import { PASSWORD_MAX, PASSWORD_MIN } from '@ttt/shared';
  import ProfileView from '../components/ProfileView.svelte';
  import { player } from '../lib/account.svelte';
  import { router } from '../lib/router.svelte';

  /** `/profile` (yours: create an account, or your stats) and `/profile/:name` (anyone's). */
  const other = $derived(router.profileName);

  // --- Register (add a password) --------------------------------------------
  let password = $state('');
  let confirm = $state('');
  let registerError = $state<string | null>(null);
  let registering = $state(false);
  let registered = $state(false);

  async function register(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (password.length < PASSWORD_MIN) {
      registerError = `Use at least ${PASSWORD_MIN} characters.`;
      return;
    }
    if (password !== confirm) {
      registerError = "The two passwords don't match.";
      return;
    }
    registering = true;
    const res = await player.register(password);
    registering = false;
    registerError = res.ok ? null : res.message;
    if (res.ok) {
      password = confirm = '';
      registered = true;
    }
  }

  // --- Change password ------------------------------------------------------
  let oldPassword = $state('');
  let newPassword = $state('');
  let changeError = $state<string | null>(null);
  let changing = $state(false);
  let changed = $state(false);

  async function changePassword(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    changed = false;
    if (newPassword.length < PASSWORD_MIN) {
      changeError = `Use at least ${PASSWORD_MIN} characters.`;
      return;
    }
    changing = true;
    const res = await player.changePassword(oldPassword, newPassword);
    changing = false;
    changeError = res.ok ? null : res.message;
    if (res.ok) {
      oldPassword = newPassword = '';
      changed = true;
    }
  }

  async function logout(): Promise<void> {
    await player.logout();
    registered = false;
  }
</script>

<article class="page profile">
  <a class="btn back" href="/" onclick={router.link}
    ><span aria-hidden="true">←</span> Back to menu</a
  >
  {#if other}
    {#key other}
      <ProfileView
        nickname={other}
        mine={player.session?.registered === true &&
          player.session.name.toLowerCase() === other.toLowerCase()}
      />
    {/key}
  {:else if !player.loaded}
    <p class="kicker blink">Loading…</p>
  {:else if !player.session}
    <p class="kicker">Profile</p>
    <h1 class="page-title">No name yet</h1>
    <p class="lede">Pick a name to play. You can make it an account later.</p>
    <div class="actions">
      <button class="btn primary" onclick={() => player.openDialog()}>Choose a name</button>
      <button class="btn" onclick={() => player.openDialog('login')}>Log in</button>
    </div>
  {:else if !player.session.registered}
    <p class="kicker">Playing as</p>
    <h1 class="page-title name">{player.session.name}</h1>
    <p class="lede">
      You're playing as a guest: your name is only yours while you're online. Create an account to
      keep it for good: quick matches between two players with accounts are rated, and your wins,
      losses and rating are saved for each time control.
    </p>

    <div class="grid">
      <section class="panel box" aria-labelledby="register-title">
        <h2 id="register-title">Create an account</h2>
        <form onsubmit={register} novalidate>
          <input
            type="text"
            class="sr-only"
            autocomplete="username"
            value={player.session.name}
            readonly
            tabindex="-1"
            aria-hidden="true"
          />
          <div class="field">
            <label for="new-password">Password</label>
            <input
              id="new-password"
              class="input"
              type="password"
              bind:value={password}
              autocomplete="new-password"
              maxlength={PASSWORD_MAX}
              aria-invalid={registerError ? 'true' : undefined}
              aria-describedby="password-hint{registerError ? ' register-error' : ''}"
            />
            <p id="password-hint" class="field-hint">At least {PASSWORD_MIN} characters.</p>
          </div>
          <div class="field">
            <label for="confirm-password">Same password again</label>
            <input
              id="confirm-password"
              class="input"
              type="password"
              bind:value={confirm}
              autocomplete="new-password"
              maxlength={PASSWORD_MAX}
            />
          </div>
          <p class="warning">
            <strong>There is no password reset.</strong> No email, no recovery: if you forget the password,
            the account and its stats are lost.
          </p>
          {#if registerError}
            <p id="register-error" class="field-error" role="alert">{registerError}</p>
          {/if}
          <button class="btn primary" type="submit" disabled={registering}>
            {registering ? 'Saving…' : 'Create account'}
          </button>
        </form>
      </section>

      <section class="panel box" aria-labelledby="login-title">
        <h2 id="login-title">Already have an account?</h2>
        <p>Log in to get your ratings on this browser.</p>
        <button class="btn" onclick={() => player.openDialog('login')}>Log in</button>
      </section>
    </div>
  {:else}
    {#if registered}
      <p class="done" role="status">
        Account created. {player.session.name} is yours now, and quick matches against other players with
        an account are rated.
      </p>
    {/if}
    {#key player.session.name}
      <ProfileView nickname={player.session.name} mine />
    {/key}

    <section class="settings" aria-labelledby="settings-title">
      <h2 id="settings-title" class="caps section-title">Account</h2>
      <div class="grid">
        <section class="panel box" aria-labelledby="change-title">
          <h2 id="change-title">Change password</h2>
          <form onsubmit={changePassword} novalidate>
            <input
              type="text"
              class="sr-only"
              autocomplete="username"
              value={player.session.name}
              readonly
              tabindex="-1"
              aria-hidden="true"
            />
            <div class="field">
              <label for="old-password">Current password</label>
              <input
                id="old-password"
                class="input"
                type="password"
                bind:value={oldPassword}
                autocomplete="current-password"
                maxlength={PASSWORD_MAX}
              />
            </div>
            <div class="field">
              <label for="changed-password">New password</label>
              <input
                id="changed-password"
                class="input"
                type="password"
                bind:value={newPassword}
                autocomplete="new-password"
                maxlength={PASSWORD_MAX}
                aria-invalid={changeError ? 'true' : undefined}
                aria-describedby="change-hint{changeError ? ' change-error' : ''}"
              />
              <p id="change-hint" class="field-hint">
                At least {PASSWORD_MIN} characters. Other browsers logged in to this name are logged out.
              </p>
            </div>
            {#if changeError}
              <p id="change-error" class="field-error" role="alert">{changeError}</p>
            {/if}
            <button class="btn" type="submit" disabled={changing || !oldPassword}>
              {changing ? 'Saving…' : 'Change password'}
            </button>
            {#if changed}
              <p class="done" role="status">Password changed.</p>
            {/if}
          </form>
        </section>

        <section class="panel box" aria-labelledby="logout-title">
          <h2 id="logout-title">Log out</h2>
          <p>This browser stops using {player.session.name}; you pick a name again.</p>
          <button class="btn" onclick={logout}>Log out</button>
        </section>
      </div>
    </section>
  {/if}
</article>

<style>
  .back {
    margin-bottom: 2rem;
  }

  .profile .page-title {
    margin: 0.5rem 0 1.25rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .name {
    text-transform: none;
    overflow-wrap: anywhere;
  }

  .lede {
    margin: 0 0 2rem;
    max-width: 44rem;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
    gap: 1.75rem;
    align-items: start;
  }

  .box {
    padding: 1.1rem 1.1rem 1.25rem;
  }

  .box h2 {
    font-size: 1.05rem;
    margin: 0.3rem 0 0.75rem;
  }

  .box p {
    margin: 0 0 1rem;
  }

  .box p.field-hint {
    margin: 0;
  }

  .box p.field-error {
    margin: 0 0 1rem;
  }

  .field {
    margin-bottom: 1rem;
  }

  .warning {
    padding: 0.5rem 0.75rem;
    border: 3px solid var(--danger);
    line-height: 1.15;
  }

  .settings {
    margin-top: 1rem;
  }

  .section-title {
    color: var(--text);
    padding-bottom: 0.5rem;
    margin-bottom: 1.25rem;
    border-bottom: 3px solid var(--text);
  }

  .done {
    margin: 0 0 1.5rem;
    padding: 0.5rem 0.75rem;
    border: 3px solid var(--live-strong);
    background: color-mix(in srgb, var(--live) 22%, transparent);
  }

  .box .done {
    margin: 1rem 0 0;
  }
</style>
