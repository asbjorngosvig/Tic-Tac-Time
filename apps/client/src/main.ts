import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { unlockAudio } from './lib/sound';

// Audio can only start after a user gesture.
addEventListener('pointerdown', unlockAudio, { capture: true });
addEventListener('keydown', unlockAudio, { capture: true });

const target = document.getElementById('app');
if (!target) throw new Error('#app missing');

export default mount(App, { target });
