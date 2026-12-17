// Assembles `release/`: a folder you can copy to any machine with Node ≥ 22.13 and start with
// `node app.js`. No `npm install` / `node_modules` needed. Run via `pnpm release` (which builds
// first). See DEPLOY.md.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (p) => `${root}${p}`;
const out = at('release');

const serverBundle = at('apps/server/dist/index.js');
const adminBundle = at('apps/server/dist/admin.js');
const clientDist = at('apps/client/dist');
for (const p of [serverBundle, adminBundle, clientDist]) {
  if (!existsSync(p))
    throw new Error(`Missing ${p}: run \`pnpm build\` first (or use \`pnpm release\`).`);
}
const { version } = JSON.parse(readFileSync(at('apps/server/package.json'), 'utf8'));

rmSync(out, { recursive: true, force: true });
mkdirSync(out);

// The real server: an ES module with every npm dependency bundled in.
cpSync(serverBundle, `${out}/server.mjs`);
// The admin tool for registered names (`node admin.mjs help`), also self-contained.
cpSync(adminBundle, `${out}/admin.mjs`);
// The built client; server.mjs serves `public/` next to itself (STATIC_DIR overrides it).
cpSync(clientDist, `${out}/public`, { recursive: true });

// `app.js` is Passenger's default startup file. It's CommonJS on purpose: Passenger loads the
// startup file with `require()`, which works on every Passenger version, and the dynamic import
// then loads the ES-module server.
writeFileSync(
  `${out}/app.js`,
  `// Tic Tac Time startup file (Passenger's default name). Starts server.mjs.
import('./server.mjs').catch((err) => {
  console.error('Tic Tac Time failed to start:', err);
  process.exit(1);
});
`,
);

writeFileSync(
  `${out}/package.json`,
  `${JSON.stringify(
    {
      name: 'tic-tac-time',
      version,
      private: true,
      description: 'Tic Tac Time production build. Start with `node app.js`. No install step.',
      main: 'app.js',
      engines: { node: '>=22.13' },
      scripts: { start: 'node app.js' },
    },
    null,
    2,
  )}\n`,
);

writeFileSync(
  `${out}/README.txt`,
  `Tic Tac Time ${version} — production build
==========================================

Start:     node app.js         (needs Node.js 22.13 or newer; nothing to install)
Health:    GET /healthz  ->  "ok"

Files
  app.js        startup file (Passenger's default name); it loads server.mjs
  server.mjs    the server, with all its dependencies bundled in
  admin.mjs     admin tool for registered names: node admin.mjs help
  public/       the game's web page (HTML, JS, CSS, fonts, sounds)
  package.json  name, Node version, "npm start"

Environment variables (all optional)
  PORT          port to listen on (default 3000; Passenger sets this itself)
  HOST          address to bind (default 0.0.0.0)
  STATIC_DIR    serve the web page from another folder (default: public/ next to server.mjs)
  TTT_DB_PATH   SQLite file for accounts and ratings (default: ttt-data/ttt.sqlite in the
                home directory). Keep it OUTSIDE this folder, so uploading a new release
                never overwrites it. Back it up by copying the file.
  TRUST_PROXY   behind a reverse proxy (Passenger, nginx, Caddy, Railway): set to 1 (or the
                number of proxies), so rate limits see each player's IP from X-Forwarded-For
                instead of the proxy's. Leave unset when clients connect directly.
  TTT_MAX_ROOMS most rooms at once (default 5000); creating more answers "server is full".

Moderating names
  node admin.mjs list [prefix] | rename <old> <new> | delete <name> --yes | block <word>
  Uses TTT_DB_PATH like the server (set the same value). Safe while the server runs.

Rules for hosting
  * Run exactly ONE instance. Games live in the server's memory.
  * WebSockets are preferred; if the host blocks them, the game falls back to HTTP long-polling.

Full guide: DEPLOY.md in the source repository.
`,
);

const kb = (p) => `${(statSync(p).size / 1024).toFixed(0)} KB`;
console.log(`release/ ready (v${version}): server.mjs ${kb(`${out}/server.mjs`)} + public/`);
