#!/usr/bin/env bash
#
# The nightly copy of score's database, off the server (#351).
#
# Run by deploy/systemd/score-db-backup.timer (installed by
# deploy/systemd/install-backup.sh into /usr/local/lib/score/), or by hand:
#
#   db-backup.sh run          dump the database (solidb-dump, the same tool as
#                             the deploy's snapshot), gzip it, encrypt it to a
#                             public key (gpg), send it to the storage box,
#                             check what arrived (SHA-256), then prune there.
#   db-backup.sh check        the newest copy ON THE STORAGE BOX: older than
#                             MAX_AGE_HOURS (26), missing, or the box out of
#                             reach -> an alert, and exit 1.
#   db-backup.sh alert <text> send <text> to the site's alert destinations.
#   db-backup.sh list         the copies on the box, newest last.
#   db-backup.sh fetch <name> [<dest>]
#                             bring one copy back (still encrypted).
#
# The server holds only the PUBLIC key: a copy cannot be read with what is on
# the server, so a stolen box or a stolen server gives no data away. The
# private key stays with the owner (deploy/README.md, "Restore").
#
# Layout on the storage box ($STORAGE_PATH):
#   daily/score-<yyyymmddTHHMMSSZ>.jsonl.gz.gpg     the newest $KEEP_DAILY (14)
#   monthly/score-<yyyymmddTHHMMSSZ>.jsonl.gz.gpg   the first of each month, $KEEP_MONTHLY (12)
#
# Configuration: the environment (systemd's EnvironmentFile=/etc/score-backup.env),
# see deploy/systemd/score-backup.env.example. The database's address and
# credentials, and where alerts go, are read from the site's own .env
# ($SITE_ENV): SOLIDB_*, SOLI_NOTIFY_WEBHOOKS, SOLI_NOTIFY_EMAILS, SOLI_SMTP_*.
#
# Tested by tests/deploy/db_backup_test.sh (STORAGE_HOST=local:<dir> stands in
# for the box there).
set -euo pipefail
umask 077

SITE_ENV="${SITE_ENV:-/home/rocky/sites/score.solisoft.net/.env}"
STORAGE_HOST="${STORAGE_HOST:-}"
STORAGE_PORT="${STORAGE_PORT:-23}"
STORAGE_KEY="${STORAGE_KEY:-$HOME/.ssh/id_ed25519_score_backup}"
STORAGE_PATH="${STORAGE_PATH:-score-backups}"
GPG_RECIPIENT_FILE="${GPG_RECIPIENT_FILE:-/etc/score-backup.pub.asc}"
LOCAL_DIR="${LOCAL_DIR:-/home/rocky/backups/score-nightly}"
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_MONTHLY="${KEEP_MONTHLY:-12}"
KEEP_LOCAL="${KEEP_LOCAL:-2}"
MAX_AGE_HOURS="${MAX_AGE_HOURS:-26}"
# Optional: a dead man's switch (healthchecks.io or alike), pinged on success
# and on failure; it alerts by itself when the pings stop — the server down.
HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
APP_NAME="${APP_NAME:-score}"
export PATH="$PATH:/usr/local/bin:/usr/bin:/bin"

say() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
fail() { printf '%s ERROR %s\n' "$(date -u +%FT%TZ)" "$*" >&2; exit 1; }

# A setting from the site's .env, empty when absent. Never printed.
value() { { grep -E "^$1=" "$SITE_ENV" 2>/dev/null || true; } | tail -1 | cut -d= -f2- | sed 's/^"//; s/"$//'; }

# A command on the storage box. Hetzner's restricted shell knows ls, mkdir,
# rm, mv, dd, sha256sum — and no redirection: `dd of=` writes, `cat >` would
# not (learned in pdfx/deploy/systemd/backup-databases.sh). local:<dir> runs
# the same commands in <dir>, for the tests.
remote() {
  if [[ $STORAGE_HOST == local:* ]]; then
    (cd "${STORAGE_HOST#local:}" && bash -c "$1")
  else
    ssh -n -p "$STORAGE_PORT" -i "$STORAGE_KEY" -o BatchMode=yes -o ConnectTimeout=20 \
      -o ServerAliveInterval=30 -o ServerAliveCountMax=4 "$STORAGE_HOST" "$1"
  fi
}
# stdin -> <path> on the box.
remote_put() {
  if [[ $STORAGE_HOST == local:* ]]; then
    (cd "${STORAGE_HOST#local:}" && dd of="$1" bs=1M status=none)
  else
    ssh -p "$STORAGE_PORT" -i "$STORAGE_KEY" -o BatchMode=yes -o ConnectTimeout=20 \
      -o ServerAliveInterval=30 -o ServerAliveCountMax=4 "$STORAGE_HOST" "dd of=$1 bs=1M status=none"
  fi
}

need_box() {
  [[ -n $STORAGE_HOST ]] || fail "STORAGE_HOST is not set (/etc/score-backup.env)"
  [[ $STORAGE_HOST == local:* || -f $STORAGE_KEY ]] || fail "no SSH key for the storage box at $STORAGE_KEY"
}

# The copies in <dir> (daily or monthly) on the box, oldest first.
copies() { remote "ls -1 $STORAGE_PATH/$1" 2>/dev/null | tr -d '\r' | grep -E "^$APP_NAME-[0-9]{8}T[0-9]{6}Z\.jsonl\.gz\.gpg$" | LC_ALL=C sort || true; }

# score-20261201T021500Z.jsonl.gz.gpg -> seconds since the epoch.
stamp_epoch() {
  local s="${1#"$APP_NAME"-}"
  s="${s%%.*}"
  date -u -d "${s:0:8} ${s:9:2}:${s:11:2}:${s:13:2}" +%s
}

ping_healthcheck() {
  [[ -n $HEALTHCHECK_URL ]] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$HEALTHCHECK_URL$1" || say "the health check ping did not go through"
}

json_string() {
  local s="$1"
  s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//$'\n'/\\n}"; s="${s//$'\r'/}"; s="${s//$'\t'/ }"
  printf '"%s"' "$s"
}

# The alert, to every webhook and address the site's .env names for its own
# error notifications (docs/observability.md, Notifications) — or to
# BACKUP_NOTIFY_WEBHOOKS / BACKUP_NOTIFY_EMAILS when set. Shaped as each
# product expects; any other URL gets the JSON the app's own events have.
cmd_alert() {
  local text="${1:-}" hooks emails url body sent=0 host smtp_host smtp_port from rcpt msg
  [[ -n $text ]] || fail "usage: db-backup.sh alert <text>"
  text="[$APP_NAME backup] $text"
  printf '%s\n' "$text" >&2
  hooks="${BACKUP_NOTIFY_WEBHOOKS:-$(value SOLI_NOTIFY_WEBHOOKS)}"
  emails="${BACKUP_NOTIFY_EMAILS:-$(value SOLI_NOTIFY_EMAILS)}"
  IFS=',' read -r -a urls <<< "$hooks"
  for url in "${urls[@]}"; do
    url="${url// /}"
    [[ -n $url ]] || continue
    host="${url#*://}"; host="${host%%/*}"
    case "$host" in
      hooks.slack.com|chat.googleapis.com|*.webhook.office.com|*.logic.azure.com|*.powerplatform.com)
        body="{\"text\":$(json_string "$text")}" ;;
      discord.com|*.discord.com|discordapp.com)
        body="{\"content\":$(json_string "$text")}" ;;
      *)
        body="{\"event\":\"backup.stale\",\"app\":$(json_string "$APP_NAME"),\"summary\":$(json_string "$text"),\"at\":\"$(date -u +%FT%TZ)\"}" ;;
    esac
    if curl -fsS -m 15 --retry 2 -o /dev/null -H 'Content-Type: application/json' -H 'X-Soli-Event: backup.stale' \
      --data-binary "$body" "$url"; then
      sent=$((sent + 1))
    else
      say "the alert could not reach a webhook on $host"
    fi
  done
  smtp_host="$(value SOLI_SMTP_HOST)"
  if [[ -n $emails && -n $smtp_host ]]; then
    smtp_port="$(value SOLI_SMTP_PORT)"; smtp_port="${smtp_port:-587}"
    from="$(value SOLI_NOTIFY_FROM)"; from="${from:-$(value SOLI_SMTP_FROM)}"
    from="$(printf '%s' "$from" | grep -oE '[^<> ]+@[^<> ]+' | head -1)"
    IFS=',' read -r -a rcpts <<< "$emails"
    for rcpt in "${rcpts[@]}"; do
      rcpt="${rcpt// /}"
      [[ -n $rcpt ]] || continue
      msg="$(printf 'From: %s\r\nTo: %s\r\nSubject: [%s] database backup needs attention\r\nDate: %s\r\n\r\n%s\r\n' \
        "$from" "$rcpt" "$APP_NAME" "$(date -R)" "$text")"
      # The SMTP password reaches curl through a config on stdin, not argv.
      if printf 'user = "%s:%s"\n' "$(value SOLI_SMTP_USER)" "$(value SOLI_SMTP_PASS)" \
        | curl -sS -m 30 --ssl-reqd -K - --url "smtp://$smtp_host:$smtp_port" \
          --mail-from "$from" --mail-rcpt "$rcpt" -T <(printf '%s' "$msg") -o /dev/null; then
        sent=$((sent + 1))
      else
        say "the alert could not be mailed to $rcpt"
      fi
    done
  fi
  ping_healthcheck /fail
  [[ $sent -gt 0 ]] || say "no alert destination answered: set SOLI_NOTIFY_WEBHOOKS or SOLI_NOTIFY_EMAILS in $SITE_ENV"
}

# Sends <file> to <dir>/<name> on the box: written as .part, renamed only once
# the box's SHA-256 of it is ours, so a cut transfer never takes a valid name.
ship() {
  local file="$1" dir="$2" name="$3" want got
  want="$(sha256sum "$file" | cut -d' ' -f1)"
  remote "mkdir -p $STORAGE_PATH/$dir" >/dev/null 2>&1 || true
  remote_put "$STORAGE_PATH/$dir/.$name.part" < "$file" || fail "sending $name to $dir/ failed"
  got="$(remote "sha256sum $STORAGE_PATH/$dir/.$name.part" 2>/dev/null | cut -d' ' -f1 || true)"
  if [[ $got != "$want" ]]; then
    remote "rm -f $STORAGE_PATH/$dir/.$name.part" >/dev/null 2>&1 || true
    fail "$dir/$name: the box holds another SHA-256 than the one sent (${got:-none}): not kept"
  fi
  remote "mv $STORAGE_PATH/$dir/.$name.part $STORAGE_PATH/$dir/$name" || fail "renaming $dir/$name on the box failed"
  say "sent $dir/$name ($(du -h "$file" | cut -f1), sha256 $want)"
}

# Keeps the newest <keep> copies in <dir>. Only ever after a successful send.
prune() {
  local dir="$1" keep="$2" old
  copies "$dir" | head -n "-$keep" | while read -r old; do
    remote "rm -f $STORAGE_PATH/$dir/$old" && say "pruned $dir/$old"
  done
}

cmd_run() {
  local host_url scheme hostport db_host db_port user database stamp name plain enc records month
  need_box
  [[ -f $SITE_ENV ]] || fail "no site .env at $SITE_ENV"
  [[ -s $GPG_RECIPIENT_FILE ]] || fail "no public key at $GPG_RECIPIENT_FILE: copies are never sent unencrypted"
  command -v solidb-dump >/dev/null || fail "solidb-dump is not installed"
  command -v gpg >/dev/null || fail "gpg is not installed"
  host_url="$(value SOLIDB_HOST)"
  [[ -n $host_url ]] || fail "no SOLIDB_HOST in $SITE_ENV"
  scheme="${host_url%%://*}"; hostport="${host_url#*://}"; hostport="${hostport%%/*}"
  db_host="${hostport%%:*}"; db_port="${hostport##*:}"; [[ $db_port == "$db_host" ]] && db_port=6745
  user="$(value SOLIDB_USERNAME)"
  database="$(value SOLIDB_DATABASE)"
  [[ -n $database ]] || fail "no SOLIDB_DATABASE in $SITE_ENV"

  install -d -m 700 "$LOCAL_DIR"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  name="$APP_NAME-$stamp.jsonl.gz.gpg"
  plain="$LOCAL_DIR/.$APP_NAME-$stamp.jsonl.gz.part"
  enc="$LOCAL_DIR/$name"
  WORK_FILES=("$plain" "$enc.part")
  trap 'rm -f "${WORK_FILES[@]}"; if [[ -n ${GPG_HOME:-} ]]; then rm -rf "$GPG_HOME"; fi' EXIT

  # The password reaches solidb-dump through its environment, never argv.
  SOLIDB_PASSWORD="$(value SOLIDB_PASSWORD)" \
    solidb-dump --scheme "$scheme" -H "$db_host" -P "$db_port" -u "$user" -d "$database" \
    | gzip -6 > "$plain" || fail "solidb-dump of $database failed"
  gzip -t "$plain" || fail "the dump is not a valid gzip"
  records="$(gunzip -c "$plain" | wc -l | tr -d ' ')"
  [[ $records -gt 0 ]] || fail "the dump of $database is empty"
  say "dumped $database: $records records, $(du -h "$plain" | cut -f1) gzipped"

  # A keyring of its own, thrown away: the server's keyring is not involved,
  # and the key in $GPG_RECIPIENT_FILE is the only one it can encrypt to.
  GPG_HOME="$(mktemp -d)"
  gpg --homedir "$GPG_HOME" --batch --no-tty --quiet --trust-model always \
    --recipient-file "$GPG_RECIPIENT_FILE" --output "$enc.part" --encrypt "$plain" || fail "gpg could not encrypt the dump"
  rm -f "$plain"
  mv "$enc.part" "$enc"

  ship "$enc" daily "$name"
  month="${stamp:0:6}"
  if ! copies monthly | grep -q "^$APP_NAME-$month"; then
    ship "$enc" monthly "$name"
  fi
  prune daily "$KEEP_DAILY"
  prune monthly "$KEEP_MONTHLY"

  # A few encrypted copies stay here too, for a quick restore.
  find "$LOCAL_DIR" -maxdepth 1 -type f -name "$APP_NAME-*.jsonl.gz.gpg" | LC_ALL=C sort \
    | head -n "-$KEEP_LOCAL" | xargs -r rm -f
  printf '%s %s records=%s\n' "$stamp" "$name" "$records" > "$LOCAL_DIR/last-success"
  ping_healthcheck ""
  say "done: $name ($(copies daily | wc -l | tr -d ' ') daily, $(copies monthly | wc -l | tr -d ' ') monthly on the box)"
}

cmd_check() {
  local newest age_h listing
  need_box
  if ! listing="$(remote "ls -1 $STORAGE_PATH/daily" 2>&1)"; then
    cmd_alert "the storage box cannot be read from $(hostname): ${listing:0:200}"
    exit 1
  fi
  newest="$(copies daily | tail -1)"
  if [[ -z $newest ]]; then
    cmd_alert "no copy of the database on the storage box ($STORAGE_PATH/daily) — see journalctl -u score-db-backup"
    exit 1
  fi
  age_h=$(( ($(date -u +%s) - $(stamp_epoch "$newest")) / 3600 ))
  if [[ $age_h -ge $MAX_AGE_HOURS ]]; then
    cmd_alert "the newest copy of the database is ${age_h} h old ($newest), over $MAX_AGE_HOURS h — see journalctl -u score-db-backup on $(hostname)"
    exit 1
  fi
  say "ok: newest copy $newest, ${age_h} h old"
}

cmd_list() {
  need_box
  echo "daily:"; copies daily | sed 's/^/  /'
  echo "monthly:"; copies monthly | sed 's/^/  /'
}

cmd_fetch() {
  local name="${1:-}" dest="${2:-.}" dir
  [[ $name =~ ^$APP_NAME-[0-9]{8}T[0-9]{6}Z\.jsonl\.gz\.gpg$ ]] || fail "usage: db-backup.sh fetch <$APP_NAME-...jsonl.gz.gpg> [<dest dir>]"
  need_box
  for dir in daily monthly; do
    if copies "$dir" | grep -qx "$name"; then
      remote "dd if=$STORAGE_PATH/$dir/$name bs=1M status=none" > "$dest/$name"
      say "fetched $dest/$name (sha256 $(sha256sum "$dest/$name" | cut -d' ' -f1)); decrypt it where the private key is"
      return 0
    fi
  done
  fail "$name is not on the box"
}

case "${1:-}" in
  run) cmd_run ;;
  check) cmd_check ;;
  alert) shift; cmd_alert "$*" ;;
  list) cmd_list ;;
  fetch) shift; cmd_fetch "$@" ;;
  *) fail "usage: db-backup.sh run | check | alert <text> | list | fetch <name> [<dest>]" ;;
esac
