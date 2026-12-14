<script lang="ts">
  import {
    TIME_CONTROLS,
    TIME_CONTROL_IDS,
    describeIncrements,
    timeControlLabel,
    type TimeControlId,
  } from '@ttt/shared';

  let { value = $bindable() }: { value: TimeControlId } = $props();

  const name = `tc-${Math.random().toString(36).slice(2, 8)}`;
</script>

<fieldset class="picker">
  <legend class="caps">Time control</legend>
  {#each TIME_CONTROL_IDS as id (id)}
    {@const tc = TIME_CONTROLS[id]}
    <label class="option" title="{tc.initialMs / 1000} s each, {describeIncrements(tc)}">
      <input type="radio" {name} value={id} bind:group={value} />
      <span class="name">{tc.name}</span>
      <span class="label tabular">{timeControlLabel(tc)}</span>
    </label>
  {/each}
</fieldset>

<style>
  .picker {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0 0 1rem;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 0.5rem;
    padding: 0;
  }

  .option {
    display: inline-flex;
    flex-direction: column;
    gap: 0.1rem;
    padding: 0.45rem 0.8rem;
    border: 1px solid var(--rule);
    cursor: pointer;
    position: relative;
  }

  .option:has(input:checked) {
    border-color: var(--text);
    box-shadow: inset 0 0 0 1px var(--text);
  }

  .option:has(input:focus-visible) {
    outline: 2px solid var(--live);
    outline-offset: 2px;
  }

  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .name {
    font-weight: 700;
  }

  .label {
    font-family: var(--font-mono);
    font-size: 0.85rem;
    color: var(--muted);
  }
</style>
