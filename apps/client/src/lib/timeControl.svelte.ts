import { DEFAULT_TIME_CONTROL, TIME_CONTROL_IDS, type TimeControlId } from '@ttt/shared';

const KEY = 'ttt.timeControl';

function load(): TimeControlId {
  try {
    const v = localStorage.getItem(KEY);
    if (v && (TIME_CONTROL_IDS as readonly string[]).includes(v)) return v as TimeControlId;
  } catch {
    /* storage blocked: use the default */
  }
  return DEFAULT_TIME_CONTROL;
}

/** The last time control the player picked, remembered in localStorage. */
class TimeControlPref {
  #value = $state<TimeControlId>(load());

  get value(): TimeControlId {
    return this.#value;
  }

  set value(v: TimeControlId) {
    this.#value = v;
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* storage blocked: remember for this page load only */
    }
  }
}

export const timeControlPref = new TimeControlPref();
