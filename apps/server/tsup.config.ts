import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  clean: true,
  // Inline the workspace package (it ships TS source); keep real npm deps external.
  noExternal: ['@ttt/shared'],
});
