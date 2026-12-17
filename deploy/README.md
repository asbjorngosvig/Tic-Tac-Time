# Deploy kit: Tic Tac Time on a VPS

For a small Ubuntu 24.04 or Debian 13 VPS (e.g. netcup VPS nano: 2 vCores, 2 GB RAM) that can later host
**several websites**. Caddy is the one HTTPS front door for all of them; each site is its own
container (or a static folder). Background on the app itself: [DEPLOY.md](../DEPLOY.md).

| File                             | What it does                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `bootstrap.sh`                   | once, as root: user `deploy`, firewall, security updates, fail2ban, Docker, swap, timezone, then SSH hardening              |
| `compose.yml`                    | Caddy (ports 80/443) + the game (no published port, `/data` volume, 384 MB limit, `TRUST_PROXY=1`)                          |
| `caddy/Caddyfile`                | the game's site block (compression, HSTS) and commented examples for more sites                                             |
| `caddy/sites/`                   | your extra sites, one `*.caddy` file each (not tracked by git)                                                              |
| `.env.example`                   | copy to `.env`: `TTT_DOMAIN`, `ACME_EMAIL` (and optionally `TTT_IMAGE`)                                                     |
| `update.sh`                      | git pull → rebuild (or pull) the game → restart only the game → check `/healthz` through Caddy → prune old images           |
| `install-cron.sh`                | daily 04:00 database backup, weekly `docker system prune`                                                                   |
| `../.github/workflows/image.yml` | optional: builds the image on GitHub after CI passes on `main` and pushes it to `ghcr.io`, so the VPS doesn't have to build |

Placeholders below: `<ip>` is the server's IPv4 address, `<domain>` the game's domain (the
value of `TTT_DOMAIN`).

## Going live

**0. On your own computer**, have an SSH key (`ssh-keygen -t ed25519` if you have none). The
public half is `~/.ssh/id_ed25519.pub`.

**1. Bootstrap the server as root** (once; safe to run again). Copy the script up and run it
with your public key:

```bash
scp deploy/bootstrap.sh root@<ip>:/root/bootstrap.sh
ssh root@<ip> "bash /root/bootstrap.sh '$(cat ~/.ssh/id_ed25519.pub)'"
```

(If root already logs in with your key, `ssh root@<ip> bash /root/bootstrap.sh` reuses root's
`authorized_keys`.) It ends by turning off root login and password logins, but only after it
has checked that `deploy` has a valid key and passwordless sudo.

**2. Check the new login before closing the root session:**

```bash
ssh deploy@<ip> 'sudo -n true && docker ps && echo ok'
```

**3. DNS.** At the domain registrar, create an `A` record for `<domain>` → the server's IPv4
address, and an `AAAA` record → its IPv6 address. Check that the server really has that IPv6
address first (`ip -6 addr show scope global`; some netcup images need it configured): a wrong
`AAAA` record breaks HTTPS for IPv6 visitors, and no `AAAA` record is fine. Wait until
`dig +short <domain>` (and `dig +short AAAA <domain>`) answer with the server's addresses.
Doing this before step 5 lets Caddy get the certificate at its first start.

**4. Clone and configure** (as `deploy`):

```bash
ssh deploy@<ip>
git clone https://github.com/asbjorngosvig/Tic-Tac-Time.git ~/tictactime
cd ~/tictactime/deploy
cp .env.example .env
nano .env        # TTT_DOMAIN=<domain>, ACME_EMAIL=<your email>
```

**5. Start** (the first build takes a few minutes; the swapfile covers the memory):

```bash
docker compose up -d --build
docker compose ps                 # game: "healthy" after ~10 s
docker compose logs caddy | grep -i certificate   # "certificate obtained successfully"
```

**6. Check HTTPS:**

```bash
curl https://<domain>/healthz     # → ok (from anywhere)
curl -I http://<domain>/          # → 308 redirect to https
```

Then open `https://<domain>` in a browser, create a game, and check DevTools → Network → WS
shows a `socket.io` connection with status 101 (WebSockets go through Caddy with no extra
settings).

**7. Backups and cleanup jobs:**

```bash
sudo bash ~/tictactime/deploy/install-cron.sh
docker compose exec -T game node backup.mjs       # one backup now, to see it works
```

Then work through the [launch checklist](../DEPLOY.md#launch-checklist).

### Checking that the game sees real visitor addresses

The game limits abuse per visitor IP, read from `X-Forwarded-For` (set by Caddy). IPv6 is on
for Caddy's Docker network so that IPv6 visitors keep their own address. To check, while
someone is connected over IPv6 (e.g. a phone on mobile data) run
`docker compose exec caddy netstat -tn | grep ':443 '`: the remote addresses should be real
public addresses, not `172.x.x.x` (Docker's bridge). If they are all `172.x`, every visitor
shares one rate-limit budget: report it rather than raising the limits.

## Updating

```bash
~/tictactime/deploy/update.sh
```

It pulls `main`, rebuilds the game image (or pulls it, see below), replaces only the game
container, waits for its health check, reloads Caddy, checks `https://<domain>/healthz` through
Caddy and removes old images. **Restarting the game ends running games** (they live in memory),
so update when nobody is playing. `update.sh --no-pull` does the same without `git pull` (e.g.
after editing `.env`).

- **Caddy itself:** `docker compose pull caddy && docker compose up -d caddy` (briefly drops
  all connections; players reconnect automatically).
- **Ubuntu / Debian:** security updates install themselves (no automatic reboot). After a
  kernel update (Ubuntu: `/var/run/reboot-required` exists; Debian: `uname -r` is older than
  the newest `linux-image-*` in `dpkg -l`), `sudo reboot` at a quiet moment; the containers start
  again by themselves. Docker's own packages update with `sudo apt update && sudo apt upgrade`.

### Prebuilt images (optional, saves the VPS from building)

`.github/workflows/image.yml` builds the image on GitHub after CI passes on `main` and pushes
`ghcr.io/asbjorngosvig/tic-tac-time:main` (plus a `:sha-…` tag per commit). It uses only the
built-in `GITHUB_TOKEN`. To switch the server over:

1. After the first run, make the package public: GitHub → your profile → **Packages** →
   `tic-tac-time` → **Package settings** → **Change visibility** → Public. (Or keep it private
   and `docker login ghcr.io` on the server with a read-only token.)
2. In `deploy/.env`: `TTT_IMAGE=ghcr.io/asbjorngosvig/tic-tac-time:main`
3. `deploy/update.sh` now pulls instead of building. Wait for the Image workflow to finish
   after a push before updating. To roll back, set `TTT_IMAGE` to an older `:sha-…` tag and run
   `update.sh --no-pull`.

## Adding another website

Every site gets its own block in its own file in `deploy/caddy/sites/` (git ignores that
folder, so `git pull` never conflicts with it; keep a copy elsewhere too). Point the new
domain's DNS at the server, then:

**A static site** (files in a folder):

```bash
mkdir -p /srv/sites/blog        # put index.html etc. here (owned by deploy)
cat > ~/tictactime/deploy/caddy/sites/blog.caddy <<'EOF'
blog.example.dk {
	import common
	root * /srv/sites/blog
	file_server
}
EOF
cd ~/tictactime/deploy
docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

**Another container** (its own folder and compose project, e.g. `~/shop/compose.yml`). It joins
the shared `web` network so Caddy can reach it by service name; publish no ports:

```yaml
services:
  shop:
    image: example/shop:latest
    restart: unless-stopped
    networks: [web, default] # default: only if it needs the internet (APIs, mail…)
    mem_limit: 256m
    logging:
      driver: json-file
      options: { max-size: 10m, max-file: '3' }
networks:
  web:
    external: true
```

Then `docker compose up -d` in that folder, add `caddy/sites/shop.caddy` with
`reverse_proxy shop:8080` (see the examples at the end of `caddy/Caddyfile`), and validate +
reload as above. `import common` gives it compression and HSTS. The `web` network belongs to
this project (`ttt`), so start this one first.

Memory: the VPS has 2 GB. The game is capped at 384 MB and Caddy at 256 MB; give every new
container a `mem_limit` too.

## Backups and restoring

`install-cron.sh` runs `node backup.mjs` in the game container at 04:00: a consistent copy of
the database in `/data/backups` (the `ttt-data` volume), the newest 14 kept. Log:
`~/logs/ttt-backup.log`. These copies are on the same disk; now and then take one home:

```bash
# on the server
cd ~/tictactime/deploy && rm -rf ~/backup-copy && docker compose cp game:/data/backups ~/backup-copy
# on your computer
scp -r deploy@<ip>:backup-copy ./ttt-backups
```

**Restore** (accounts and ratings go back to the backup's moment):

```bash
cd ~/tictactime/deploy
docker compose exec game ls /data/backups              # pick a file
docker compose stop game
docker compose run --rm --no-deps --entrypoint sh game -c \
  'cp /data/backups/ttt-2026-12-17T03-00-00Z.sqlite /data/ttt.sqlite && rm -f /data/ttt.sqlite-wal /data/ttt.sqlite-shm'
docker compose start game
docker compose ps                                       # healthy again
```

(`compose run` uses the game image, which runs as the `node` user, so the file keeps the right
owner.) To restore a copy from your computer, `scp` it to the server first and
`docker compose cp ttt-….sqlite game:/data/backups/` before the steps above.

## Everyday commands

Run from `~/tictactime/deploy`:

```bash
docker compose ps                    # status and health
docker compose logs -f game          # game log (startup line shows TRUST_PROXY is on)
docker compose logs -f caddy         # certificates, proxy errors
docker compose exec game node admin.mjs list     # moderation, see DEPLOY.md
docker compose restart game          # ends running games
docker stats --no-stream             # memory per container
```

## Notes

- **Exactly one game container.** Never `--scale game=2`.
- **Firewall:** ufw allows 22, 80, 443 (tcp) and 443/udp. Docker bypasses ufw for published
  ports, which is why only Caddy publishes any. Don't add `ports:` to other containers.
- **Volumes:** `ttt-data` (database + backups) and `caddy-data` (certificates). The weekly
  prune never touches volumes; never add `--volumes`, and don't run `docker compose down -v`.
- **`TRUST_PROXY=1`** is right as long as Caddy is the only proxy. See "Behind Cloudflare"
  below before putting a CDN in front.
- **Images are amd64 only** (`linux/amd64` in `image.yml`), which fits the netcup VPS nano
  (x86). On an ARM server, build on the server (leave `TTT_IMAGE` empty) or add `linux/arm64`
  plus `docker/setup-qemu-action` to the workflow.
- **Let's Encrypt limits:** repeated failed attempts (DNS not pointing here yet) can be rate
  limited for an hour. Fix DNS first, then `docker compose restart caddy`.

### Behind Cloudflare (proxied, orange cloud)

By default Caddy **replaces** `X-Forwarded-For` with the address that connected to it. Behind
Cloudflare that is a Cloudflare server, so every player would share Cloudflare's addresses.
Just setting `TRUST_PROXY=2` does not fix that. Do both:

1. Make Caddy trust Cloudflare, so it **appends** to Cloudflare's `X-Forwarded-For` instead of
   replacing it. In the global options block at the top of `caddy/Caddyfile`:

   ```
   {
   	email {$ACME_EMAIL}
   	servers {
   		trusted_proxies static <every range from https://www.cloudflare.com/ips-v4 and /ips-v6>
   	}
   }
   ```

   (Or build Caddy with the `caddy-cloudflare-ip` module and use `trusted_proxies cloudflare`,
   which keeps the list current. A static list must be updated when Cloudflare changes it.)

2. Set `TRUST_PROXY: '2'` in `compose.yml`, then reload Caddy and run `update.sh --no-pull`.

Visitors who skip Cloudflare and connect straight to the server's IP are not spoofable: Caddy
doesn't trust them, so it replaces their header with their real address, and the game takes
the leftmost entry when there are fewer than 2. Allow 80/443 only from Cloudflare's ranges if
you want all traffic to go through Cloudflare.
