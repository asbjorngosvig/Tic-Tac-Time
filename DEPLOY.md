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
| `backup.mjs`   | backs up the database (see "Backups")                              |
| `package.json` | name, required Node version (≥ 22.13), `npm start` = `node app.js` |
| `README.txt`   | a short version of this page                                       |

Start it anywhere with `node app.js`. It uses about **55–60 MB of memory** when idle. Logins
briefly add up to **2 × 64 MiB** (password hashing; at most two run at once, the rest queue),
so the peak is about **190 MB**: a 384 MB limit still leaves room. Don't go below 256 MB.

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
  elsewhere (Docker uses `/data/ttt.sqlite` on a volume). Back it up with `backup.mjs`; see
  "Backups" below.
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

More optional environment variables, besides the ones in the table above:

- **`TRUST_PROXY`**: behind a reverse proxy (Passenger, nginx, Caddy, Railway, Cloudflare),
  **set it to exactly the number of proxies in front of the app**: usually `1`, or `2` for two
  in a row (e.g. Cloudflare in front of nginx). The server then reads each player's IP from
  `X-Forwarded-For`. **More than the real number makes the IP spoofable** (the server would
  believe an address the player wrote into the header); fewer makes players share the proxy's
  IP. Leave it unset when players connect straight to Node.
- **`TTT_MAX_ROOMS`**: most rooms at once (default `5000`). Past it, "Create a game" answers
  "the server is full" until old rooms expire. Quick-match pairings still get their room.
- **`TTT_BOTS`**: ladder bots in quick match, **on by default**. A player who waits 15 s in a
  queue with nobody to play gets a bot (a registered account the server plays itself; see the
  README, "Ladder bots"). Set `TTT_BOTS=0` to turn them off; any value other than `0` or `1`
  stops the server at startup. The startup log says `Ladder bots: 8 …` or `Ladder bots: off`.
  Bots cost almost nothing (a few timers per game, no extra process or socket).
- **`TTT_LOADTEST=1`**: load-test mode, for a load test only and **never left on**: see
  [Load testing](#load-testing).

Why `TRUST_PROXY` matters: the server limits abuse **per IP address**. Without it, behind a
proxy every player has the proxy's address and shares one budget, so one busy player could lock
everyone out. Check the startup log: it prints `Client IPs: X-Forwarded-For, 1 trusted proxy
hop(s)` when it's on.

The limits (per IP unless noted; over a limit the client shows "wait and try again"):

IPv6 addresses are limited per /64 (the block one home or server usually gets), so rotating
addresses inside it doesn't help.

| What                          | Limit                   |
| ----------------------------- | ----------------------- |
| Wrong passwords, per name     | 5 a minute              |
| Wrong passwords, per IP       | 20 a minute (all names) |
| Create a game (`room:create`) | 10 a minute             |
| Pick a name (`name:set`)      | 10 a minute             |
| Add a password (register)     | 3 an hour               |
| Find opponent (`queue:join`)  | 30 a minute             |

Passwords are hashed with scrypt (N = 2^16, r = 8, p = 1: about a quarter of a second and
64 MiB of memory per login on a modest PC). At most two hashes run at once in the whole server
(the rest wait their turn), and each login attempt counts against the limits before it is
hashed, so a flood of logins queues instead of piling up memory. The cost is stored with each
hash, so it can be raised later; older hashes are upgraded on the next successful login.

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
browsers are logged out, and its rated games are erased: opponents keep their ratings, but their
game, win and loss counts are recounted without those games. `block` also prints the registered names that already contain the word,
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

**Restart on crash:** Passenger starts the app again on the next request after it exits, so
there is nothing to set up.

### 6. Updating later

Run `pnpm release` again, upload the new files over the old ones (the data folder is
elsewhere, so it's untouched), and restart.

### Domain + HTTPS

Point the domain (or a subdomain) at the hosting account in the host's DNS settings, then turn
on the free **Let's Encrypt** certificate in the control panel. The game page connects back to
the same address, so nothing in the app needs changing.

---

## B. A small VPS with Docker (e.g. Hetzner, netcup)

**Ready-made kit: [deploy/README.md](deploy/README.md).** Scripts and a compose file for a
fresh Ubuntu 24.04 or Debian 13 VPS: a bootstrap script (deploy user, firewall, security updates, fail2ban,
Docker, swap, SSH hardening), Caddy as a shared HTTPS reverse proxy for this and any later
websites, an update script, daily backups by cron, and an optional workflow that builds the
image on GitHub. The manual steps below show the same idea by hand.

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

**Restart on crash:** `--restart unless-stopped` (above) restarts the container after a crash
and after the VPS reboots.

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

**Restart on crash:** Railway restarts a crashed service automatically (its restart policy,
"On Failure" by default).

---

## Backups

`backup.mjs` (in `release/`; `pnpm backup` in the repository) makes a consistent copy of the
database, safe while the server is running, as a dated file such as
`ttt-2026-12-17T04-00-00Z.sqlite`, and keeps the newest 14. It reads the same `TTT_DB_PATH` as
the server; `TTT_BACKUP_DIR` (default `~/ttt-backups`) and `TTT_BACKUP_KEEP` (default 14) are
optional.

**Shared host or VPS without Docker:** add a daily cron job (control panel → Cron Jobs, or
`crontab -e` over SSH). Use the full path to `node` (`which node` over SSH, or the one the
Node.js panel shows), and add `TTT_DB_PATH=…` in front if you changed it:

```cron
0 4 * * * cd ~/tictactime && /path/to/node backup.mjs >> ~/ttt-backups.log 2>&1
```

**Docker:** the image sets `TTT_BACKUP_DIR=/data/backups`, on the same volume. On the VPS:

```cron
0 4 * * * docker exec ttt node backup.mjs >> ~/ttt-backups.log 2>&1
```

Copies on the same disk protect against mistakes and bad updates, not against losing the
server: now and then download a copy (SFTP, or `docker cp ttt:/data/backups ~/`).

**Railway:** use the volume's backups in the Railway dashboard, or run `node backup.mjs` from
the service's shell.

**Restore:** stop the server, copy the backup over the database file, delete
`ttt.sqlite-wal` and `ttt.sqlite-shm` next to it if they exist, start the server.

```bash
# shared host / VPS (stop the app first)
cp ~/ttt-backups/ttt-2026-12-17T04-00-00Z.sqlite ~/ttt-data/ttt.sqlite
rm -f ~/ttt-data/ttt.sqlite-wal ~/ttt-data/ttt.sqlite-shm

# Docker (--user 1000:1000 is the image's `node` user, so the file isn't left owned by root)
docker stop ttt
docker run --rm --user 1000:1000 -v ttt-data:/data alpine sh -c \
  'cp /data/backups/ttt-2026-12-17T04-00-00Z.sqlite /data/ttt.sqlite && rm -f /data/ttt.sqlite-wal /data/ttt.sqlite-shm'
docker start ttt
```

---

## Load testing

`scripts/loadtest.mjs` (`pnpm loadtest`) plays real games against a server: pairs of simulated
players create a link room, both join, play random legal moves (empty cells only, the 3-piece
limit applies) after a think time, and rematch until the time is up. It reports how long a
`game:move` takes to be answered, how long the opponent waits for the new board, errors by code,
games completed and connected sockets, plus the server's memory, CPU and event-loop delay.

**1. Turn on load-test mode on the server, for the test only.** Every simulated player comes
from your one IP, so the per-IP limits (10 rooms and 10 names a minute) would stop the test after
about ten games. `TTT_LOADTEST=1` lifts the per-IP limits on rooms, names, registrations and
queue joins (login limits stay) and serves process numbers at `/loadtest-stats` (memory, CPU,
event-loop delay, rooms, sockets; no names, tokens or IPs). The server prints a loud warning at
startup and every 10 minutes while it is on. With Docker, add `TTT_LOADTEST=1` to the
container's environment (`-e TTT_LOADTEST=1`, or `environment:` in a compose file) and restart
it. Do it when nobody is playing: the test shares the CPU with real players.

**2. Run it from your PC** (a checkout with `pnpm install` done), against the public address so
Caddy and HTTPS are part of the test:

```bash
pnpm loadtest --url https://play.example.dk --games 50 --ramp 10 --duration 60
pnpm loadtest --url https://play.example.dk --games 200 --ramp 20 --duration 60
pnpm loadtest --url https://play.example.dk --games 500 --ramp 30 --duration 60
pnpm loadtest --help        # --move-delay/--spread (think time), --time-control, --polling, --json
```

Step up the games until a number in the list below goes bad. `--move-delay 1000` (the default,
± 600 ms) is a fast player; real games are slower, so the same server carries more real games
than simulated ones. Leave `--polling` off unless you want to measure the long-polling start
browsers use before switching to WebSocket. While it runs, `docker stats` on the VPS shows the
container's CPU and memory too, and `top` shows Caddy's share. Nothing is written to the
database (the simulated names are never registered), and the rooms disappear a minute after the
test.

**3. Turn load-test mode off again:** remove `TTT_LOADTEST`, restart the container, and check
that the startup log no longer shows the `TTT_LOADTEST=1` warning and that
`https://play.example.dk/loadtest-stats` is a 404 page (the site's "not found" page, not numbers).

**What to look for:**

| Number                        | Fine                      | Trouble                                      |
| ----------------------------- | ------------------------- | -------------------------------------------- |
| `game:move` ack p95 / p99     | ping + < 20 ms            | p99 climbing past ~100 ms above your ping    |
| Move → opponent state p95     | about the same as the ack | growing apart from the ack: broadcasts queue |
| Errors                        | none                      | `timeout`, `disconnect:*`, `SERVER_BUSY`     |
| Server CPU (100 % = one core) | < 50 %                    | near 100 %: Node runs on one core            |
| Event-loop delay p99          | < 50 ms                   | > 100 ms: every player feels it              |
| Server RSS                    | flat after the ramp       | still growing at the end of a long run       |

The times include your network round trip, so subtract your ping to the VPS. The Node process
uses one core however many the VPS has; the other one is left for Caddy and the system.
`RATE_LIMITED` errors mean load-test mode is off; `SERVER_BUSY` means `TTT_MAX_ROOMS` was
reached.

For reference, on a 6-core desktop PC (Windows, Node 22, the load generator on the same machine,
`pnpm build && pnpm start`, no proxy), standard time control:

| Games (players) | Think time    | Moves/s | Ack p50 / p95 / p99 | Server CPU (avg) | RSS start → peak |
| --------------- | ------------- | ------- | ------------------- | ---------------- | ---------------- |
| 50 (100)        | 1000 ± 600 ms | 31      | 0.7 / 1.7 / 3.5 ms  | ~1 %             | 51 → 62 MB       |
| 200 (400)       | 1000 ± 600 ms | 126     | 0.5 / 1.5 / 2.9 ms  | ~3 %             | 62 → 90 MB       |
| 200 (400)       | 150 ± 100 ms  | 334     | 0.7 / 1.7 / 3.8 ms  | ~9 %             | 92 → 96 MB       |

---

## Let Claude Code do it

If you give Claude Code SSH access to the server (an SSH key it can use, and the host name),
it can do these steps for you: upload the release, set up the data folder, restart the app and
check `/healthz`. Account sign-ups, payments and passwords stay with you.

---

## Launch checklist

- [ ] Shared host: the answers to the four questions (WebSockets, one instance, idle stop, Node
      ≥ 22.13).
- [ ] `TRUST_PROXY` set to exactly the number of proxies when the app runs behind one or more
      (Passenger, Caddy, Railway: `1`). More makes client IPs spoofable.
- [ ] The database (`TTT_DB_PATH`) is outside the deploy folder.
- [ ] Daily backups scheduled, and one restore tried.
- [ ] Contact email filled in on the privacy page: `CONTACT_EMAIL` in
      `apps/client/src/lib/site.ts`, then `pnpm release` again.
- [ ] Tested on two devices over a real network (e.g. a phone on mobile data): a game by link,
      and a rated quick match between two accounts.
- [ ] `TTT_LOADTEST` is **not** set (no warning in the startup log; `/loadtest-stats` is not
      found).
- [ ] `/healthz` watched by an uptime checker (e.g. a free UptimeRobot monitor).
