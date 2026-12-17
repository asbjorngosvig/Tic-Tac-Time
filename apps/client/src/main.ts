import { mount } from 'svelte';
import App from './App.svelte';
// Fonts are bundled (fontsource, SIL OFL; licences in public/fonts/) so no visitor data goes to
// Google Fonts. Same faces and font-display: swap as the old Google Fonts link.
import '@fontsource/silkscreen/400.css';
import '@fontsource/silkscreen/700.css';
import '@fontsource/vt323/400.css';
import './app.css';
import { unlockAudio } from './lib/sound';

// Audio can only start after a user gesture.
addEventListener('pointerdown', unlockAudio, { capture: true });
addEventListener('keydown', unlockAudio, { capture: true });

const target = document.getElementById('app');
if (!target) throw new Error('#app missing');

export default mount(App, { target });
