# Deploying Tic Tac Time

Tic Tac Time runs as **one Node.js process** that serves both the web page and the game
connection (Socket.IO). You build it on your own computer into a `release/` folder that holds
everything it needs: **no `npm install` on the server**, just Node.js.

```bash
pnpm install      # once
pnpm release      # builds the client and server, then fills release/
```

`release/` contains:

| File           | What it is                                                         |
| -------------- | ------------------------------------------------------------------ |
| `app.js`       | the startup file (Passenger's default name); it loads `server.mjs` |
| `server.mjs`   | the server, with all of its npm dependencies bundled in (~1.4 MB)  |
| `public/`      | the game's web page (HTML, JS, CSS, fonts, sounds)                 |
| `package.json` | name, required Node version (≥ 22.13), `npm start` = `node app.js` |
| `README.txt`   | a short version of this page                                       |

Start it anywhere with `node app.js`. It uses about **55–60 MB of memory** when idle, so a
384 MB limit leaves plenty of room.

## Things that are true for every host

- **Exactly one instance.** Games live in the server's memory. If a host starts two copies of
  the app, two players can end up on different copies and never see each other. Always set the
  number of instances / replicas / processes to **1**.
- **WebSockets** are the fast path. If a proxy blocks them, Socket.IO falls back to HTTP
  long-polling automatically: it works but adds a little delay to every move. Long-polling
  needs no "sticky sessions" **only because there is a single instance**; with more than one
  instance it would break.
- **Settings** come from environment variables, all optional:

  | Variable      | Meaning                                                                     |
  | ------------- | --------------------------------------------------------------------------- |
  | `PORT`        | port to listen on (default 3000). Passenger and Railway set it themselves.  |
  | `HOST`        | address to bind (default `0.0.0.0`)                                         |
  | `STATIC_DIR`  | serve the web page from another folder (default: `public/` next to the app) |
  | `TTT_DB_PATH` | database file for accounts and ratings. See "Data" just below.              |

- **Data.** Accounts and ratings live in one SQLite file. By default it is
  **`~/ttt-data/ttt.sqlite`** (the `ttt-data` folder in the home directory of the user running
  the app), which is outside the folder you upload releases into, so uploading a new version
  can never overwrite or delete it. The folder and file are created on first start, and the
  startup log prints the path (`Accounts and ratings: …`). Set `TTT_DB_PATH` to put it
  elsewhere (Docker uses `/data/ttt.sqlite` on a volume). Back it up by copying the file
  (together with any `ttt.sqlite-wal` next to it, or while the app is stopped).
- **Health check:** `GET /healthz` answers `ok`. Use it to check that the app is up.
- **Logs:** on start the server prints one line with its version, port and web-page folder,
  for example `Tic Tac Time 0.1.0 listening on http://0.0.0.0:3000 (node v22.13.1, static …)`.
  Crashes are logged before the process exits, so the host can restart it.
- **Restarts lose running games** (they are in memory). Deploy when nobody is playing.

### Which Node version?

**Node 22.13 or newer** (22 or 24). Accounts and ratings use Node's built-in SQLite
(`node:sqlite`), which needs no install and no native module, so the release still has no
`node_modules`.

### Configuration

Two more optional environment variables, besides the ones in the table above:

- **`TRUST_PROXY`**: **set it to `1` behind a reverse proxy** (Passenger, nginx, Caddy,
  Railway, Cloudflare). The server then reads each player's IP from `X-Forwarded-For`. Use `2`
  if there are two proxies in a row (e.g. Cloudflare in front of nginx). Leave it unset when
  players connect straight to Node, or anyone could fake their IP.
- **`TTT_MAX_ROOMS`**: most rooms at once (default `5000`). Past it, "Create a game" answers
  "the server is full" until old rooms expire. Quick-match pairings still get their room.

Why `TRUST_PROXY` matters: the server limits abuse **per IP address**. Without it, behind a
proxy every player has the proxy's address and shares one budget, so one busy player could lock
everyone out. Check the startup log: it prints `Client IPs: X-Forwarded-For, 1 trusted proxy
hop(s)` when it's on.

The limits (per IP unless noted; over a limit the client shows "wait and try again"):

| What                          | Limit                   |
| ----------------------------- | ----------------------- |
| Wrong passwords, per name     | 5 a minute              |
| Wrong passwords, per IP       | 20 a minute (all names) |
| Create a game (`room:create`) | 10 a minute             |
| Pick a name (`name:set`)      | 10 a minute             |
| Add a password (register)     | 3 an hour               |
| Find opponent (`queue:join`)  | 30 a minute             |

Passwords are hashed with scrypt (N = 2^16, r = 8, p = 1: about a quarter of a second and
64 MiB of memory per login on a modest PC). The cost is stored with each hash, so it can be
raised later; older hashes are upgraded on the next successful login.

**Moderating names.** `admin.mjs` in the release folder (or `pnpm admin` in the repository)
works directly on the database. Run it with the same `TTT_DB_PATH` as the app (or pass
`--db <path>`):

```bash
node admin.mjs list [prefix]          # registered names
node admin.mjs rename <old> <new>     # the new name must follow the name rules
node admin.mjs delete <name> --yes    # the account, its ratings and its rated games
node admin.mjs block <word>           # refuse new names that contain <word>
node admin.mjs unblock <word>         # and: node admin.mjs blocked
```

It is safe to run **while the app is running**: the database uses SQLite's WAL mode and both
sides wait up to 5 seconds for each other's write lock instead of failing. A rename shows the
next time that player's name is looked up (e.g. when they join a game); a deleted account's
browsers are logged out. `block` also prints the registered names that already contain the word,
so you can rename or delete them. Unregistered names live only in the app's memory: `block` keeps
new ones out, and one already in use disappears when its owner leaves.

---

## A. Shared web hosting with Node.js + SSH (Passenger-style)

Many shared hosts run Node apps through **Phusion Passenger** (often shown in the control panel
as "Node.js app", "Setup Node.js App" or similar). Passenger starts your app when the first
visitor arrives and puts it behind the host's web server.

### 1. Ask the host these four questions first

1. **Are WebSockets supported** for Node.js apps (through Passenger / the proxy)?
   _If not, the game still works over long-polling, just a bit slower._
2. **Can the app be limited to exactly one process/instance?** (Passenger settings such as
   `passenger_max_pool_size 1` / `PassengerMaxInstancesPerApp 1`, or a field in the panel.)
   _This one is required. Without it, players can be split across copies._
3. **Is the app stopped when idle**, and after how long? (Passenger's `pool_idle_time`.)
   _An open game keeps a connection open, so games in progress aren't cut off, but a game
   link waiting for a friend could be lost if nobody is connected. Ask whether it can be
   turned off or set long._
4. **Which Node.js versions can I choose?** Needs **≥ 22.13**.

### 2. Create the Node.js app in the control panel

- **Application root:** a folder in your home directory, e.g. `~/tictactime`.
- **Startup file:** `app.js` (the default; that's the file in `release/`).
- **Node.js version:** the newest offered (22 or later).
- **Environment variables:** none needed: the database goes to `~/ttt-data/ttt.sqlite`. (Set
  `TTT_DB_PATH` only to put it somewhere else.) Leave `PORT` alone: Passenger handles the port
  itself.
- **Domain / URL:** the (sub)domain the game should live on, e.g. `play.example.dk`.

### 3. Upload the release

On your own computer, run `pnpm release`. Then copy the **contents** of `release/` into the
application root, using either:

- **SFTP** (FileZilla, WinSCP): connect with your SSH login and drag the files over, or
- **the command line:**

  ```bash
  scp -r release/* <user>@<host>:~/tictactime/
  ```

There is no install step. (Alternative, if the server has git and pnpm: clone the repository on
the server, run `pnpm install && pnpm release` there, and point the application root at the
`release/` folder; then `git pull && pnpm release` updates it.)

### 4. The data folder (outside the app folder)

The app creates `~/ttt-data/` on its first start. If you set `TTT_DB_PATH` elsewhere, make sure
the app's user can write to that folder.

### 5. Restart and check

- Restart with the control panel's **Restart** button, or over SSH:
  `mkdir -p ~/tictactime/tmp && touch ~/tictactime/tmp/restart.txt` (Passenger restarts the app
  on the next request).
- Open `https://<your-domain>/healthz`: it should say `ok`. Then open the domain itself and
  create a game.
- Check that WebSockets work: in the browser's developer tools (F12 → Network → filter "WS")
  you should see a `socket.io` connection with status 101. If you only see repeated
  `socket.io/?EIO=4&transport=polling` requests, the host is blocking WebSockets: the game
  still works, but ask the host to enable them.
- Logs: the panel usually has a log view; otherwise ask the host where Passenger writes the
  app's output.

### 6. Updating later

Run `pnpm release` again, upload the new files over the old ones (the data folder is
elsewhere, so it's untouched), and restart.

### Domain + HTTPS

Point the domain (or a subdomain) at the hosting account in the host's DNS settings, then turn
on the free **Let's Encrypt** certificate in the control panel. The game page connects back to
the same address, so nothing in the app needs changing.

---

## B. A small VPS with Docker (e.g. Hetzner)

A VPS is a small Linux server of your own (a few euros a month). The repository's `Dockerfile`
builds the game and runs `release/` on `node:22-alpine` as a non-root user, with a health check
and a `/data` volume for the database.

```bash
# on the VPS (Ubuntu), once:
curl -fsSL https://get.docker.com | sh
git clone <your repository URL> tictactime && cd tictactime

# build and run (again after every `git pull`):
docker build -t tic-tac-time .
docker rm -f ttt 2>/dev/null
docker run -d --name ttt --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v ttt-data:/data tic-tac-time

curl http://127.0.0.1:3000/healthz     # → ok
docker logs ttt                        # startup line, errors
```

Run only **one** container. The `ttt-data` volume keeps the database when the container is
replaced. `docker stop` sends SIGTERM, and the server shuts down cleanly.

**Domain + HTTPS:** point an `A` record for your domain at the VPS's IP, install
[Caddy](https://caddyserver.com/docs/install) and put this in `/etc/caddy/Caddyfile`:

```
play.example.dk {
    reverse_proxy 127.0.0.1:3000
}
```

`sudo systemctl reload caddy`: Caddy gets the HTTPS certificate by itself and passes
WebSockets through without extra settings.

---

## C. Railway

1. Push the repository to GitHub, then in Railway: **New Project → Deploy from GitHub repo**.
   Railway finds the `Dockerfile` and builds it. It sets `PORT` itself.
2. In the service's **Settings**: keep **Replicas = 1**, turn **off** "App Sleeping"/serverless
   (sleeping would end running games), and set the healthcheck path to `/healthz`.
3. **Add a volume** mounted at `/data` (the image already sets `TTT_DB_PATH=/data/ttt.sqlite`).
   Railway volumes are owned by root, while the image runs as the unprivileged `node` user, so
   the database couldn't be written. Under **Variables** add `RAILWAY_RUN_UID=0` (Railway's
   documented setting for this) so the app can write to the volume.
4. **Networking → Generate Domain** for a `*.up.railway.app` address with HTTPS.

**Domain + HTTPS:** under Networking → Custom Domain, add your domain and create the `CNAME`
record Railway shows at your DNS provider. Railway issues the certificate automatically.

---

## Let Claude Code do it

If you give Claude Code SSH access to the server (an SSH key it can use, and the host name),
it can do these steps for you: upload the release, set up the data folder, restart the app and
check `/healthz`. Account sign-ups, payments and passwords stay with you.
