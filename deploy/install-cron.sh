#!/usr/bin/env bash
# Installs Tic Tac Time's cron jobs as /etc/cron.d/tictactime (run with sudo; safe to re-run,
# it rewrites the same file):
#   - daily 04:00:  database backup (node backup.mjs inside the game container, kept in the
#                   ttt-data volume under /data/backups, newest 14)
#   - Sunday 04:30: docker system prune (stopped containers, dangling images, unused networks
#                   and build cache older than a week; never volumes)
# Times are the server's timezone (Europe/Copenhagen after bootstrap.sh).
#
#   sudo bash deploy/install-cron.sh            # jobs run as the owner of this repository
#   sudo DEPLOY_USER=deploy bash deploy/install-cron.sh

set -euo pipefail

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[ "$(id -u)" -eq 0 ] || die "run with sudo: sudo bash $0"

deploy_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ -f "$deploy_dir/compose.yml" ] || die "compose.yml not found next to this script ($deploy_dir)"
run_user="${DEPLOY_USER:-$(stat -c '%U' "$deploy_dir")}"
id "$run_user" >/dev/null 2>&1 || die "user '$run_user' does not exist"
[ "$run_user" != "root" ] || echo "note: jobs will run as root (the repository is owned by root)"
user_home="$(getent passwd "$run_user" | cut -d: -f6)"
log_dir="$user_home/logs"

case "$deploy_dir" in
  *[[:space:]]*) die "the path $deploy_dir contains spaces; cron lines would break" ;;
esac

install -d -m 755 -o "$run_user" -g "$run_user" "$log_dir"

cron_file=/etc/cron.d/tictactime
cat >"$cron_file.tmp" <<EOF
# Tic Tac Time: written by deploy/install-cron.sh; re-run it instead of editing this file.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# Daily database backup (VACUUM INTO /data/backups in the ttt-data volume, keeps 14).
0 4 * * * $run_user cd $deploy_dir && docker compose exec -T game node backup.mjs >> $log_dir/ttt-backup.log 2>&1

# Weekly cleanup. No --volumes: that would delete the database.
30 4 * * 0 $run_user docker system prune -f --filter until=168h >> $log_dir/docker-prune.log 2>&1
EOF
chmod 644 "$cron_file.tmp"
mv "$cron_file.tmp" "$cron_file"

# Keep the two logs from growing forever.
cat >/etc/logrotate.d/tictactime <<EOF
$log_dir/ttt-backup.log $log_dir/docker-prune.log {
    monthly
    rotate 6
    compress
    missingok
    notifempty
    su $run_user $run_user
}
EOF

systemctl reload cron 2>/dev/null || true
echo "Installed $cron_file (jobs run as $run_user, logs in $log_dir):"
grep -v '^#' "$cron_file" | sed '/^$/d; s/^/  /'
echo "Test the backup now: cd $deploy_dir && docker compose exec -T game node backup.mjs"
