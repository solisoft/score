#!/usr/bin/env bash
#
# deploy/db-backup.sh (#351) against a storage box simulated in a temp
# directory (STORAGE_HOST=local:<dir>), with solidb-dump and curl replaced by
# stubs, and a real gpg key made for the run: the copy is encrypted, arrives
# whole, is pruned, a failed or empty dump sends nothing, and a stale or
# missing copy raises an alert.
#
#   bash tests/deploy/db_backup_test.sh
#
# Run in CI by the `deploy scripts` job of .github/workflows/deploy.yml.
# shellcheck disable=SC2034,SC2016
set -uo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/db-backup-test.XXXXXX")"
trap 'gpgconf --homedir "$work/gnupg" --kill all >/dev/null 2>&1; rm -rf "$work"' EXIT

passed=0
failed=0
ok() { passed=$((passed + 1)); printf '  ok   %s\n' "$1"; }
ko() { failed=$((failed + 1)); printf '  FAIL %s\n' "$1"; tail -15 "$work/out" 2>/dev/null | sed 's/^/       | /'; }
check() { local last=$?; if eval "$2"; then ok "$1"; else ko "$1"; fi; }

# --- the stubs -------------------------------------------------------------
stubs="$work/bin"
mkdir -p "$stubs"
log="$work/calls.log"
cat > "$stubs/solidb-dump" <<'SH'
#!/usr/bin/env bash
echo "dump argv: $*" >> "$STUB_LOG"
[ "${SOLIDB_PASSWORD:-}" = "s3cret-db-pass" ] || { echo "no password in the environment" >&2; exit 1; }
[ -n "${STUB_DUMP_FAILS:-}" ] && { echo "connection refused" >&2; exit 1; }
[ -n "${STUB_DUMP_EMPTY:-}" ] && exit 0
printf '{"_type":"collection","_collection":"users"}\n{"_collection":"users","_key":"1","email":"secret-marker@example.com"}\n'
SH
cat > "$stubs/curl" <<'SH'
#!/usr/bin/env bash
data=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in --data-binary) data="$2"; shift ;; http*|smtp*) url="$1" ;; esac
  shift
done
echo "curl $url $data" >> "$STUB_LOG"
SH
chmod +x "$stubs"/*
export PATH="$stubs:$PATH" STUB_LOG="$log"

# --- a key pair: the public half for the server, the private for restores --
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
gpg --batch --quiet --passphrase '' --quick-gen-key 'score backup test <backup@example.invalid>' future-default default never 2>/dev/null
gpg --batch --armor --export backup@example.invalid > "$work/pub.asc"

# --- the site and the box --------------------------------------------------
printf 'SOLIDB_HOST=http://127.0.0.1:6745\nSOLIDB_DATABASE=score\nSOLIDB_USERNAME=score_app\nSOLIDB_PASSWORD=s3cret-db-pass\nSOLI_NOTIFY_WEBHOOKS=https://hooks.slack.com/services/T/B/X,https://alerts.example/hook\n' > "$work/site.env"
box="$work/box"
mkdir -p "$box"
export SITE_ENV="$work/site.env" STORAGE_HOST="local:$box" STORAGE_PATH="score-backups" \
  GPG_RECIPIENT_FILE="$work/pub.asc" LOCAL_DIR="$work/local" KEEP_DAILY=3 KEEP_MONTHLY=2
backup() { bash "$repo/deploy/db-backup.sh" "$@" > "$work/out" 2>&1; }
daily() { find "$box/score-backups/daily" -maxdepth 1 -type f -name 'score-*.gpg' 2>/dev/null | LC_ALL=C sort; }
monthly() { find "$box/score-backups/monthly" -maxdepth 1 -type f -name 'score-*.gpg' 2>/dev/null | LC_ALL=C sort; }

echo "db-backup.sh run"
backup run
check "a run succeeds" '[ $last -eq 0 ]'
check "one copy in daily/ and one in monthly/" '[ "$(daily | wc -l)" -eq 1 ] && [ "$(monthly | wc -l)" -eq 1 ]'
first="$work/sample.gpg"
cp "$(daily | tail -1)" "$first"
check "the copy on the box is encrypted: no record readable in it" '! zgrep -qa secret-marker "$first" 2>/dev/null && ! grep -qa secret-marker "$first"'
check "nothing unencrypted is left beside it, here or there" '[ -z "$(find "$work/local" "$box" -name "*.jsonl.gz" -o -name "*.part" | head -1)" ]'
check "the private key gives the dump back" 'gpg --batch --quiet -d "$first" 2>/dev/null | gunzip | grep -q secret-marker'
check "the password went through the environment, not argv" '! grep -q s3cret "$log" && grep -q -- "-u score_app -d score" "$log"'
check "the last success is written down" 'grep -q "records=2" "$work/local/last-success"'

echo "the same month again, and pruning"
sleep 1; backup run
check "a second copy in daily/, still one in monthly/" '[ "$(daily | wc -l)" -eq 2 ] && [ "$(monthly | wc -l)" -eq 1 ]'
for stamp in 20200101T010101Z 20200102T010101Z 20200103T010101Z; do
  cp "$first" "$box/score-backups/daily/score-$stamp.jsonl.gz.gpg"
done
cp "$first" "$box/score-backups/monthly/score-20190101T010101Z.jsonl.gz.gpg"
cp "$first" "$box/score-backups/monthly/score-20190201T010101Z.jsonl.gz.gpg"
sleep 1; backup run
check "daily/ keeps the newest KEEP_DAILY (3), the old ones go first" \
  '[ "$(daily | wc -l)" -eq 3 ] && ! daily | grep -q "score-2020"'
check "monthly/ keeps the newest KEEP_MONTHLY (2)" \
  '[ "$(monthly | wc -l)" -eq 2 ] && ! monthly | grep -q 20190101'
check "two encrypted copies kept locally (KEEP_LOCAL)" '[ "$(find "$work/local" -name "score-*.gpg" | wc -l)" -eq 2 ]'

echo "refusals: nothing is sent"
before="$(daily | wc -l)"
STUB_DUMP_FAILS=1 backup run
check "a failed dump fails the run" '[ $last -ne 0 ] && grep -q "solidb-dump of score failed" "$work/out"'
check "... and sends nothing" '[ "$(daily | wc -l)" -eq "$before" ] && [ -z "$(find "$box" -name ".*.part")" ]'
STUB_DUMP_EMPTY=1 backup run
check "an empty dump fails the run and sends nothing" '[ $last -ne 0 ] && grep -q "is empty" "$work/out" && [ "$(daily | wc -l)" -eq "$before" ]'
GPG_RECIPIENT_FILE="$work/missing.asc" backup run
check "no public key: refused, never sent in clear" '[ $last -ne 0 ] && grep -q "never sent unencrypted" "$work/out" && [ "$(daily | wc -l)" -eq "$before" ]'
STORAGE_HOST="" backup run
check "no storage box configured: refused" '[ $last -ne 0 ] && grep -q "STORAGE_HOST is not set" "$work/out"'

echo "db-backup.sh check"
: > "$log"
backup check
check "a fresh copy: ok, no alert" '[ $last -eq 0 ] && grep -q "^.* ok: newest copy" "$work/out" && ! grep -q "^curl" "$log"'
rm -f "$box"/score-backups/daily/*
cp "$first" "$box/score-backups/daily/score-20200101T010101Z.jsonl.gz.gpg"
backup check
check "a copy days old: exit 1" '[ $last -ne 0 ] && grep -q "h old" "$work/out"'
check "... the alert goes to Slack as text" 'grep -q "curl https://hooks.slack.com/services/T/B/X {\"text\":\"\[score backup\] the newest copy" "$log"'
check "... and to any other webhook as the app's event JSON" 'grep -q "curl https://alerts.example/hook {\"event\":\"backup.stale\",\"app\":\"score\"" "$log"'
rm -f "$box"/score-backups/daily/*
: > "$log"
backup check
check "no copy at all: exit 1 and an alert" '[ $last -ne 0 ] && grep -q "no copy of the database" "$log"'
: > "$log"
STORAGE_HOST="local:$work/nowhere" backup check
check "the box out of reach: exit 1 and an alert" '[ $last -ne 0 ] && grep -q "cannot be read" "$log"'

echo "db-backup.sh fetch"
mkdir -p "$work/fetched"
backup run
name="$(basename "$(daily | tail -1)")"
backup fetch "$name" "$work/fetched"
check "fetch brings the copy back byte for byte" 'cmp -s "$work/fetched/$name" "$box/score-backups/daily/$name"'
backup fetch "../../etc/passwd" "$work/fetched"
check "fetch refuses a name that is not a copy's" '[ $last -ne 0 ]'

echo
echo "$passed passed, $failed failed"
[ "$failed" -eq 0 ]
