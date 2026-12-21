<script lang="ts" generics="T extends string">
  import PixelArrow from './PixelArrow.svelte';

  /** One radio option: `name` in pixel caps, `label` underneath, `title` on hover. */
  interface Option<V extends string> {
    id: V;
    name: string;
    label: string;
    title?: string;
  }

  let {
    legend,
    options,
    value = $bindable(),
  }: { legend: string; options: readonly Option<T>[]; value: T } = $props();

  const group = `opt-${Math.random().toString(36).slice(2, 8)}`;
</script>

<!--
  Pixel option boxes drawn in currentColor only, so the picker reads on any band (sky, alarm red).
  The pick is marked by a thick border, a hard shadow and an arrow, not by colour alone.
  Used for the time control and for Casual / Ranked.
-->
<fieldset class="picker">
  <legend class="caps">{legend}</legend>
  <div class="options">
    {#each options as o (o.id)}
      <label class="option" title={o.title}>
        <input type="radio" name={group} value={o.id} bind:group={value} />
        <span class="name"><PixelArrow class="pick" />{o.name}</span>
        <span class="label tabular">{o.label}</span>
      </label>
    {/each}
  </div>
</fieldset>

<style>
  .picker {
    margin: 0 0 1.5rem;
    padding: 0;
    border: 0;
    min-width: 0;
  }

  legend {
    margin-bottom: 0.6rem;
    padding: 0;
    color: inherit;
  }

  .options {
    display: flex;
    flex-wrap: wrap;
    /* Centred pages (the front page hero) set this to center. */
    justify-content: var(--picker-justify, flex-start);
    gap: 0.75rem;
  }

  .option {
    position: relative;
    display: inline-flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 0.55rem 0.8rem 0.45rem 0.6rem;
    border: 2px solid currentColor;
    cursor: pointer;
    text-align: left;
  }

  .option:hover {
    box-shadow: 2px 2px 0 currentColor;
  }

  .option:has(input:checked) {
    box-shadow:
      inset 0 0 0 1px currentColor,
      4px 4px 0 currentColor;
  }

  .option:has(input:focus-visible) {
    outline: 3px solid currentColor;
    outline-offset: 4px;
  }

  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .name {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-family: var(--font-pixel);
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.12em;
    line-height: 1;
    text-transform: uppercase;
  }

  .name :global(.pick) {
    visibility: hidden;
  }

  .option:has(input:checked) .name :global(.pick) {
    visibility: visible;
  }

  .label {
    font-size: 1.15rem;
    line-height: 1;
    /* Lines up under the name, past the arrow (0.6em of the 0.78rem name) and its gap. */
    padding-left: calc(0.6 * 0.78rem + 0.4rem);
  }

  /* Phones: the options as equal boxes on one row. */
  @media (max-width: 479px) {
    .picker {
      width: 100%;
    }

    .options {
      flex-wrap: nowrap;
      gap: 0.4rem;
    }

    .option {
      flex: 1 1 0;
      min-width: 0;
      padding: 0.5rem 0.25rem 0.4rem;
    }

    .name {
      font-size: 0.75rem;
      letter-spacing: 0;
    }

    /* The pick shows by the thick border and shadow; no room for the arrow. */
    .name :global(.pick) {
      display: none;
    }

    .label {
      padding-left: 0;
    }
  }
</style>
