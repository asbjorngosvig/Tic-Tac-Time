#!/usr/bin/env bash
# Update Tic Tac Time on the VPS (run as the deploy user, from anywhere):
#   deploy/update.sh             git pull, rebuild/pull the game, restart it, check /healthz
#   deploy/update.sh --no-pull   same, without git pull (e.g. after editing deploy/.env)
#
# Only the game container is replaced; Caddy keeps running (it is reloaded, which leaves open
# WebSockets alone). Restarting the game ENDS RUNNING GAMES (they live in memory): update when
# nobody is playing.
#
# The game image is built here from the Dockerfile, unless deploy/.env sets TTT_IMAGE to a
# registry image (e.g. ghcr.io/asbjorngosvig/tic-tac-time:main), which is pulled instead.

set -euo pipefail

pull=1
for arg in "$@"; do
  case "$arg" in
    --no-pull) pull=0 ;;
    -h | --help)
      sed -n '2,11p' "$0"
      exit 0
      ;;
    *)
      echo "unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die() {
  printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2
  exit 1
}

deploy_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$deploy_dir"
[ -f .env ] || die "deploy/.env is missing: cp .env.example .env and fill it in"
if [ "$(id -u)" -eq 0 ]; then
  echo "note: running as root; files git pulls will be owned by root. Prefer the deploy user."
fi

# Read KEY=value from .env without executing it (compose's own parser reads it for compose).
env_get() {
  local line
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" .env | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%%[[:space:]]#*}" # inline comment ( # ...)
  line="${line#"${line%%[![:space:]]*}"}" # leading whitespace
  line="${line%"${line##*[![:space:]]}"}" # trailing whitespace
  line="${line%\"}"
  line="${line#\"}"
  line="${line%\'}"
  line="${line#\'}"
  printf '%s' "$line"
}
domain="$(env_get TTT_DOMAIN)"
image="$(env_get TTT_IMAGE)"
[ -n "$domain" ] || die "TTT_DOMAIN is empty in deploy/.env"

if [ "$pull" -eq 1 ]; then
  step "git pull"
  before="$(git -C .. rev-parse --short HEAD)"
  git -C .. pull --ff-only
  after="$(git -C .. rev-parse --short HEAD)"
  echo "$before → $after"
fi

if [[ "$image" == */* ]]; then
  step "Pulling $image"
  docker compose pull game
else
  step "Building the game image (a few minutes on a small VPS)"
  docker compose build --pull game
fi

step "Restarting the game"
docker compose up -d --no-deps game
# Starts Caddy if it isn't running; recreates it only if its compose settings changed.
docker compose up -d caddy

step "Waiting for the game's health check"
cid="$(docker compose ps -q game)"
[ -n "$cid" ] || die "the game container is not running: docker compose logs game"
status=""
for _ in $(seq 1 60); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid")"
  [ "$status" = "healthy" ] && break
  [ "$status" = "unhealthy" ] && break
  sleep 2
done
[ "$status" = "healthy" ] || die "game is '$status' after 2 minutes: docker compose logs game"
echo "game: healthy"

step "Reloading Caddy (applies Caddyfile changes; no-op otherwise)"
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile

step "Checking https://$domain/healthz through Caddy"
# --resolve: ask this server's Caddy directly, whatever DNS currently says.
ok=0
for _ in $(seq 1 15); do
  if [ "$(curl -fsS --max-time 10 --resolve "$domain:443:127.0.0.1" "https://$domain/healthz" 2>/dev/null)" = "ok" ]; then
    ok=1
    break
  fi
  sleep 2
done
if [ "$ok" -ne 1 ]; then
  die "https://$domain/healthz did not answer ok. Is DNS pointing here and the certificate issued? docker compose logs caddy"
fi
echo "https://$domain/healthz: ok"

step "Removing old images"
docker image prune -f

step "Done"
docker compose ps
