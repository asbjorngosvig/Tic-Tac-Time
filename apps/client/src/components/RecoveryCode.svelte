<script lang="ts">
  /** Shows a freshly made recovery code once, with a "write it down" step. */
  let {
    code,
    onDone,
    fresh = true,
  }: { code: string; onDone: () => void; fresh?: boolean } = $props();

  let copied = $state(false);
  let heading = $state<HTMLElement>();

  // Move focus here so screen-reader and keyboard users land on the code.
  $effect(() => heading?.focus());

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      /* clipboard unavailable: the code is selectable */
    }
  }
</script>

<section class="recovery panel" aria-labelledby="recovery-title">
  <p class="kicker">{fresh ? 'Step 2 of 2' : 'New recovery code'}</p>
  <h2 id="recovery-title" tabindex="-1" bind:this={heading}>Write this down</h2>
  <p>
    This is your <strong>recovery code</strong>. It's the only way to get your nickname and ratings
    back on another device, or if this browser forgets you. It is shown <em>once</em>.
  </p>
  <p class="code tabular">{code}</p>
  <div class="actions">
    <button class="btn" onclick={copy}>{copied ? 'Copied' : 'Copy code'}</button>
    <button class="btn primary" onclick={onDone}>I've written it down</button>
  </div>
  {#if !fresh}
    <p class="hint">Your old code no longer works.</p>
  {/if}
</section>

<style>
  .recovery {
    padding: 1.25rem 1.25rem 1.4rem;
    max-width: 34rem;
    box-shadow: 6px 6px 0 var(--live);
    border-color: var(--text);
  }

  h2 {
    font-size: 1.35rem;
    margin: 0.4rem 0 0.75rem;
  }

  h2:focus {
    outline: none;
  }

  p {
    margin: 0 0 1rem;
  }

  em {
    font-style: normal;
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .code {
    font-size: clamp(1.6rem, 7.5vw, 2.4rem);
    letter-spacing: 0.08em;
    line-height: 1;
    padding: 0.6rem 0.7rem;
    background: var(--bg);
    border: 3px dashed var(--text);
    user-select: all;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
  }

  .hint {
    margin: 1rem 0 0;
    color: var(--muted);
  }
</style>
