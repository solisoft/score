# CI on our own runners (#1113)

score's and eui's workflows run on GitHub's `ubuntu-latest` **or** on a runner
container of ours on `rocky-build`, like the other projects (`~/gh-runner`,
one container per repository, labels `self-hosted, linux, x64, docker`). The
switch is a repository variable, so the workflows can be merged before the
runner exists:

```yaml
runs-on: ${{ (github.event.pull_request.head.repo.fork || !vars.RUNNER_LABELS) && 'ubuntu-latest' || fromJSON(vars.RUNNER_LABELS) }}
```

| `RUNNER_LABELS` | Jobs run on |
|---|---|
| unset (today) | GitHub's `ubuntu-latest`, as before |
| `["self-hosted","linux","x64","docker"]` | our runner (a pull request from a fork still goes to GitHub's) |

While the variable is set and the runner is offline, jobs **wait in the queue
without failing** (up to 24 h): delete the variable to get them going on
GitHub's runners again.

## What stays on GitHub's runners, on purpose

- score `uptime.yml`: a probe hosted on our own machines would stop with them,
  and a job waiting for an offline runner never fails, so nobody would be told.
- eui: macOS, Windows and iOS builds; `build-android` (it builds with the
  Android SDK and NDK of GitHub's image); `deny` (`cargo-deny-action` is a
  Docker action, and these runners get no Docker socket).

## What each job installs for itself

The runner is a bare Ubuntu 24.04 container, not GitHub's image. Each job
installs what it lacks, and is a no-op on GitHub's image:

| Job | Brings / checks |
|---|---|
| score `verify` | curl, tar, gzip, coreutils; soli `SOLI_VERSION` (its release's `.sha256`) and SoliDB `SOLIDB_VERSION` (`SOLIDB_SHA256`), version checked after install; `ulimit -n 65535` for SoliDB; Google Chrome (`.deb` from dl.google.com — Ubuntu's chromium is a snap, which does not run in a container) |
| score `engraver` | build-essential, curl, git; Rust stable (`dtolnay/rust-toolchain`). It runs `cargo test` natively: the wasm32 target and wasm-bindgen 0.2.126 are only needed by `wasm/build.sh`, which CI does not run (the build is committed) |
| score `editor` | Node 22 (`actions/setup-node`) |
| score `deploy-scripts` | rsync, gnupg, util-linux (flock) |
| score `deploy`, `prod-db` | openssh-client, rsync, curl; the deploy key is **removed** at the end (`if: always()`) |
| eui (every switched Linux job) | build-essential, pkg-config, libssl-dev, curl, git, rsync, openssh-client, xz-utils; the jobs already install Rust, the wasm32 target and wasm-bindgen-cli 0.2.128 themselves |

## Before anything: the repositories are public

score and eui are **public**, and a self-hosted runner runs whatever a
workflow says. The `fork` test above sends a fork's pull request to GitHub's
runners — but a pull request runs the workflow file **from the pull request**,
so a hostile one can simply edit that line. What actually protects
rocky-build:

1. **Approval for outside contributors** (do it first, for both repos):
   Settings › Actions › General › "Approval for running fork pull request
   workflows from contributors" › **Require approval for all external
   contributors**. Or:

   ```bash
   for r in score eui; do
     gh api -X PUT "repos/solisoft/$r/actions/permissions/fork-pr-contributor-approval" \
       -f approval_policy=all_external_contributors
   done
   ```

   Then read a fork's diff — `.github/` included — before pressing "Approve and run".
2. **No Docker socket and nothing of the host** in these two containers
   (`deploy/runner-score.compose.yml`, `deploy/runner-eui.compose.yml`): unlike
   the private projects' runners, a job there cannot reach the host's Docker,
   which is root on rocky-build.
3. The deploy key lives in the `production` environment's secrets, which a
   pull request never receives, and the deploy jobs delete it from the runner
   when they end.

## Starting the runners on rocky-build

From a workstation with `gh` logged in as an admin of both repositories and
SSH to `rocky-build`, in this checkout. The same as `immo`'s and `loca`'s
(`~/gh-runner/docker-compose.yml`, its `*runner` and `*env` anchors, tokens in
`~/gh-runner/.env`).

```bash
# 0. What is there now (keep a copy of both files).
ssh rocky-build 'cd ~/gh-runner && docker compose ps && cp -p docker-compose.yml docker-compose.yml.before-score-eui && cp -p .env .env.before-score-eui'

# 1. Registration tokens (valid one hour) straight into ~/gh-runner/.env, never printed.
for r in score eui; do
  R=$(echo "$r" | tr a-z A-Z)
  gh api -X POST "repos/solisoft/$r/actions/runners/registration-token" --jq .token \
    | ssh rocky-build "cd ~/gh-runner && IFS= read -r t && umask 077 && printf 'RUNNER_TOKEN_$R=%s\n' \"\$t\" >> .env"
done

# 2. The two services, after the others (under `services:`, the file's last section).
ssh rocky-build 'cat >> ~/gh-runner/docker-compose.yml' < deploy/runner-score.compose.yml
ssh rocky-build 'cat >> ~/gh-runner/docker-compose.yml' < deploy/runner-eui.compose.yml
ssh rocky-build 'cd ~/gh-runner && docker compose config --quiet && echo compose ok'

# 3. Start them.
ssh rocky-build 'sudo mkdir -p /srv/gh/score /srv/gh/eui && sudo chown "$(id -u):$(id -g)" /srv/gh/score /srv/gh/eui'
ssh rocky-build 'cd ~/gh-runner && docker compose up -d runner-score runner-eui && docker compose logs --tail 20 runner-score runner-eui'

# 4. Both must say "online", with the label docker.
for r in score eui; do
  gh api "repos/solisoft/$r/actions/runners" --jq '.runners[] | [.name, .status, (.labels | map(.name) | join(","))] | @tsv'
done
```

If `docker compose config` complains, the `*runner` / `*env` anchors are not
named as in `immo`'s snippet: open `~/gh-runner/docker-compose.yml`, copy an
existing service (`runner-immo`), and change its four lines (name,
`REPO_URL`, `RUNNER_TOKEN`, `RUNNER_WORKDIR`) and its volumes as in the
snippets — keeping out `/var/run/docker.sock`.

## Switching CI over

```bash
# 5. Approval for outside contributors (above), then:
gh variable set RUNNER_LABELS -R solisoft/score --body '["self-hosted","linux","x64","docker"]'
gh variable set RUNNER_LABELS -R solisoft/eui   --body '["self-hosted","linux","x64","docker"]'

# 6. One run each, watched: a pull request, or Actions › Run workflow on a branch
#    (never a push to score's main, which deploys).
gh workflow run "verify & deploy" -R solisoft/score --ref <a branch>
gh workflow run "Build EUI" -R solisoft/eui --ref <a branch>
gh run list -R solisoft/score -L 3
```

The first runs are slower: the Rust caches, Chrome and the apt packages come
down once. A runner runs **one job at a time**: score's five jobs (eui's dozen)
queue one behind the other. If that is too slow, add a second service
(`runner-score-2`, same lines, its own `RUNNER_WORKDIR`) with its own token.

## Back to GitHub's runners

```bash
gh variable delete RUNNER_LABELS -R solisoft/score
gh variable delete RUNNER_LABELS -R solisoft/eui
```

The next runs go to `ubuntu-latest`; a run already waiting for our runner keeps
waiting: cancel it and re-run it (`gh run cancel <id>`, `gh run rerun <id>`).
To stop the containers too:

```bash
ssh rocky-build 'cd ~/gh-runner && docker compose stop runner-score runner-eui'
# and remove them from GitHub: Settings › Actions › Runners › the runner › Remove, or
gh api "repos/solisoft/score/actions/runners" --jq '.runners[] | [.id, .name] | @tsv'
gh api -X DELETE "repos/solisoft/score/actions/runners/<id>"
```
