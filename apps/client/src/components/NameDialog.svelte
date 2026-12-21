<script lang="ts">
  import { NICKNAME_MAX, NICKNAME_PROBLEM_TEXT, PASSWORD_MAX, nicknameProblem } from '@ttt/shared';
  import { errorText, player, type DialogMode } from '../lib/account.svelte';
  import { router } from '../lib/router.svelte';

  /**
   * "Choose a name" dialog. Opened when a name is needed to act (create a game, take a seat,
   * queue: `player.requireName`), or on purpose from the header chip and the Log in buttons.
   * Picking a name is all you need to play; an account's name asks for its password (log in).
   * It can always be closed: reading and watching work without a name.
   * `account` mode (`player.requireAccount`, for ranked games): name + password creates an
   * account (taking the name first if needed), or switch to Log in.
   */
  const open = $derived(player.dialogOpen);

  let el = $state<HTMLDialogElement>();
  let mode = $state<DialogMode>('pick');
  let name = $state('');
  let password = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);
  /** Sent to log in because the name they wanted is an account (they did pick a name). */
  let triedName = $state(false);

  $effect(() => {
    if (!el) return;
    if (open && !el.open) {
      triedName = player.helloError === 'NAME_REGISTERED';
      mode = triedName ? 'login' : player.dialogMode;
      name =
        mode === 'account'
          ? (player.session?.name ?? player.wanted)
          : player.dialogOpen && player.session
            ? ''
            : player.wanted;
      password = '';
      error =
        player.notice ??
        (player.helloError && !player.session ? errorText(player.helloError) : null);
      player.notice = null;
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  });

  function close(): void {
    player.closeDialog();
  }

  function switchMode(next: DialogMode): void {
    mode = next;
    error = null;
    password = '';
  }

  /** Takes the name (unless it's already this browser's), then adds the password. */
  async function createAccount(n: string, pw: string) {
    if (player.session?.name !== n) {
      const named = await player.setName(n);
      if (!named.ok) return named;
    }
    return player.register(pw);
  }

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const problem = nicknameProblem(name.trim());
    if (problem) {
      error = NICKNAME_PROBLEM_TEXT[problem];
      return;
    }
    if (mode !== 'pick' && !password) {
      error = mode === 'login' ? 'Enter the password.' : 'Choose a password.';
      return;
    }
    busy = true;
    const res =
      mode === 'pick'
        ? await player.setName(name.trim())
        : mode === 'login'
          ? await player.login(name.trim(), password)
          : await createAccount(name.trim(), password);
    busy = false;
    if (res.ok) {
      error = null;
      password = '';
      player.closeDialog();
      return;
    }
    if (res.error === 'NAME_REGISTERED') {
      mode = 'login';
      triedName = true;
      error = `${name.trim()} is a registered account. Enter its password to log in, or pick another name.`;
      return;
    }
    error = res.message;
  }
</script>

<dialog
  bind:this={el}
  class="name-dialog panel"
  aria-labelledby="name-dialog-title"
  oncancel={(e) => {
    e.preventDefault();
    close();
  }}
>
  <button class="close" type="button" onclick={close} aria-label="Close">✕</button>
  <form onsubmit={submit} novalidate>
    <p class="kicker">
      {mode === 'login'
        ? 'Welcome back'
        : mode === 'account'
          ? 'Ranked'
          : player.session
            ? 'Your name'
            : 'Welcome'}
    </p>
    <h2 id="name-dialog-title">
      {mode === 'login'
        ? 'Log in'
        : mode === 'account'
          ? 'Create an account'
          : player.session
            ? 'Change name'
            : 'Choose a name'}
    </h2>

    {#if mode === 'account'}
      <p class="intro">Ranked games need an account.</p>
    {:else if player.session && player.dialogOpen}
      <p class="current">
        {player.session.registered ? 'Logged in as' : 'Playing as'}
        <strong>{player.session.name}</strong>.
        {#if player.session.registered}
          A new name logs you out.
        {/if}
      </p>
    {:else if mode === 'pick'}
      <p class="intro">Just a name to show your opponents. No sign-up needed.</p>
    {/if}

    <div class="field">
      <label for="name-input">Name</label>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        id="name-input"
        class="input"
        bind:value={name}
        autocomplete={mode === 'pick' ? 'nickname' : 'username'}
        autocapitalize="off"
        spellcheck="false"
        maxlength={NICKNAME_MAX}
        autofocus
        aria-invalid={error && mode === 'pick' ? 'true' : undefined}
        aria-describedby="name-hint{error ? ' name-dialog-error' : ''}"
      />
      <p id="name-hint" class="field-hint">3–16 letters, digits, _ or -.</p>
    </div>

    {#if mode !== 'pick'}
      <div class="field">
        <label for="password-input">Password</label>
        <input
          id="password-input"
          class="input"
          type="password"
          bind:value={password}
          autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
          maxlength={PASSWORD_MAX}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? 'name-dialog-error' : undefined}
        />
      </div>
    {/if}

    {#if error}
      <p id="name-dialog-error" class="field-error" role="alert">{error}</p>
    {/if}

    <div class="actions">
      <button class="btn primary" type="submit" disabled={busy}>
        {#if busy}…{:else if mode === 'login'}Log in{:else if mode === 'account'}Create account{:else}OK{/if}
      </button>
      {#if mode !== 'login'}
        <button class="btn link" type="button" onclick={() => switchMode('login')}>
          I have an account
        </button>
      {:else}
        <button class="btn link" type="button" onclick={() => switchMode('pick')}>
          {player.session || triedName ? 'Pick a different name' : 'Play as a guest'}
        </button>
      {/if}
    </div>

    {#if player.session && player.dialogOpen && mode !== 'account'}
      <p class="foot">
        <a
          href="/profile"
          onclick={(e) => {
            player.closeDialog();
            router.link(e);
          }}
          >{player.session.registered ? 'Your profile' : 'Create an account to save your stats'}</a
        >
        {#if player.session.registered}
          ·
          <button
            class="plain"
            type="button"
            onclick={async () => {
              await player.logout();
              player.closeDialog();
            }}>Log out</button
          >
        {/if}
      </p>
    {/if}
  </form>
</dialog>

<style>
  .name-dialog {
    width: min(26rem, calc(100vw - 2 * var(--gutter)));
    padding: 1.25rem 1.25rem 1.1rem;
    color: var(--text);
    border: 3px solid var(--text);
    box-shadow: var(--shadow);
  }

  .close {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    width: 44px;
    height: 44px;
    font-family: var(--font-pixel);
    font-size: 1rem;
    line-height: 1;
    color: var(--text);
    background: none;
    border: 2px solid transparent;
  }

  .close:hover {
    border-color: var(--text);
  }

  .name-dialog::backdrop {
    background: color-mix(in srgb, var(--a-outline) 60%, transparent);
  }

  h2 {
    font-size: 1.2rem;
    margin: 0.3rem 0 0.75rem;
  }

  .intro,
  .current {
    margin: 0 0 1rem;
  }

  .field + .field {
    margin-top: 0.9rem;
  }

  .field-error {
    margin: 0.75rem 0 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-top: 1.1rem;
  }

  .btn.link {
    background: transparent;
    box-shadow: none;
  }

  .foot {
    margin: 1.1rem 0 0;
    padding-top: 0.8rem;
    border-top: 2px solid var(--rule);
  }

  .plain {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    padding: 0;
    text-decoration: underline;
    cursor: pointer;
  }
</style>
