#!/usr/bin/env bash
#
# Puts score's nightly backup (#351) in place on the server, from a release:
#
#   sudo bash /home/rocky/sites/score.solisoft.net/deploy/systemd/install-backup.sh
#
# Additive and idempotent: copies deploy/db-backup.sh to /usr/local/lib/score,
# labels it for SELinux, installs the units and reloads systemd. It enables
# and starts NOTHING, and writes no configuration: deploy/README.md, "Backups",
# says what to write and how to turn it on.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }

install -d -m 0755 /usr/local/lib/score
install -m 0755 -o root -g root "$here/../db-backup.sh" /usr/local/lib/score/db-backup.sh
echo "installed /usr/local/lib/score/db-backup.sh"

# Under /usr/local/lib the default label is lib_t: the unit would fall into
# initrc_t, which may not exec ssh — and no denial is logged (dontaudit).
if command -v semanage >/dev/null 2>&1; then
  semanage fcontext -l | grep -q '^/usr/local/lib/score(/\.\*)?' \
    || semanage fcontext -a -t bin_t '/usr/local/lib/score(/.*)?'
  restorecon -Rv /usr/local/lib/score
elif command -v restorecon >/dev/null 2>&1; then
  echo "semanage missing (dnf install policycoreutils-python-utils): label not set" >&2
fi

for unit in score-db-backup.service score-db-backup.timer score-db-backup-check.service \
            score-db-backup-check.timer score-db-backup-alert.service; do
  install -m 0644 -o root -g root "$here/$unit" "/etc/systemd/system/$unit"
  echo "installed /etc/systemd/system/$unit"
done
systemctl daemon-reload

[[ -f /etc/score-backup.env ]] || echo "next: write /etc/score-backup.env (from $here/score-backup.env.example)"
[[ -s /etc/score-backup.pub.asc ]] || echo "next: put the owner's PUBLIC key in /etc/score-backup.pub.asc"
echo "nothing enabled. When configured: systemctl start score-db-backup.service, then enable the two timers."
