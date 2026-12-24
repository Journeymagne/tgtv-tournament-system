# Linux release deployment

## Website analytics

Umami runs independently in `/app/ktcompanion-analytics`, with its own PostgreSQL
volume and a digest-pinned container image. Nginx injects the tracker into all
services' HTML. Preserve its two includes in the public HTTPS site and its map
in `/etc/nginx/conf.d/ktcompanion-analytics.conf` when updating Nginx; normal
application releases require no analytics configuration changes.
See [installation, dashboard and backups](../deploy/umami/README.md).

## Upgrading to 1.4.0

Release 1.4.0 includes migrations 057–060; 056 is intentionally reserved.
Migration 058 moves existing tables out of public. Before a production switch,
verify a PostgreSQL backup and stop every old writer. The normal deployment
starts the compatible monolith and runs these migrations. Older code cannot
be restarted against the moved schema; automatic rollback remains disabled
when migration code changes. See [service separation](service-separation.md)
for the optional seven-process deployment and role provisioning.

## Deployment wrapper

Run the existing entry point on the Linux host as the same user that owns the
app's PM2 process. It requires Node.js 22+, npm, Git, tar, flock and PM2. The
external environment file must exist before starting. No new application
environment variables or database migrations are required by this change.

```sh
bash update_tgtv-ts.sh production
bash update_tgtv-ts.sh production --ref v1.4.3
bash update_tgtv-ts.sh production --ref <full-sha>
bash update_tgtv-ts.sh staging
bash update_tgtv-ts.sh staging --prepare-only
```

Production uses `main`, `/app/Repos/tgtv-tournament-system`, `/app/tgtv-ts`,
`tgtv-app` and `/app/tgtv-ts.env`. Staging uses `feat/tournament-system-mvp`,
the `-staging` directories/process and `/app/tgtv-ts-staging.env`.

Without `--ref`, the script requires a clean repository, fetches the selected
branch and accepts only a fast-forward to the exact remote tip. With `--ref`,
it checks out that tag or commit (detached HEAD), refuses refs that are not
ancestors of `origin/<branch>`, and deploys that tree. Only committed files
enter a release (`git archive`); ignored local files are not deployed, and
neither are the folders marked `export-ignore` in `.gitattributes` (`design/`,
`review/`, `test/`, `.github/`). A path the running release needs must never
get that attribute; `test/unit/release-archive.test.js` guards the list. The
wrapper holds an OS lock across the whole operation. Do not invoke
`scripts/deploy-release.js` directly. For the first upgrade, update the copy
of `update_tgtv-ts.sh` used on the host too: an old copy still uses the old
stop/install/start sequence.

## GitHub Actions (production)

CI runs on every push and pull request to `main` (`.github/workflows/ci.yml`).

Production deploy (`.github/workflows/deploy.yml`) runs when a tag matching
`vMAJOR.MINOR.PATCH` is pushed (for example `v1.4.3`). It waits until CI has
succeeded for that commit, SSHs to the VM, runs
`update_tgtv-ts.sh production --ref <sha>` (using the wrapper from that commit),
then runs the reusable `post-deploy.yml` workflow. The production workflow only
succeeds after all post-deployment checks pass; a failed check leaves the deployed
app running and marks the workflow failed for investigation.

The checks cover all menu applications (tournaments/calendar, Combat Lab,
initiative, activation tracker, Studio, Dice Generator, FAQ, Know Thy Kill Team,
tierlists), account and map pages, all eight backend services, referenced
same-origin JavaScript/CSS and both public changelogs. Responses must have the
right status, MIME type, page identity or JSON shape, service name and release ID
matching the deployed commit. Umami dashboard, heartbeat and tracker are also
checked. HTTP checks retry transient failures and collect all failures into the
Actions job summary and a report artifact retained for 14 days. A six-minute
internal time budget records unfinished checks as failures, leaving time to save
diagnostics before the ten-minute job deadline.

These are anonymous GET checks; they do not create production data, accounts,
sessions or analytics events. Private APIs must return a JSON authentication
error. Browser interactions and authenticated editing are covered by the existing
pre-deployment tests rather than writing test records into production.

To check the current installation without a deployment, run **Post-deploy
application checks** manually in Actions, passing the full deployed commit SHA
(not necessarily the current `main` SHA). Set the optional `release_tag` to also
require that version in both public changelogs. A tag deployment supplies both
values automatically. The entire tag workflow, including these checks, remains
inside the production deployment concurrency group.

### One-time GitHub setup

1. Create a GitHub Environment named `production` (optional protection rules
   can stay empty for a solo maintainer).
2. Repository or environment **secrets**:
   - `DEPLOY_HOST` — VM hostname or IP
   - `DEPLOY_USER` — SSH user (typically `root`)
   - `DEPLOY_SSH_KEY` — private key (PEM), full file contents
   - `DEPLOY_KNOWN_HOSTS` — output of `ssh-keyscan -H <host>`
3. Optional repository **variable** `DEPLOY_HEALTH_URL` (default
   `https://ktcompanion.ru/` if unset). Checks use its origin for all app routes.
   `DEPLOY_ANALYTICS_URL` optionally overrides the Umami origin (default
   `https://stats.ktcompanion.ru/`).

### SSH key on the VM

Generate a dedicated deploy key pair (on a trusted machine or on the VM),
install the **public** key in that user's `authorized_keys`, and put only the
**private** key into `DEPLOY_SSH_KEY`. Restrict the key to what you need; the
deploy user must be able to run the existing update script (git fetch via the
host's GitHub SSH setup, pm2, flock, etc.).

```sh
ssh-keygen -t ed25519 -f tgtv-github-deploy -C "github-actions-deploy" -N ""
# public → ~/.ssh/authorized_keys on the VM
# private → GitHub secret DEPLOY_SSH_KEY
ssh-keyscan -H YOUR_HOST
# → GitHub secret DEPLOY_KNOWN_HOSTS
```

### Release flow

```sh
git push origin main
# wait until Actions → CI is green for that commit
git tag v1.4.3
git push origin v1.4.3
# Actions → Deploy production
```

Manual deploy on the host remains supported (`bash update_tgtv-ts.sh production`
or with `--ref`).

### Release backups on the owner's Windows computer

After all production smoke checks pass, the tag workflow creates a fresh complete
main PostgreSQL database dump using the tagged release's
`scripts/create-release-backup.js`. It runs under the deployment lock, checks the
active healthy release/SHA and database container identity, verifies every archive
entry and computes SHA-256. Only after verification does it publish
`/app/tgtv-ts-shared/work/release-backups/index.json` and retain the two latest
complete snapshots. Backup data stays on the server; GitHub receives metadata
only. Existing daily/FTP backups are independent.

On the Windows computer, install once as the normal user with access to the
existing `tgtv-server` SSH alias:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-local-backups.ps1
```

This prepares `Y:\Backups\KTCompanion` for a single copy at release completion.
The installer removes the previous `KTCompanion-BackupSync` task; it does not
create scheduled tasks, background polling or logon triggers.

After the production deployment, smoke checks and server backup job succeed,
the release operator runs the local command once:

```powershell
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File Y:\Backups\KTCompanion\Sync-Backups.ps1 -BackupRoot Y:\Backups\KTCompanion
```

Then check `last-sync.json`: it must include the deployed full commit SHA and no
more than two verified snapshots. When a release happens while this PC is
unavailable, perform this copy explicitly when it becomes available; no task runs
by itself later. Downloads are staged and verified by size/SHA-256 before older
managed snapshots are removed. Connection failures leave verified copies intact.
The local folder ACL remains limited to the user, administrators and SYSTEM.

Manual deployments can publish the same backup under the deployment lock by
running the release script with the full checked commit SHA. This does not make
schema-incompatible code rollback safe; restore drills should use a separate
empty database with PostgreSQL 16+ tools.

## Preparation and switch

1. Create a timestamp/commit release directory. Read the external `.env` as data,
   copy it with mode `0600`, and set `NODE_ENV=production`.
2. Copy the previous calculator build. Install the small root dependency set
   with `npm ci --omit=dev --ignore-scripts`, then run root `postinstall` once.
   The live release's dependencies and build files are never modified.
3. Validate server module imports, configuration, static pages and the complete
   calculator build fingerprint. This does not start a server, connect to the
   database, run migrations or send email.
4. For a normal deployment, stop the named PM2 process, switch the current
   symlink and start the candidate by its absolute `server.js` path and cwd.
5. For up to 60 seconds, check `/`, `/api/me`, `/combat` and
   `/combat/api/health` against the local listener. With `COMPANION_ORIGIN`,
   requests use its host header to avoid canonical-host redirects. Check HTML,
   JSON, calculator readiness, the `X-KT-Release` response header and PM2's
   script path. Only then save the PM2 process list.

`--prepare-only` performs steps 1–3 and leaves the app running. It still updates
the repository, installs/builds and writes the candidate/cache, but does not
switch the app or run migrations. A later normal deployment prepares its own
release; it does not implicitly activate an earlier prepared directory.

This removes install/compile time from downtime. The single PM2 fork process
still has a short restart gap, plus the time needed for startup migrations.
It is not a zero-downtime/cluster deployment. Custom PM2 cluster setups are
rejected before stopping anything. This wrapper owns the fork process settings
(Node interpreter, 10-second shutdown grace, automatic restart and log paths);
move any required application settings into the external `.env` before adopting
it. Nginx, PostgreSQL and other PM2 processes are not reconfigured.

## Files and caches

For production, the resulting layout is:

```text
/app/tgtv-ts                         -> current release
/app/tgtv-ts-releases/<id>/          source, .env, node_modules, build, .release.json
/app/tgtv-ts-releases/legacy-<id>/   preserved original app directory
/app/tgtv-ts-shared/work/           shared runtime files and PM2 logs
/app/tgtv-ts-cache/<fingerprint>/    calculator node_modules snapshot
/app/tgtv-ts-cache/build-companion/  calculator build uploaded by the release workflow
/app/tgtv-ts.env                    external configuration for the next release
/app/tgtv-ts.update.lock            lock file (lock released automatically on exit)
```

On the first switch, the old physical app directory becomes `legacy-<id>`;
its existing `work/` is moved to shared storage after the old process stops.
Old and new releases use a shared `work` link. Other legacy files stay in the
preserved directory. Persistent application data remains in PostgreSQL.
Store external resources such as `COMBAT_REFERENCE_DIR` outside release folders.

The build cache includes input and output hashes, so a missing/corrupt artifact
rebuilds. The dependency cache is separate: package/lockfile contents (excluding
only release version fields), Node/npm version, OS/architecture and npm options
form its key. A stamp checks installed direct package versions and npm's hidden
lockfile before reuse. It is not a full integrity scan of every installed file.
Dependencies are copied, never hard-linked/shared across writable releases.
The first required build after this upgrade creates a dependency stamp/cache.

The release workflow builds the calculator on its own GitHub runner, with the
Node.js version of the production server, and uploads it to
`/app/tgtv-ts-cache/build-companion/`. The server uses that build when its
fingerprint matches the release sources and builds on its own only otherwise.
On 25 December 2026 a build on the server ran out of memory and stopped the
release of 1.10.44 before the switch.

After a successful deployment, release cleanup retains the current directory and
the two most recent older releases with a `healthy` manifest. Other recognized
releases, including abandoned preparations, are removed. Preparation-only and
failed deployments never trigger cleanup. PM2 cwd/script references and physical
`work` storage are protected; unknown entries and symlinks are skipped. Cleanup
errors warn without rolling back a healthy release. Shared data, external env,
Docker volumes and build caches are outside this cleanup scope.

For daily cleanup even when no deployment completes, install the checked utility
outside the versioned releases and enable the supplied production systemd timer:

```bash
install -d -m 700 /app/tgtv-ts-shared/bin
install -m 700 scripts/prune-releases.js /app/tgtv-ts-shared/bin/prune-releases.js
install -m 644 deploy/tgtv-release-cleanup.service deploy/tgtv-release-cleanup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now tgtv-release-cleanup.timer
```

Refresh the installed utility when its source changes. The timer and manual runs
use the deployment lock, so cleanup cannot overlap preparation or activation. A
busy lock skips that timer run. Before deleting anything, inspect a dry run:

```bash
flock -n /app/tgtv-ts.update.lock env TGTV_DEPLOY_LOCKED=/app/tgtv-ts node /app/tgtv-ts-shared/bin/prune-releases.js /app/tgtv-ts --dry-run
```

Replace `--dry-run` with `--apply` to execute the plan. The utility revalidates the
current link and candidate identities, removes nested symlinks without following
them, and records plans/deletions in shared `work/release-cleanup.jsonl`. It refuses
cleanup when the current manifest is not healthy. Keeping a previous directory
does not make database-incompatible rollback safe. Budget space for three retained
releases, a new candidate and separate cached build tools.
The new PM2 logs are `tgtv-ts-shared/work/tgtv-app.out.log` and `.err.log`.
Historical PM2 logs remain at their previous location.

## Failure and recovery

Preparation errors leave the running app untouched. `.release.json` records the
phase and previous release path, without environment values or credentials.

After switching, startup/readiness failure restores the previous release and
its environment automatically **only if migration files and the migration
runner are identical**. A failure before starting the candidate can also restore
the previous release, since candidate migrations have not run. A failed deploy
still exits nonzero even when recovery succeeds.

When migration code differs, candidate startup may already have committed some
migrations. The script stops the failed candidate, records
`manual-recovery-required`, and does not start older code against that schema or
restore database data automatically. Keep the usual verified PostgreSQL backup
before deployments involving migrations. Inspect the named process's logs,
the candidate's `.release.json` and the database migration state, then deploy a
forward fix or perform a reviewed recovery compatible with that schema.

If readiness succeeds but writing deployment state or `pm2 save` fails, the
healthy process remains running; fix the persistence problem and run `pm2 save`.
If automatic recovery itself fails, the script reports `recovery-failed`; inspect
PM2 and both release directories before taking further action. SIGINT/SIGTERM
use the recovery path during switching. Power loss or SIGKILL cannot be caught:
inspect the current symlink, saved PM2 state and migrations before restarting.

The checks cover the app's local listener and database-backed API; they do not
verify public DNS, TLS or Nginx. Verify the public site after the host deployment.
