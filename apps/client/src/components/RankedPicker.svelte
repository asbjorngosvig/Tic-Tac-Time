<script lang="ts">
  import OptionPicker from './OptionPicker.svelte';

  /** Casual or Ranked, for a game made with Create a game. */
  let { value = $bindable() }: { value: 'casual' | 'ranked' } = $props();

  const options = [
    { id: 'casual', name: 'Casual', label: 'Unrated' },
    { id: 'ranked', name: 'Ranked', label: 'Elo · account' },
  ] as const;
</script>

<OptionPicker legend="Game" {options} bind:value />
