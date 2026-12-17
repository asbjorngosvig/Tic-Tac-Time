#!/usr/bin/env bash
# Tic Tac Time VPS bootstrap: run ONCE as root on a fresh Ubuntu 24.04 or Debian 13
# (trixie, also the minimal image) server.
# Safe to run again: every step checks what is already there.
#
#   bash bootstrap.sh "ssh-ed25519 AAAA... you@laptop"     # the key as an argument
#   bash bootstrap.sh ~/key.pub                             # or a file holding it
#   DEPLOY_SSH_KEY="ssh-ed25519 AAAA..." bash bootstrap.sh  # or an env var
#   bash bootstrap.sh                                       # or reuse root's authorized_keys
#
# What it does: a sudo user `deploy` with your key, ufw (22, 80, 443 tcp + 443 udp),
# unattended security upgrades, fail2ban for sshd, Docker Engine + compose plugin from Docker's
# apt repo (`deploy` in the docker group), a 2 GB swapfile, timezone Europe/Copenhagen, /srv/sites
# for static websites, and LAST: SSH hardening (no root login, no passwords), applied only once
# the deploy user's key is confirmed installed.
#
# Options (env vars): DEPLOY_USER (default deploy), SWAP_SIZE (default 2G),
# TIMEZONE (default Europe/Copenhagen), SKIP_SSH_HARDENING=1 to leave sshd alone.

set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
SWAP_SIZE="${SWAP_SIZE:-2G}"
TIMEZONE="${TIMEZONE:-Europe/Copenhagen}"
SKIP_SSH_HARDENING="${SKIP_SSH_HARDENING:-0}"
KEY_INPUT="${1:-${DEPLOY_SSH_KEY:-}}"

export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=a # needrestart: restart services without asking
APT_OPTS=(-y -q -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

step_no=0
step() {
  step_no=$((step_no + 1))
  printf '\n\033[1;34m==> [%d] %s\033[0m\n' "$step_no" "$*"
}
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m    WARNING: %s\033[0m\n' "$*" >&2; }
die() {
  printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2
  exit 1
}

apt_install() { apt-get install "${APT_OPTS[@]}" --no-install-recommends "$@"; }

# ---------------------------------------------------------------------------------------------
step "Checking the system"
[ "$(id -u)" -eq 0 ] || die "run this as root (e.g. sudo bash $0 ...)"
# shellcheck source=/dev/null
. /etc/os-release
case "${ID:-}:${VERSION_ID:-}" in
  ubuntu:24.04 | debian:13) ;;
  ubuntu:* | debian:*) warn "written for Ubuntu 24.04 / Debian 13, found ${PRETTY_NAME:-?}; continuing" ;;
  *) die "this script is for Ubuntu or Debian (found ${PRETTY_NAME:-unknown})" ;;
esac
info "$PRETTY_NAME, $(uname -m), user '$DEPLOY_USER'"

# ---------------------------------------------------------------------------------------------
step "Collecting the SSH public key"
key_lines=""
if [ -n "$KEY_INPUT" ]; then
  if [ -f "$KEY_INPUT" ]; then
    key_lines="$(grep -E '^(ssh-|ecdsa-|sk-)' "$KEY_INPUT" || true)"
    info "read from file $KEY_INPUT"
  else
    key_lines="$KEY_INPUT"
    info "taken from the argument / DEPLOY_SSH_KEY"
  fi
elif [ -s /root/.ssh/authorized_keys ]; then
  key_lines="$(grep -E '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys || true)"
  info "no key given: reusing root's authorized_keys"
fi

deploy_home="/home/$DEPLOY_USER"
auth_keys="$deploy_home/.ssh/authorized_keys"
if [ -z "$key_lines" ] && [ ! -s "$auth_keys" ]; then
  die "no SSH public key: pass it as the first argument or in DEPLOY_SSH_KEY"
fi
# Each key line must be a valid public key before it goes anywhere near authorized_keys.
if [ -n "$key_lines" ]; then
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    ssh-keygen -l -f /dev/stdin <<<"$line" >/dev/null 2>&1 || die "not a valid SSH public key: ${line:0:40}..."
  done <<<"$key_lines"
fi

# ---------------------------------------------------------------------------------------------
step "Updating packages and installing basics"
apt-get update -q
apt-get upgrade "${APT_OPTS[@]}"
# Everything used below, since minimal images (e.g. Debian 13 minimal) may lack sudo, adduser
# or procps (sysctl). python3-systemd: fail2ban's systemd backend (no auth.log on Debian).
apt_install ca-certificates curl gnupg git sudo adduser procps ufw fail2ban python3-systemd \
  unattended-upgrades apt-listchanges cron

# ---------------------------------------------------------------------------------------------
step "Timezone $TIMEZONE"
if [ "$(timedatectl show -p Timezone --value)" != "$TIMEZONE" ]; then
  timedatectl set-timezone "$TIMEZONE"
  info "set"
else
  info "already set"
fi

# ---------------------------------------------------------------------------------------------
step "User '$DEPLOY_USER' (sudo, SSH key)"
if id "$DEPLOY_USER" >/dev/null 2>&1; then
  info "user exists"
else
  adduser --disabled-password --gecos "" "$DEPLOY_USER"
  info "created"
fi
usermod -aG sudo "$DEPLOY_USER"
# No password exists for this user (password logins are turned off below), so sudo must not ask
# for one. Being in the docker group is root-equivalent anyway.
sudoers="/etc/sudoers.d/90-$DEPLOY_USER"
printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$DEPLOY_USER" >"$sudoers.tmp"
chmod 0440 "$sudoers.tmp"
visudo -cf "$sudoers.tmp" >/dev/null || die "generated sudoers file is invalid"
mv "$sudoers.tmp" "$sudoers"

install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$deploy_home/.ssh"
touch "$auth_keys"
added=0
if [ -n "$key_lines" ]; then
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    if ! grep -qxF "$line" "$auth_keys"; then
      printf '%s\n' "$line" >>"$auth_keys"
      added=$((added + 1))
    fi
  done <<<"$key_lines"
fi
chown "$DEPLOY_USER:$DEPLOY_USER" "$auth_keys"
chmod 600 "$auth_keys"
info "$added key(s) added; authorized keys for $DEPLOY_USER:"
ssh-keygen -l -f "$auth_keys" | sed 's/^/      /'

# ---------------------------------------------------------------------------------------------
step "Swapfile ($SWAP_SIZE)"
if grep -q '^/swapfile ' /proc/swaps; then
  info "/swapfile already active"
else
  if [ ! -f /swapfile ]; then
    # fallocate can fail on some filesystems; dd always works (2 GiB, ignoring SWAP_SIZE).
    fallocate -l "$SWAP_SIZE" /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    info "created /swapfile"
  fi
  chmod 600 /swapfile
  # Always (re)format an inactive swapfile, so a half-made one from an interrupted run works.
  mkswap /swapfile >/dev/null
  swapon /swapfile
  info "enabled"
fi
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
# Use swap only under real memory pressure (builds), not for the running game.
printf 'vm.swappiness=10\n' >/etc/sysctl.d/99-swappiness.conf
sysctl -q -p /etc/sysctl.d/99-swappiness.conf

# ---------------------------------------------------------------------------------------------
# sshd refuses `sshd -t` / `sshd -T` without its privilege separation directory, which only
# exists while ssh.service runs (e.g. not when Ubuntu 24.04's socket-activated sshd is idle).
install -d -m 755 /run/sshd
ssh_ports="$(sshd -T 2>/dev/null | awk '$1 == "port" { print $2 }' | sort -u | tr '\n' ' ' || true)"
[ -n "${ssh_ports// /}" ] || die "could not read the SSH port(s) from 'sshd -T'; NOT enabling the firewall"

step "Firewall (ufw): SSH (${ssh_ports% }/tcp), 80/tcp, 443/tcp, 443/udp"
sed -i 's/^IPV6=.*/IPV6=yes/' /etc/default/ufw
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
# The port(s) sshd really listens on, so a non-default port can't lock us out.
for port in $ssh_ports; do
  ufw allow "$port/tcp" >/dev/null
done
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null # HTTP/3
ufw --force enable >/dev/null
ufw status verbose | sed 's/^/    /'
info "note: Docker writes its own iptables rules for published ports; only Caddy publishes"
info "ports (80/443), which are open here anyway."

# ---------------------------------------------------------------------------------------------
step "Unattended security upgrades"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
systemctl enable --now unattended-upgrades >/dev/null
info "enabled (the distribution's default origins: security updates only, no automatic reboot)"

# ---------------------------------------------------------------------------------------------
step "fail2ban for sshd"
cat >/etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled   = true
backend   = systemd
# iptables is always there (ufw depends on it); Debian's default nftables action may not be.
banaction = iptables-multiport
maxretry = 5
findtime = 10m
bantime  = 1h
EOF
systemctl enable fail2ban >/dev/null
systemctl restart fail2ban
sleep 2
if fail2ban-client status sshd >/dev/null 2>&1; then
  info "sshd jail active"
else
  warn "fail2ban's sshd jail is not active yet; check: fail2ban-client status sshd"
fi

# ---------------------------------------------------------------------------------------------
step "Docker Engine + compose plugin (Docker's apt repository)"
for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
  if dpkg -s "$pkg" >/dev/null 2>&1; then
    apt-get remove "${APT_OPTS[@]}" "$pkg"
  fi
done
install -m 0755 -d /etc/apt/keyrings
if [ ! -s /etc/apt/keyrings/docker.asc ]; then
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
fi
chmod a+r /etc/apt/keyrings/docker.asc
# An older one-line docker.list (e.g. from get.docker.com) would clash with docker.sources.
rm -f /etc/apt/sources.list.d/docker.list
# Ubuntu: UBUNTU_CODENAME (noble); Debian: VERSION_CODENAME (trixie).
codename="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $codename
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update -q
apt_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker >/dev/null
usermod -aG docker "$DEPLOY_USER"
info "$(docker --version)"
info "$(docker compose version)"

# ---------------------------------------------------------------------------------------------
step "Folders"
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /srv/sites
info "/srv/sites (static websites, served by Caddy read-only)"

# ---------------------------------------------------------------------------------------------
step "SSH hardening (no root login, no password logins)"
if [ "$SKIP_SSH_HARDENING" = "1" ]; then
  warn "SKIP_SSH_HARDENING=1: sshd left unchanged"
else
  # Never lock ourselves out: the deploy user must have at least one valid key, own the file
  # with safe permissions, and be allowed to sudo, before root and passwords are turned off.
  valid_keys="$(ssh-keygen -l -f "$auth_keys" 2>/dev/null | wc -l)"
  [ "$valid_keys" -ge 1 ] || die "no valid key in $auth_keys; NOT hardening sshd"
  [ "$(stat -c '%U %a' "$auth_keys")" = "$DEPLOY_USER 600" ] || die "$auth_keys has wrong owner/mode"
  [ "$(stat -c '%U %a' "$deploy_home/.ssh")" = "$DEPLOY_USER 700" ] || die "$deploy_home/.ssh has wrong owner/mode"
  grep -q NOPASSWD <<<"$(sudo -l -U "$DEPLOY_USER")" || die "$DEPLOY_USER cannot sudo; NOT hardening sshd"

  # Ubuntu's and Debian's sshd_config both start with `Include /etc/ssh/sshd_config.d/*.conf`,
  # and the FIRST value wins, so the 00- prefix beats e.g. cloud-init's 50-cloud-init.conf
  # (which may enable passwords). Checked against `sshd -T` below.
  hardening=/etc/ssh/sshd_config.d/00-hardening.conf
  cat >"$hardening.tmp" <<'EOF'
# Written by Tic Tac Time's deploy/bootstrap.sh
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
EOF
  mv "$hardening.tmp" "$hardening"
  install -d -m 755 /run/sshd # see the firewall step
  if ! sshd -t; then
    rm -f "$hardening"
    die "sshd rejected the hardened config; it was removed again, sshd unchanged"
  fi
  # Ubuntu 24.04 starts ssh.service from ssh.socket; reload it if it is running, otherwise the next
  # connection starts it with the new config. Open sessions (this one) stay connected.
  if systemctl is-active --quiet ssh; then
    systemctl reload ssh
  fi
  effective="$(sshd -T -C user="$DEPLOY_USER",host=localhost,addr=127.0.0.1 2>/dev/null |
    grep -E '^(permitrootlogin|passwordauthentication) ' | tr '\n' ' ')"
  info "effective: $effective"
  case "$effective" in
    *"permitrootlogin no"*"passwordauthentication no"*) ;;
    *) warn "sshd does not report root login and passwords off; check /etc/ssh/sshd_config for settings before its Include line" ;;
  esac
fi

# ---------------------------------------------------------------------------------------------
step "Done"
info "Next, BEFORE closing this root session, check in a NEW terminal:"
info "  ssh $DEPLOY_USER@<server-ip> 'sudo -n true && docker ps && echo ok'"
info "Then follow deploy/README.md (clone, .env, docker compose up -d)."
