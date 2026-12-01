# Deploying score.solisoft.net

`.github/workflows/deploy.yml` verifies every push and pull request (fmt,
lint, boot, suite with ≥ 90 % coverage) and, on `main`, deploys to the
server through soli-proxy. The server is set up once, by hand; how a deploy
runs, and how to go back, is under [How a deploy runs](#how-a-deploy-runs).

## On the server (once)

```bash
mkdir -p /home/rocky/sites/score.solisoft.net
cd /home/rocky/sites/score.solisoft.net

cat > app.infos <<'INFOS'
name = "score"
domain = "score.solisoft.net"
start_script = "soli serve . --port $PORT --workers $WORKERS --strict-port"
workers = 2
stop_script = ""
health_check = "/health"
graceful_timeout = 30
port_range_start = 20000
port_range_end = 30000
INFOS

cat > .env <<'ENV'
APP_ENV=production
APP_URL=https://score.solisoft.net
SOLI_APP_HOSTS=score.solisoft.net
# Form posts must carry their CSRF token (a missing one is a 403, not only
# an Origin check), and the session cookie is __Host-session_id, which a
# subdomain cannot plant (#544).
SOLI_CSRF_TOKENS=require
SOLI_SESSION_HOST_PREFIX=1
ENV
```

- On a site made before #544, Actions › production database › `csrf` adds
  the last two lines to the server's `.env` (the first one it replaced kept
  as `.env.before-csrf`), restarts, and checks that a token-less sign-in is
  refused and that `/login` sets `__Host-session_id` — or puts the `.env`
  back. The cookie's name changes: a session opened before keeps its old
  cookie until it signs in again or expires.
- The policy is enforced, and browsers report what it refused to
  `/csp-report`: each violation is a `csp violation` line in the app's log
  (page, directive, what was blocked), never a database write.
- The site's Content-Security-Policy is set by the app
  (`config/application.sl`, `ContentPolicy`); HSTS comes from soli-proxy
  (`max-age=63072000; includeSubDomains`), so the app does not send it twice.

- DNS: `score.solisoft.net` → the server (soli-proxy gets the certificate).
- Soli on the server must be the version the workflow pins and tests
  (`SOLI_VERSION` in `deploy.yml`): a deploy stops before it changes anything
  when the server runs another one. `/usr/local/bin/soli` serves every site on
  the server, so it is not replaced by the deploy: bump it by hand, after
  checking the other sites, with the release's own checksum:

  ```bash
  v=2.44.1; cd "$(mktemp -d)"
  curl -fsSLO "https://github.com/solisoft/soli_lang/releases/download/v$v/soli-linux-amd64.tar.gz"
  curl -fsSL "https://github.com/solisoft/soli_lang/releases/download/v$v/soli-linux-amd64.tar.gz.sha256" \
    | grep -oE '^[0-9a-f]{64}' | sed 's/$/  soli-linux-amd64.tar.gz/' | sha256sum -c -
  tar -xzf soli-linux-amd64.tar.gz
  sudo cp -p /usr/local/bin/soli "/usr/local/bin/soli.$(soli --version | grep -oE '[0-9.]+' | head -1)"
  sudo install -m 0755 "$(find . -type f -name soli -perm -u+x | head -1)" /usr/local/bin/soli
  ```
- The app (`/app`: accounts, saved scores) needs SoliDB. Until the `.env`
  below names one, the site works and `/app` answers with its set-up page.
  To open it, create a database and a user on the server's SoliDB, then add:

  ```bash
  cat >> .env <<'ENV'
  SOLIDB_HOST=http://127.0.0.1:6745
  SOLIDB_DATABASE=score
  SOLIDB_USERNAME=score
  SOLIDB_PASSWORD=<its password>
  # Sessions go to the same SoliDB (config/application.sl), shared by both
  # workers and both slots. The secret still signs the app's cookies.
  SOLI_SESSION_SECRET=<openssl rand -hex 32>
  # Password reset and email confirmation mails.
  SOLI_MAIL_DELIVERY_METHOD=smtp
  SOLI_SMTP_HOST=…
  SOLI_SMTP_PORT=587
  SOLI_SMTP_USER=…
  SOLI_SMTP_PASS=…
  SOLI_SMTP_FROM=Score <no-reply@solisoft.net>
  ENV
  ```

  The next deploy snapshots the database and runs the migrations
  (`soli db:migrate up`) before it switches slots, then fails — and goes back
  to the previous release — unless `/health/deep` answers 200 and `/app`
  answers 200 or a redirect to `/login`.

It is `/health/deep`, not `/health/ready`: soli-proxy answers `/health/ready` itself (a plain `OK`) before the request reaches the app, so a check there proves nothing about the database.

## How a deploy runs

`/home/rocky/sites/score.solisoft.net` is a symlink to the live release
(#681). Everything that uses that path — soli-proxy, `prod-db.yml`, a
`cd` by hand — reaches the live release through it.

```
/home/rocky/sites/score.solisoft.net -> /home/rocky/releases/score.solisoft.net/<id>
/home/rocky/releases/score.solisoft.net/
    <yyyymmddHHMMSS>-<commit>/   one release: the app, its own copy of app.infos and .env*
    release.sh                   the tool below (a copy of deploy/release.sh)
/home/rocky/backups/score.solisoft.net/<id>.jsonl.gz   the database, before <id>'s migrations
```

On `main`, after the checks, `deploy.yml`:

1. **uploads** the checkout into a new release directory (`deploy/upload.sh`;
   unchanged files are hard links to the live release, so a release costs
   what changed, not 52 MB). The live site is not touched.
2. runs `deploy/release.sh deploy <id>` on the server, which:
   - stops if the server's `soli` is not the pinned version;
   - copies `app.infos` and every `.env*` from the live release into the new
     one (copies, not links: `prod-db.yml` rewrites the live `.env`, and the
     next deploy carries it on);
   - **snapshots the database** (`solidb-dump`, gzipped, mode 600) — and stops
     if it fails, is empty, or less than 1 GB is free; the 10 newest are kept;
   - **runs the migrations in the new release**, while the site still runs
     the previous one. If they fail, nothing is switched;
   - **switches** the symlink to the new release in one rename, then
     `soli-proxy deploy`: the idle slot starts on the new release and must
     pass its health check before it takes the traffic; the old slot stops
     only then. (The old workflow then ran `soli-proxy restart`, a second
     full swap of both slots: gone.)
   - **checks the site through the proxy** (`/health`, `/health/deep`, pages,
     the engraver, `/app`);
   - on a failure past the switch, **points the symlink back** at the
     previous release and `soli-proxy deploy`s it the same way;
   - keeps the 5 newest releases (and always the live one and the one before).

The database is **never restored automatically**: the live site keeps taking
writes while the migrations run and while the new slot starts, and a restore
would erase them. When a deploy fails after its migrations, the log prints the
snapshot to restore, if the migrations left the data unusable.

By hand, on the server (`deploy/release.sh` says the same):

```bash
R=/home/rocky/releases/score.solisoft.net/release.sh
$R status                  # the live release, the others, the snapshots
$R rollback                # back to the release served before (code only)
$R rollback <id>           # back to that one; the live .env* go with it
$R restore-db /home/rocky/backups/score.solisoft.net/<id>.jsonl.gz --yes
                           # drops and refills the collections the snapshot holds;
                           # a collection created since is left as it is
```

`tests/deploy/release_test.sh` plays all of it — the first switch from a plain
directory, a failed migration, a failed proxy deploy, a broken site, the
rollback — against a server simulated in a temp directory, with stubs for
`soli`, `soli-proxy`, `solidb-dump` and `curl`; CI runs it on every push.
`DRY_RUN=1` before `release.sh` prints what it would change instead.

### The first deploy after #681

The site was a plain directory. The first deploy uploads the release beside
it, migrates, and then swaps the directory and the new symlink in one
`renameat2(RENAME_EXCHANGE)` — soli-proxy never sees the site missing — and
moves the old directory to `releases/score.solisoft.net/00000000000000-before-releases`,
the release to roll back to. The running slot keeps its working directory
through the move. Before the swap it checks, on two scratch entries, that the
filesystem can do it, and stops if not.

## Backups (#351)

Three copies of the database, each for its own failure:

| Copy | When | Where | Kept | Covers |
|---|---|---|---|---|
| deploy snapshot | before every deploy's migrations (`release.sh`) | `/home/rocky/backups/score.solisoft.net/<id>.jsonl.gz`, plain, mode 600 | 10 newest | a migration that breaks the data |
| **nightly copy** | 02:15 UTC (`score-db-backup.timer`) | the Hetzner Storage Box, a sub-account of score's own, **encrypted** | 14 daily + 12 monthly (+ 2 on the server) | the server lost, the disk lost, a bad write found days later |
| server-wide `solidb-backup` | 03:00, 11:00, 19:00 UTC | the same Storage Box, `solisoft-ovh-backups/`, plain | 30 days | every database on the server (set up from `pdfx/deploy/systemd/`, not from here) |

A deploy **stops before its migrations** when the snapshot fails, is empty,
or less than 1 GB is free (`release.sh` `snapshot`; tried against a real SoliDB:
a wrong password stops it with "the database snapshot failed: nothing
deployed", and the site keeps pointing at the previous release).

The nightly copy (`deploy/db-backup.sh`, units in `deploy/systemd/`) does not
depend on the server-wide one, which was reported failing (below):

- `solidb-dump` of the `score` database with the site's own credentials
  (`SOLIDB_*` in the site's `.env`), gzipped; refused when the dump fails or is
  empty;
- encrypted with **gpg to the owner's public key** (`/etc/score-backup.pub.asc`).
  The private key is never on the server: a stolen server or box gives no data
  away — and **a lost private key makes every copy unreadable**, so keep two
  copies of it (password manager + offline);
- sent to the box as `.part`, renamed only when the box's SHA-256 is the one
  sent; pruned only after a successful send;
- `score-db-backup-check.timer` (08:00 and 20:00 UTC) reads **the box**, not the
  server's disk: a newest copy older than 26 h, no copy, or a box out of reach
  sends an alert to the site's own `SOLI_NOTIFY_WEBHOOKS` (Slack, Teams,
  Discord, Google Chat, or the app's event JSON) and `SOLI_NOTIFY_EMAILS`
  (through `SOLI_SMTP_*`) — see "Health, errors and alerts" for setting them.
  A failed nightly run alerts at once (`OnFailure=`);
- optional `HEALTHCHECK_URL` (healthchecks.io or alike): pinged on each run, it
  alerts by itself when the pings stop — the case the server cannot report,
  being down.

Why the Storage Box: it is already rented (u452313), it is at another provider
(Hetzner, Germany) than the server (OVH), and it speaks SSH. A **sub-account**
keeps score's copies apart: it sees only its own directory, so the server-wide
job's purge cannot remove them, and its key can do nothing else.
`tests/deploy/db_backup_test.sh` plays the script against a box simulated in a
directory (CI runs it).

### Turning it on (once, in order)

On your workstation — the key pair, kept by you:

```bash
gpg --quick-gen-key 'score backups <you@example.com>' future-default default never   # asks a passphrase
gpg --armor --export 'score backups' > score-backup.pub.asc
gpg --armor --export-secret-keys 'score backups' > score-backup.SECRET.asc            # into the password manager, then delete
scp score-backup.pub.asc rocky@<server>:/tmp/
```

On Hetzner (Robot › Storage Box u452313 › Sub-accounts): create one, base
directory `score`, SSH support on, external reachability on. Note its name
(`u452313-subN`).

On the server, as rocky:

```bash
ssh-keygen -t ed25519 -N '' -C score-backup -f ~/.ssh/id_ed25519_score_backup
cat ~/.ssh/id_ed25519_score_backup.pub | ssh -p23 u452313-subN@u452313-subN.your-storagebox.de install-ssh-key
ssh-keyscan -p 23 u452313-subN.your-storagebox.de >> ~/.ssh/known_hosts
ssh -p23 -i ~/.ssh/id_ed25519_score_backup u452313-subN@u452313-subN.your-storagebox.de ls   # answers, no password
```

Then as root:

```bash
sudo bash /home/rocky/sites/score.solisoft.net/deploy/systemd/install-backup.sh
sudo install -m 0644 /tmp/score-backup.pub.asc /etc/score-backup.pub.asc
sudo install -m 0640 -g rocky /home/rocky/sites/score.solisoft.net/deploy/systemd/score-backup.env.example /etc/score-backup.env
sudo vi /etc/score-backup.env           # STORAGE_HOST=u452313-subN@u452313-subN.your-storagebox.de (and HEALTHCHECK_URL)
sudo systemctl start score-db-backup.service && journalctl -u score-db-backup -n 30 --no-pager
sudo systemctl start score-db-backup-check.service && journalctl -u score-db-backup-check -n 5 --no-pager
sudo -u rocky bash -c 'set -a; . /etc/score-backup.env; /usr/local/lib/score/db-backup.sh alert "test alert, ignore"'
sudo systemctl enable --now score-db-backup.timer score-db-backup-check.timer
systemctl list-timers 'score-db-backup*'
```

The first run must end with `done: score-….jsonl.gz.gpg (1 daily, 1 monthly on the box)`,
the check with `ok: newest copy …`, and the test alert must arrive. A new
`db-backup.sh` reaches `/usr/local/lib/score` only when `install-backup.sh`
runs again.

### Restore

Writes made since the copy are lost, and `restore-db` drops and refills every
collection the copy holds (indexes included: they travel in the dump). Say so
on the site before, if it is up.

From a **deploy snapshot** (a migration went wrong; plain, on the server):

```bash
R=/home/rocky/releases/score.solisoft.net/release.sh
$R status                                   # the snapshots
$R restore-db /home/rocky/backups/score.solisoft.net/<id>.jsonl.gz --yes
soli-proxy restart -c /home/rocky/proxy.conf score
curl -s https://score.solisoft.net/health/deep          # {"status":"ok"}
```

From a **nightly copy** (encrypted, on the box):

```bash
# 1. on the server: which copies, and bring one back (still encrypted)
sudo -u rocky bash -c 'set -a; . /etc/score-backup.env; /usr/local/lib/score/db-backup.sh list'
sudo -u rocky bash -c 'set -a; . /etc/score-backup.env; mkdir -p ~/restore; /usr/local/lib/score/db-backup.sh fetch score-<stamp>.jsonl.gz.gpg ~/restore'

# 2. on your workstation (the private key): decrypted in transit, never stored in clear off the server
ssh rocky@<server> 'cat ~/restore/score-<stamp>.jsonl.gz.gpg' | gpg -d \
  | ssh rocky@<server> 'umask 077; cat > ~/restore/score-<stamp>.jsonl.gz'

# 3. on the server: what the copy holds, per collection — compare with what you expect
gunzip -c ~/restore/score-<stamp>.jsonl.gz | python3 -c 'import sys,json,collections
c=collections.Counter(r["_collection"] for r in map(json.loads,sys.stdin) if r.get("_type")=="document")
[print(f"{k:28} {v}") for k,v in sorted(c.items())]'

# 4. restore, restart, check, and remove the clear copy
/home/rocky/releases/score.solisoft.net/release.sh restore-db ~/restore/score-<stamp>.jsonl.gz --yes
soli-proxy restart -c /home/rocky/proxy.conf score
curl -s https://score.solisoft.net/health/deep
rm ~/restore/score-<stamp>.jsonl.gz
```

**The server is gone:** on the new one, SoliDB, the `score` database and its
user (`prod-db.yml` `setup` / `own-user`), the site's `.env` from the
server-wide `sites-*.tar.gz` (or rebuilt by hand), a deploy — which runs the
migrations on the empty database — then steps 1–4 with the new server's key
added to the sub-account (`install-ssh-key`). Without SoliDB's `score`
database at all, `solidb-restore … --create-database` creates it.

Tried end to end against a local SoliDB 2.15: 749 records (27 collections,
54 indexes) dumped, encrypted, sent, every collection dropped, fetched,
decrypted, restored — the same count in every collection, the unique index on
`users.email` back.

### The server-wide `solidb-backup.service` is failing

It is not this repository's: it is installed from `pdfx/deploy/systemd/`
(`backup-databases.sh`, run as root, `/etc/solidb/backup.env`), and dumps every
database of the server — `score` included — to `solisoft-ovh-backups/` on the
Storage Box. On the server:

```bash
hostname; ls /home/rocky/sites                       # the server you think it is (pdfx.fr, crm, score… on it)
systemctl status solidb-backup.service solidb-backup.timer --no-pager
systemctl show solidb-backup.service -p Result -p ExecMainStatus -p ActiveEnterTimestamp
journalctl -u solidb-backup -n 120 --no-pager
```

Then, by what the log says (its messages are in French):

| Log line / `Result` | Cause | Check / fix |
|---|---|---|
| `authentification SoliDB refusee` | the admin password in `/etc/solidb/backup.env` is not SoliDB's any more | `sudo grep -c ^SOLIDB_ADMIN_PASSWORD= /etc/solidb/backup.env`; try it: `curl -s -X POST http://127.0.0.1:6745/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"…"}'` |
| `Failed to exec ssh: Permission denied` (no AVC in `ausearch`) | SELinux: the script lost its `bin_t` label | `ls -Z /usr/local/lib/soli/`; `sudo semanage fcontext -l \| grep /usr/local/lib/soli`; `sudo restorecon -Rv /usr/local/lib/soli` |
| `mkdir … refuse par la box (quota ?)`, dumps `en echec` | the Storage Box is full: 30 days × 3 runs × every database (one is ~24 GB gzipped) | `sudo ssh -p23 -i /root/.ssh/id_ed25519_storage u452313@u452313.your-storagebox.de df -h`; `… du -s solisoft-ovh-backups`; lower `KEEP_REMOTE_DAYS` or the timer to once a day, or a larger box |
| `Result=timeout` | `TimeoutStartSec=3600` passed (the largest dump streamed over SSH takes over an hour) | `journalctl -u solidb-backup \| grep -E 'envoye\|ECHEC'` timings; raise `TimeoutStartSec` in the unit (`systemctl edit solidb-backup`) |
| `Host key verification failed` | the box's host key is not in root's `known_hosts` | `sudo ssh-keyscan -p 23 -H u452313.your-storagebox.de \| sudo tee -a /root/.ssh/known_hosts` |
| `command not found: solidb-dump`, `aucun dump valable envoye` | `solidb-dump` not in `/usr/local/bin`, or older than SoliDB | `command -v solidb-dump; solidb-dump --version; solidb --version` |
| `cle de la Storage Box introuvable`, `backup.env introuvable` | a file moved | `sudo ls -l /root/.ssh/id_ed25519_storage /etc/solidb/backup.env` |

Run it once by hand after a fix: `sudo systemctl start solidb-backup.service;
journalctl -u solidb-backup -n 30 --no-pager`. **Know that a database whose
dump fails is only a warning** there (`<db> : dump … en echec, ignore`): the
run succeeds as long as one database was sent, so `score` can be missing while
the unit is green — check `journalctl -u solidb-backup | grep ' score '` and
`sudo ssh -p23 -i /root/.ssh/id_ed25519_storage u452313@u452313.your-storagebox.de ls solisoft-ovh-backups/$(date -u +%Y/%m/%d) | grep '^score-'`.
Fixes to that script belong in the pdfx repository; score's nightly copy above
does not wait for them.

## Client addresses (the per-address limits)

The sign-in, sign-up and reset throttle (`AUTH_ATTEMPTS_PER_IP`, 15 in 5
minutes), the account e-mails' limit (`AUTH_EMAILS_PER_IP`, 20 an hour) and
the OAuth server's open endpoints (`OAUTH_REGISTRATIONS_PER_IP_HOUR`, 600
registrations an hour; `OAUTH_TOKEN_CALLS_PER_IP_MINUTE`, 600 token calls a
minute; `OAUTH_REVOCATIONS_PER_IP_MINUTE`, 300 revocations a minute — raise
them in `.env` if a hosted MCP client is refused with a 429)
count requests per client address (`client_ip(req)`, the rate limiter). The
app only sees soli-proxy, on `127.0.0.1`: **without the lines below, every
visitor is the same address**, and 15 sign-ins or 20 e-mails in the window
lock everyone out.

A request reaches the app through Cloudflare, then soli-proxy. Cloudflare
puts the visitor's address in `CF-Connecting-IP` (and appends it to
`X-Forwarded-For`); soli-proxy connects from `127.0.0.1`. So:

```bash
cat >> .env <<'ENV'
# Read forwarded headers, only from soli-proxy on this host.
SOLI_TRUST_PROXY=1
SOLI_TRUSTED_PROXIES=127.0.0.1,::1
# The visitor's address, as Cloudflare sends it (read before X-Forwarded-For).
SOLI_CLIENT_IP_HEADER=cf-connecting-ip
ENV
```

Then `soli-proxy restart -c /home/rocky/proxy.conf score`.

- `CF-Connecting-IP` is only as good as the guarantee that requests come
  through Cloudflare: a client reaching the server's address directly can set
  it to anything, and gets a fresh identity per request. Allow ports 80/443
  to Cloudflare's ranges only (https://www.cloudflare.com/ips/), or, if the
  site is ever served without Cloudflare, drop `SOLI_CLIENT_IP_HEADER`: the
  address is then the right-most `X-Forwarded-For` entry, the one soli-proxy
  adds.
- The counts live in each worker process's memory: a deploy or a restart
  starts them again, and with two workers a client may get up to twice the
  limit. The AI caps and the invitations' cap are kept in the database
  instead, and survive both.
- `prod-db.yml`'s `inspect` action reports the three as `<set>`/`<unset>`.

## Health, errors and alerts

- `/health` is liveness (the process answers; soli-proxy's slot check).
  `/health/deep` is readiness: 200 when the database answers a one-row read
  and no job waits more than 30 minutes past its time, else 503 with
  `{"status":"not ready","problems":[…]}` (`database not configured`,
  `database unreachable`, `job queue unreadable`, `N job(s) waiting past
  their time`). The details go to the site's log, not the page.
- `.github/workflows/uptime.yml` probes `/health/deep` every 15 minutes from
  GitHub; a failed run is mailed by GitHub to whoever receives Actions
  notifications for the repository (Settings › Notifications › Actions).
- Mail that fails to leave (confirmation, password reset, invitations) is
  logged as `[WARN] <purpose> email could not be sent error=…`.

The error tracker (`/__soli/errors`, also `/__soli/jobs` and
`/__soli/slow_queries`) records every 500 already, but answers 404 in
production until credentials are set, and nobody is told of a new error until
a destination is set. Add to the server's `.env`
(`/home/rocky/sites/score.solisoft.net/.env`), then redeploy or
`soli-proxy restart -c /home/rocky/proxy.conf score`:

```bash
cat >> .env <<'ENV'
# /__soli/errors, /__soli/jobs, /__soli/slow_queries: Basic auth for a
# browser, the token as "Authorization: Bearer …" for scripts.
SOLI_ADMIN_USER=ops
SOLI_ADMIN_PASSWORD=<openssl rand -hex 24>
SOLI_ADMIN_TOKEN=<openssl rand -hex 32>
# Who hears of a new, regressed or spiking error, or a new slow query.
# Either or both; comma-separated lists.
SOLI_NOTIFY_EMAILS=<your address>
SOLI_NOTIFY_WEBHOOKS=<a Slack / Teams / Discord / Google Chat incoming webhook URL>
# Optional: the sender (default SOLI_SMTP_FROM) and the links' base URL
# (default https:// + the first SOLI_APP_HOSTS).
SOLI_NOTIFY_FROM=Score alerts <no-reply@solisoft.net>
SOLI_NOTIFY_URL=https://score.solisoft.net
ENV
chmod 600 .env
```

`SOLI_ERRORS_USER` / `SOLI_ERRORS_PASSWORD` / `SOLI_ERRORS_TOKEN` gate
`/__soli/errors` alone, if the jobs and slow-query pages should stay closed.
Notification e-mails go through the app's own SMTP settings (`SOLI_SMTP_*`
above). See `docs/observability.md` (Error tracking, Notifications).
Actions › production database › Run workflow › `inspect` reports which of
these are set (`<set>` / `<unset>`, never their values).
- The players' sounds, `public/soundfonts/MuseScore_General.sf3` (38 MB),
  are not in git: the workflow fetches them with `deploy/soundfont.sh`
  before its rsync. A local checkout runs that script once.

## The built-in orchestra (#1040)

Twenty-four sampled instruments, one SF3 bank each (108 MB in all), made from
VSCO 2 Community Edition (CC0) and the Salamander Grand Piano (CC BY 3.0) by
`scripts/sounds/build.py`. They are **not in git and not in a release's
upload**: they are on the server once, in
`/home/rocky/shared/score.solisoft.net/sounds/`, and every release gets them
as hard links in `public/soundfonts/orchestra/` (`release.sh` `link_sounds`)
— links, because the static server reads nothing outside `public/`, and a
link costs no disk.

```
/home/rocky/shared/score.solisoft.net/sounds/flute.e8ad2a5d3024f0b7.sf3   uploaded once
/home/rocky/releases/score.solisoft.net/<id>/public/soundfonts/orchestra/flute.e8ad2a5d3024f0b7.sf3   the same file
```

What is in git is the manifest, `public/soundfonts/orchestra.json`: each
instrument's file, digest and size, the sounds it plays, and the two
libraries' versions, checksums and licences. A file's name carries its
digest and the players ask for it with `?v=<digest>`, so it is served
`Cache-Control: public, max-age=31536000, immutable`; a bank made again is
another address, and the old one stays for the releases that still name it.

To make them, and to put them on the server (by hand, when the manifest
changes — a deploy stops for nothing here: without a bank, its instrument
plays the General MIDI sounds, and the deploy's log says how many are
missing):

```bash
scripts/sounds/fetch.sh          # the two libraries (3 GB) and a Python with numpy + soundfile, in ~/.cache/score-sounds
scripts/sounds/build.py          # the 24 banks into ~/.cache/score-sounds/dist, and the manifest
scripts/sounds/link.sh           # into this checkout's public/soundfonts/orchestra/, for `soli serve`
git add public/soundfonts/orchestra.json && git commit …
HOST=<the server> deploy/sounds-upload.sh    # checks the digests, rsyncs what is not there, links the live release
```

`build.py --only flute,oboe` makes those again and keeps the others' entries;
the same samples make the same bytes, so an instrument that did not change
keeps its address. `SCORE_SOUNDS_SRC` and `SCORE_SOUNDS_DIR` move the
libraries and the banks elsewhere than `~/.cache/score-sounds`. The upload
may run before or after the deploy that brings a new manifest.

- **Cloudflare** caches by file extension, and `.sf3` is not one it knows:
  until a Cache Rule says "eligible for cache" for `/soundfonts/*`
  (Caching › Cache Rules; edge TTL: respect origin), every first download
  comes from the server. The browsers keep the files either way (Cache
  Storage, `eui-score-sounds`).
- The Salamander piano's licence asks for its credit: it is in the mixer
  (the Sounds line, and the piano's strip) and on the site's credits line.
  `tests/js/orchestra.test.mjs` holds the manifest to it.
- CI and the specs need none of the banks: `tests/fixtures/sounds/` holds a
  9 kB instrument (`build.py --fixture tests/fixtures/sounds`).

## On GitHub (once)

| Name | Kind | Value |
|---|---|---|
| `DEPLOY_HOST` | secret | the server's address |
| `SSH_DEPLOY_KEY` | secret | a private key allowed to log in as the deploy user |
| `SSH_KNOWN_HOSTS` | secret | `ssh-keyscan <host>` output |
| `DEPLOY_USER`, `DEPLOY_SITES_DIR`, `DEPLOY_PROXY_CONF`, `DEPLOY_DOMAIN`, `DEPLOY_APP` | variables | only if the defaults (`rocky`, `/home/rocky/sites`, `/home/rocky/proxy.conf`, `score.solisoft.net`, `score`) are wrong |
| `RUNNER_LABELS` | variable | `["self-hosted","linux","x64","docker"]` to run CI on our runner on rocky-build; unset, GitHub's `ubuntu-latest` — see [RUNNERS.md](RUNNERS.md) (#1113) |

## The browser engraver

`public/eui-score/` is built from the `eui-score` crate by `wasm/build.sh`
(needs the EUI checkout beside this one, the `wasm32-unknown-unknown`
target and `wasm-bindgen-cli` 0.2.126) and committed: rebuild it when the
engraver changes, and commit the three files.

## Locally

`proxy/sites/score.solisoft.test` links to this project and `app.infos`
here names it `score.solisoft.test`: soli-proxy serves it at
https://score.solisoft.test.
