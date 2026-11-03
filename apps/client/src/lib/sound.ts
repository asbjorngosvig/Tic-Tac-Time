/**
 * Move sounds. A short, woody "thock" like the piece-drop sound on online chess sites,
 * synthesised with Web Audio so no third-party assets are bundled. Drop your own file at
 * `public/sounds/move.mp3` (and optionally `capture.mp3`) to use it instead.
 */

type SoundName = 'move' | 'capture' | 'end';

let ctx: AudioContext | null = null;
const samples = new Map<SoundName, AudioBuffer | null>();
let muted = false;

try {
  muted = localStorage.getItem('ttt.muted') === '1';
} catch {
  /* ignore */
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem('ttt.muted', value ? '1' : '0');
  } catch {
    /* ignore */
  }
}

function audio(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  ctx ??= new AudioContext();
  return ctx;
}

/** Browsers only allow audio after a user gesture; call this from any click handler. */
export function unlockAudio(): void {
  const c = audio();
  if (c && c.state === 'suspended') void c.resume();
  if (c && samples.size === 0) void loadSamples(c);
}

async function loadSamples(c: AudioContext): Promise<void> {
  for (const name of ['move', 'capture'] as const) {
    samples.set(name, null);
    try {
      const res = await fetch(`/sounds/${name}.mp3`);
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || type.includes('html')) continue;
      samples.set(name, await c.decodeAudioData(await res.arrayBuffer()));
    } catch {
      /* fall back to synthesis */
    }
  }
}

function playBuffer(c: AudioContext, buffer: AudioBuffer): void {
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.connect(c.destination);
  src.start();
}

/** Wood knock: a filtered noise burst for the click plus a fast-decaying low body tone. */
function synthKnock(c: AudioContext, pitch: number, gain: number): void {
  const t = c.currentTime + 0.005;
  const out = c.createGain();
  out.gain.value = gain;
  out.connect(c.destination);

  const len = Math.floor(c.sampleRate * 0.03);
  const noise = c.createBuffer(1, len, c.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const click = c.createBufferSource();
  click.buffer = noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = pitch * 6;
  bp.Q.value = 1.2;
  const clickGain = c.createGain();
  clickGain.gain.value = 0.9;
  click.connect(bp).connect(clickGain).connect(out);
  click.start(t);

  const body = c.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(pitch * 1.4, t);
  body.frequency.exponentialRampToValueAtTime(pitch, t + 0.04);
  const bodyGain = c.createGain();
  bodyGain.gain.setValueAtTime(0.0001, t);
  bodyGain.gain.exponentialRampToValueAtTime(0.7, t + 0.004);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  body.connect(bodyGain).connect(out);
  body.start(t);
  body.stop(t + 0.15);
}

function synthEnd(c: AudioContext): void {
  const t = c.currentTime + 0.01;
  [523.25, 659.25].forEach((f, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + i * 0.12);
    g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.12 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.35);
    o.connect(g).connect(c.destination);
    o.start(t + i * 0.12);
    o.stop(t + i * 0.12 + 0.4);
  });
}

export function play(name: SoundName): void {
  if (muted) return;
  const c = audio();
  if (!c || c.state !== 'running') return;
  const sample = samples.get(name) ?? (name === 'capture' ? samples.get('move') : null);
  if (sample) return playBuffer(c, sample);
  if (name === 'move') synthKnock(c, 190, 0.9);
  else if (name === 'capture') {
    synthKnock(c, 150, 1);
    setTimeout(() => synthKnock(c, 210, 0.45), 45);
  } else synthEnd(c);
}
