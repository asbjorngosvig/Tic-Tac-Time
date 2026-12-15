<script lang="ts">
  import {
    NICKNAME_MAX,
    NICKNAME_PROBLEM_TEXT,
    RECOVERY_LENGTH,
    nicknameProblem,
  } from '@ttt/shared';
  import ProfileView from '../components/ProfileView.svelte';
  import RecoveryCode from '../components/RecoveryCode.svelte';
  import { account } from '../lib/account.svelte';
  import { formatDate } from '../lib/format';
  import { router } from '../lib/router.svelte';

  /** `/profile` (yours, or the claim form) and `/profile/:nickname` (anyone's). */
  const other = $derived(router.profileName);

  /** A code to show once: right after claiming, or after "new recovery code". */
  let shownCode = $state<{ code: string; fresh: boolean } | null>(null);

  // --- Claim ---------------------------------------------------------------
  let claimName = $state('');
  let claimTouched = $state(false);
  let claimError = $state<string | null>(null);
  let claiming = $state(false);
  const claimProblem = $derived(claimName ? nicknameProblem(claimName) : 'length');

  async function claim(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    claimTouched = true;
    if (claimProblem) {
      claimError = NICKNAME_PROBLEM_TEXT[claimProblem];
      return;
    }
    claiming = true;
    const res = await account.claim(claimName);
    claiming = false;
    if (res.ok) {
      claimError = null;
      shownCode = { code: res.recoveryCode, fresh: true };
    } else {
      claimError = res.message;
    }
  }

  // --- Rename --------------------------------------------------------------
  let renameName = $state('');
  let renameError = $state<string | null>(null);
  let renameDone = $state(false);
  let renaming = $state(false);

  async function rename(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    renameDone = false;
    const problem = nicknameProblem(renameName);
    if (problem) {
      renameError = NICKNAME_PROBLEM_TEXT[problem];
      return;
    }
    renaming = true;
    const res = await account.rename(renameName);
    renaming = false;
    renameError = res.ok ? null : res.message;
    if (res.ok) {
      renameDone = true;
      renameName = '';
    }
  }

  // --- New recovery code ---------------------------------------------------
  let confirmNewCode = $state(false);
  let newCodeError = $state<string | null>(null);

  async function newCode(): Promise<void> {
    if (!confirmNewCode) {
      confirmNewCode = true;
      return;
    }
    confirmNewCode = false;
    const res = await account.newRecoveryCode();
    if (res.ok) {
      newCodeError = null;
      shownCode = { code: res.recoveryCode, fresh: false };
      scrollTo(0, 0);
    } else {
      newCodeError = res.message;
    }
  }

  // --- Restore -------------------------------------------------------------
  let code = $state('');
  let restoreError = $state<string | null>(null);
  let restoring = $state(false);
  let restored = $state<string | null>(null);

  async function restore(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (code.replace(/[\s-]/g, '').length !== RECOVERY_LENGTH) {
      restoreError = `A recovery code has ${RECOVERY_LENGTH} characters, like ABCD-EFGH-JKMN-PQRS.`;
      return;
    }
    restoring = true;
    const res = await account.recover(code);
    restoring = false;
    restoreError = res.ok ? null : res.message;
    if (res.ok) {
      code = '';
      restored = account.account?.nickname ?? null;
    }
  }
</script>

{#snippet restoreForm(title: string, intro: string)}
  <section class="panel box" aria-labelledby="restore-title">
    <h2 id="restore-title">{title}</h2>
    <p>{intro}</p>
    <form onsubmit={restore} novalidate>
      <div class="field">
        <label for="recovery-code">Recovery code</label>
        <div class="row">
          <input
            id="recovery-code"
            class="input code"
            bind:value={code}
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            placeholder="XXXX-XXXX-XXXX-XXXX"
            maxlength="24"
            aria-invalid={restoreError ? 'true' : undefined}
            aria-describedby={restoreError ? 'restore-error' : undefined}
          />
          <button class="btn" type="submit" disabled={restoring}>
            {restoring ? 'Checking…' : 'Restore'}
          </button>
        </div>
        {#if restoreError}
          <p id="restore-error" class="field-error" role="alert">{restoreError}</p>
        {/if}
      </div>
    </form>
  </section>
{/snippet}

<article class="page profile">
  <a class="btn back" href="/" onclick={router.link}
    ><span aria-hidden="true">←</span> Back to menu</a
  >
  {#if other}
    {#key other}
      <ProfileView
        nickname={other}
        mine={account.account?.nickname.toLowerCase() === other.toLowerCase()}
      />
    {/key}
  {:else if shownCode}
    <RecoveryCode
      code={shownCode.code}
      fresh={shownCode.fresh}
      onDone={() => {
        shownCode = null;
        scrollTo(0, 0);
      }}
    />
  {:else if !account.loaded}
    <p class="kicker blink">Loading…</p>
  {:else if !account.account}
    <p class="kicker">Profile</p>
    <h1 class="page-title">Pick a name</h1>
    <p class="lede">
      A nickname puts you on the leaderboards. Quick matches between two named players are rated,
      with a separate rating for each time control. No password, no email.
    </p>
    <p class="aside">
      You can keep playing without one: link games and quick matches with an unnamed player are
      always casual.
    </p>

    <div class="grid">
      <section class="panel box" aria-labelledby="claim-title">
        <p class="kicker">Step 1 of 2</p>
        <h2 id="claim-title">Claim a nickname</h2>
        <form onsubmit={claim} novalidate>
          <div class="field">
            <label for="claim-name">Nickname</label>
            <div class="row">
              <input
                id="claim-name"
                class="input"
                bind:value={claimName}
                onblur={() => (claimTouched = claimName.length > 0)}
                autocomplete="nickname"
                autocapitalize="off"
                spellcheck="false"
                maxlength={NICKNAME_MAX}
                aria-invalid={claimTouched && (claimProblem || claimError) ? 'true' : undefined}
                aria-describedby="claim-hint{claimError ? ' claim-error' : ''}"
              />
              <button class="btn primary" type="submit" disabled={claiming}>
                {claiming ? 'Claiming…' : 'Claim'}
              </button>
            </div>
            <p id="claim-hint" class="field-hint">
              3–16 letters, digits, _ or -. Case is kept, but “Ana” and “ana” are the same name.
            </p>
            {#if claimError}
              <p id="claim-error" class="field-error" role="alert">{claimError}</p>
            {:else if claimTouched && claimProblem}
              <p id="claim-error" class="field-error">{NICKNAME_PROBLEM_TEXT[claimProblem]}</p>
            {/if}
          </div>
        </form>
        <p class="small">
          Your name is tied to this browser. Next you get a recovery code for your other devices.
        </p>
      </section>

      {@render restoreForm(
        'Played here before?',
        'Enter the recovery code you wrote down to bring your nickname and ratings to this browser.',
      )}
    </div>
  {:else}
    {#if restored}
      <p class="done" role="status">Restored: this browser now plays as {restored}.</p>
    {/if}
    {#key account.account.nickname}
      <ProfileView nickname={account.account.nickname} mine />
    {/key}

    <section class="settings" aria-labelledby="settings-title">
      <h2 id="settings-title" class="caps section-title">Account</h2>
      <div class="grid">
        <section class="panel box" aria-labelledby="rename-title">
          <h2 id="rename-title">Change name</h2>
          {#if account.account.renameAvailableAt}
            <p>
              You changed your name recently. You can change it again on
              {formatDate(account.account.renameAvailableAt)}.
            </p>
          {:else}
            <form onsubmit={rename} novalidate>
              <div class="field">
                <label for="rename-name">New nickname</label>
                <div class="row">
                  <input
                    id="rename-name"
                    class="input"
                    bind:value={renameName}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    maxlength={NICKNAME_MAX}
                    aria-invalid={renameError ? 'true' : undefined}
                    aria-describedby="rename-hint{renameError ? ' rename-error' : ''}"
                  />
                  <button class="btn" type="submit" disabled={renaming || !renameName}>
                    {renaming ? 'Saving…' : 'Rename'}
                  </button>
                </div>
                <p id="rename-hint" class="field-hint">
                  Once a day. Your old name becomes free for others, and links to it stop working.
                </p>
                {#if renameError}
                  <p id="rename-error" class="field-error" role="alert">{renameError}</p>
                {/if}
              </div>
            </form>
          {/if}
          {#if renameDone}
            <p class="done" role="status">Saved.</p>
          {/if}
        </section>

        <section class="panel box" aria-labelledby="code-title">
          <h2 id="code-title">Recovery code</h2>
          <p>
            Lost your code? Make a new one. The old code stops working; browsers you already
            restored stay signed in.
          </p>
          <button class="btn" class:danger={confirmNewCode} onclick={newCode}>
            {confirmNewCode ? 'Click again: replace my code' : 'Show new recovery code'}
          </button>
          {#if newCodeError}
            <p class="field-error" role="alert">{newCodeError}</p>
          {/if}
        </section>

        {@render restoreForm(
          'Restore another account',
          'Have a recovery code for a different name? Entering it switches this browser to that account. Keep this one’s code if you want to switch back.',
        )}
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

  .lede {
    margin: 0 0 0.75rem;
  }

  .aside {
    margin: 0 0 2.25rem;
    color: var(--muted);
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

  .box p.field-hint,
  .box p.field-error {
    margin: 0;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .row .input {
    flex: 1 1 10rem;
  }

  .code {
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .small {
    margin: 1rem 0 0 !important;
    color: var(--muted);
    font-size: 1.15rem;
    line-height: 1.1;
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
