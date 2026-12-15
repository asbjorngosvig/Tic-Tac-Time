import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  // node:sqlite (accounts and ratings) needs Node 22.13+.
  target: 'node22',
  // One file: release/ ships only this bundle.
  splitting: false,
  clean: true,
  // Self-contained bundle: inline every npm dependency (socket.io, sirv, zod, @ttt/shared), so a
  // deploy needs only `node` and no `node_modules`. Node built-ins (incl. `node:sqlite`) stay
  // external automatically.
  noExternal: [/.*/],
  // `ws` (inside socket.io) tries these optional native speed-ups in a try/catch; never bundle them.
  external: ['bufferutil', 'utf-8-validate'],
  // Bundled CommonJS code calls `require('http')` etc. An ESM file has no `require`, so give it one.
  banner: {
    js: "import { createRequire as __ttt_createRequire } from 'node:module';\nconst require = __ttt_createRequire(import.meta.url);",
  },
  // Replaced at build time; `pnpm dev` (tsx) falls back to 'dev'.
  env: { TTT_VERSION: pkg.version },
});
