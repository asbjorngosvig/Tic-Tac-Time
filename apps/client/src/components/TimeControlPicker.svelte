<script lang="ts">
  import {
    TIME_CONTROLS,
    TIME_CONTROL_IDS,
    describeIncrements,
    timeControlLabel,
    type TimeControlId,
  } from '@ttt/shared';
  import OptionPicker from './OptionPicker.svelte';

  let { value = $bindable() }: { value: TimeControlId } = $props();

  const options = TIME_CONTROL_IDS.map((id) => {
    const tc = TIME_CONTROLS[id];
    return {
      id,
      name: tc.name,
      label: timeControlLabel(tc),
      title: `${tc.initialMs / 1000} s each, ${describeIncrements(tc)}`,
    };
  });
</script>

<OptionPicker legend="Time control" {options} bind:value />
