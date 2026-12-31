# Deployment Guide

Operations notes for MapleStack. Environment variables are listed in [README.md](../README.md#configuration) and `.env.example`.

## Current deployment: Freebuff Sites (Workers + D1)

MapleStack is published on Freebuff Sites:

- Production: `https://maplestack.freebuff.site` (`published: true`; the old `maplestack-k7mqnq.freebuff.site` redirects there)
- Preview: `https://maplestack-k7mqnq-preview.freebuff.site` (`published: true`)

Each environment has its own D1 database bound as `DB`. The Worker entrypoint is `server/worker.ts`; it uses `env.DB` for data and `env.ASSETS` for static files. Build with `npm run build:site` and deploy the manifest at `dist-worker/manifest.json`. The manifest sets `spa: false` because the Worker does its own SPA fallback, so missing assets return `404` instead of the HTML shell.

- **Tables and seed:** the Worker creates the schema and seeds the 9 starter servers on the first request. The D1 adapter checks `sqlite_master` for `site_settings`, `project_candidates` and `project_stats` and skips the DDL batch on later cold isolates; it checks for seed rows only when needed.
- **Secrets:** add `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS` and optionally `APP_SECRET` and `GITHUB_TOKEN` in Sites → Secrets. Production has the email and admin secrets, passed live flows with disposable accounts, and also has `GITHUB_TOKEN` (saved 2026-12-21; the signed-in Moderation `hasToken` check and a manual scan are still open); preview still needs them. Without the email secrets, public pages work but confirmation/reset delivery fails and rows stay in `email_outbox` for retry. Without `APP_SECRET`, the Worker stores one generated value in D1 `site_settings` (`app_secret`) and reuses it across isolates. `GITHUB_TOKEN` is optional and raises the GitHub limits for project discovery (10 search requests/minute) and stats refresh (60 core requests/hour). An unused `MAINTENANCE_TOKEN` secret in production can be deleted in the Sites UI.
- **GitHub discovery:** production Workers run automatic scans when due (every hour) in the background of API requests other than `/api/health`, guarded by a 10-minute lease in `site_settings`. A site with no API traffic does not scan until the next request or a manual **Scan GitHub now** in Account → Moderation. Approved discoveries go live on the Projects page at once.
- **Project stats refresh:** the same background hook refreshes `project_stats` when due (every hour) in runs of up to 20 stale repositories (oldest first, 4 concurrent `GET /repos/{owner}/{repo}` requests, 5-second timeout), guarded by a 10-minute lease in `site_settings`. Failures keep old stats and a `403`/`429` stops the run early; the next attempt is due after 15 minutes instead of the hourly interval. `GET /api/projects` merges the cache over the bundled snapshot and candidate stats. Staff can see the last refresh result and error in Account → Moderation. A site with no API traffic does not refresh until the next request.
- **Rate limits:** counters are stored in the `rate_limits` table and shared by all isolates that use the same D1 database. Local Wrangler uses `APP_ENV=development` (development cookies, log mailer, no `Secure` prefix); deployed preview and production use production cookies, HSTS and the real mailer.
- **Email retries:** the Worker outbox has no timers. Due messages are sent in `ctx.waitUntil` on API requests other than `/api/health`. A pending email can wait until the next API request.
- **Backups:** `npm run backup:d1` and `npm run backup:d1:check` export and check the Sites D1 databases through Wrangler. The repository secrets `CLOUDFLARE_API_TOKEN` and `D1_BACKUP_PASSPHRASE` are set, but the first manual workflow run on 2026-12-31 failed because the token belongs to a different Cloudflare account than the Sites account; no live D1 backup has run yet. See [D1 backups and restore checks](#d1-backups-and-restore-checks-freebuff-sites). The Node SQLite backup scripts remain for the Node deployment.
- **Host analytics:** Freebuff Sites injects a Cloudflare Web Analytics beacon into HTML. The app's CSP blocks it to match the privacy policy's no-third-party-analytics statement.
- **Local Worker check:** `npm run dev:worker` starts Wrangler with `wrangler.local.jsonc` and a local D1 database. It uses `APP_ENV=development` and prints confirmation/reset links to the Wrangler log. Do not use that config for a public deployment.

## D1 backups and restore checks (Freebuff Sites)

The Sites deployment uses Cloudflare D1, so the Node SQLite backup scripts do not reach it. New D1 tools cover export, restore checking, encryption and a daily workflow:

- `wrangler.d1.jsonc` holds the Sites account ID and the production and preview D1 database IDs. These identifiers are not secrets; the Worker secrets stay in Sites.
- `npm run backup:d1 -- --env production` (or `preview`) runs `wrangler d1 export` for that binding through the Wrangler dev dependency. `--output <file.sql>` chooses the path; the default is `backups/d1/maplestack-<env>-<timestamp>.sql`. The script refuses to overwrite, writes the SQL dump with mode `600`, and requires `CLOUDFLARE_API_TOKEN` in the environment with access to the Sites Cloudflare account.
- `npm run backup:d1 -- --local` exports the local Wrangler D1 database from `wrangler.local.jsonc` and needs no Cloudflare token. Use it to test the tooling.
- `npm run backup:d1:check -- <file.sql>` (or no path for the newest `.sql` file in `D1_BACKUP_DIR` or `backups/d1`) imports the dump into a fresh temporary SQLite database. It checks `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, all 16 required tables and row counts, then removes the temporary database.
- D1 dumps can contain emails, password hashes, session hashes and pending one-time email tokens in `email_outbox`. Keep them private. Never attach a raw dump to a workflow artifact or a public issue.

### Scheduled backup workflow

`.github/workflows/d1-backup.yml` runs daily at 03:15 UTC and on manual dispatch. For production and preview it exports the database, runs the restore check, encrypts the SQL dump with `scripts/d1-backup-crypto.ts` (scrypt + AES-256-GCM), deletes the raw SQL and uploads only the encrypted file as a GitHub Actions artifact kept for 30 days. Add these repository Actions secrets before using it:

- `CLOUDFLARE_API_TOKEN`: a Cloudflare API token that can read and export D1 on the Sites account.
- `D1_BACKUP_PASSPHRASE`: at least 16 characters (use 32+ random characters) for encryption and decryption.

Without both secrets the workflow stops with a clear setup error. Both secrets are set in the repository, but **remote check (2026-12-31):** manual workflow run `53018694261` failed for both production and preview at the export step. Wrangler authenticated the token to a different Cloudflare account than the Sites account ID `6e5a40dd9362fb315de7ecbaad2ca12b` in `wrangler.d1.jsonc`. The encryption and upload steps were skipped, so no backup artifact exists. Live D1 export is blocked until `CLOUDFLARE_API_TOKEN` can read and export D1 on the Sites account. If you cannot create a token for that account, ask Freebuff Sites for a D1 export or snapshot method, or managed backups, and record the answer in `docs/HANDOFF.md`. The daily 03:15 UTC schedule will keep failing until a valid token exists; use **D1 backup → Run workflow** after replacing the secret.

To decrypt an artifact and verify it:

```bash
D1_BACKUP_PASSPHRASE='...' node scripts/d1-backup-crypto.ts decrypt maplestack-production-<run>.sql.enc backup.sql
npm run backup:d1:check -- backup.sql
```

Store `D1_BACKUP_PASSPHRASE` in the team password manager. Without it the encrypted artifacts cannot be restored. Keep at least 7 daily and 4 weekly copies. To restore a dump into D1, use the Cloudflare D1 restore or import path for that environment (for example D1 Time Travel, or import into a scratch D1 database first), run `npm run verify:deploy -- <url>`, and record the drill in `docs/HANDOFF.md`. Keep schema changes additive so a code rollback does not need a data rollback.

**Local check (2026-12-21):** `npm run backup:d1 -- --local` wrote a mode-600 export; `npm run backup:d1:check` restored it with `integrity_check: ok`, 0 foreign-key violations and 16 tables present (9 seed servers, 1 `site_settings` row). Overwrite and incomplete-dump cases exited 1; encryption round trip matched and a wrong passphrase failed. The remote production and preview commands reached Wrangler's authentication check and asked for `CLOUDFLARE_API_TOKEN`; the workflow run result is above.

## Uptime monitoring (Freebuff Sites)

`.github/workflows/uptime.yml` runs every 10 minutes and on manual dispatch. It runs `scripts/uptime-check.ts`, which checks production `GET /api/health` (200 `{"ok":true}`, `no-store`, request id), `/` (200 HTML with `#root`, `no-cache`) and `/api/projects` (200 JSON with projects, `no-store`). Each failed check is retried once. The `/api/projects` request also pumps due Worker background work (email retries, GitHub discovery scans and project stats refreshes) because `/api/health` does not trigger them. Each run makes 3 requests; every 10 minutes is about 13k requests per month, below the Sites limits.

`scripts/uptime-alert.ts` opens one issue titled `Uptime alert: MapleStack production is down`, assigns it to the repository owner, updates the same issue while checks keep failing, and comments on and closes it after a check passes. The workflow also fails the run during an outage. GitHub schedule runs can be delayed and are disabled after 60 days without repository activity; use an external monitor if you need strict paging.

**Local check (2026-12-21):** `node scripts/uptime-check.ts` passed all 3 checks against production; a missing path failed with exit code 1. The alert script opened, updated, commented on and closed an issue in a local mock GitHub API test. A second mock test with GitHub's `state=open` filtering confirmed a passing check with no open issue takes no action.

**Remote check (2026-12-31):** the workflow was pushed to `main` in commit `4563174`. Manual dispatch run `53018692035` passed: the check step passed and the alert step logged `Checks passed and no open alert issue exists.` No issue was created. The 10-minute schedule is now on the default branch; no real outage or live alert issue has been tested yet.

## Rollback runbook (Freebuff Sites)

Use this when a deploy causes errors or breaks a core flow. A code rollback redeploys the last known-good build; it does not undo database changes.

### Known-good record

| Date (UTC) | Commit | Environments | Main assets | Notes |
| --- | --- | --- | --- | --- |
| 2026-12-21 | `3668715` | production (`05:12:09Z`), preview (`18:42:35Z` after rollback drill) | `index-JGEuRSv9.js`, `index-FVPyOnFY.css`, `AccountPage-DMHooay0.js` | Current production and preview build (known good). A clean rebuild reproduced these hashes. Commits after `3668715` are not deployed to production. |
| 2026-12-31 | `4563174` (preview drill only) | preview new deploy `18:42:12Z`; rolled back to `3668715` at `18:42:35Z` | new `index-9FXMKsUf.js`, `index-D_IamJ52.css`; rollback `index-JGEuRSv9.js`, `index-FVPyOnFY.css` | Rollback drill passed. The new build and the rolled-back build each passed all 6 `verify:deploy` checks. The rollback manifest's request hash matched the original `3668715` preview deploy. Production was not changed. |

Update this table after every production deploy with the commit, deploy times, main asset hashes and any schema change.

### Steps

1. Stop further deploys and record the failing commit, time, request IDs and exact error. Confirm the site is on the bad build.
2. Choose the known-good commit from the table. Build it in a clean folder without disturbing the working tree. Run `npm ci` at the repository root first if `node_modules` is missing (for example after a workspace restore):

   ```bash
   mkdir -p backups/rollback/known-good
   git archive <known-good-commit> | tar -x -C backups/rollback/known-good
   ln -s "$PWD/node_modules" backups/rollback/known-good/node_modules
   (cd backups/rollback/known-good && npm run build:site)
   ```

   Keep schema changes additive so older code can still read D1. If a new schema change is not backward compatible, pause and use the D1 restore plan instead.
3. Deploy `backups/rollback/known-good/dist-worker/manifest.json` to **preview** first. Run `npm run verify:deploy -- https://maplestack-k7mqnq-preview.freebuff.site`; it must pass all 6 checks. Confirm the served asset paths match the known-good row, and test a signed-in flow if the incident involved accounts or writes.
4. Deploy the same manifest to production. Run `npm run verify:deploy -- https://maplestack.freebuff.site`; it must pass all 6 checks. Confirm the asset paths match the known-good row and that Projects and the top list load. If the incident involved writes, test one state-changing request with a disposable account and remove the test data.
5. If the rollback fails or data is damaged, restore the newest verified D1 backup (once backups are active) or use D1 Time Travel, then repeat the checks. Do not keep deploying forward on a damaged database.
6. Record the incident and rollback in `docs/HANDOFF.md` and `CHANGELOG.md`. Fix forward on a branch, add a test, and update the known-good table after the next good deploy.

**Verification (2026-12-31):** a clean rebuild of `3668715` reproduced `index-JGEuRSv9.js`, `index-FVPyOnFY.css` and `AccountPage-DMHooay0.js`, matching the production and original preview deploys. `npm run verify:deploy` then passed all 6 checks on production (52 projects, 1 listing) and preview (32 projects, 9 listings). The rollback drill passed on preview: the new `4563174` build deployed at `18:42:12Z` (operation `9ecae626-fc35-4e08-8dff-093a8744891d`) with `index-9FXMKsUf.js` / `index-D_IamJ52.css` and passed 6/6 checks; the `3668715` manifest deployed at `18:42:35Z` (operation `9d86e92c-477d-470b-b655-100209065c87`), restored `index-JGEuRSv9.js` / `index-FVPyOnFY.css` and `AccountPage-DMHooay0.js` (200, immutable), and passed 6/6 checks with preview stats refreshed. The rollback deploy's request hash `6fb714b875b9b43b240059eb45551e85a1f476caec109eb41d1be18b1df88dda` matched the original `3668715` preview deploy. Production stayed at `deployed_at 2026-12-21T05:12:09.700Z` with the same assets and passed 6/6 checks after the drill. A production rollback was not run because production was not changed.

## Run one app process (Node)

Run one Node MapleStack process against one SQLite database file.

- Rate-limit counters live in the `rate_limits` table, so they are shared by any process or Worker isolate that uses the same database and expire after their time window. Vote cooldowns, vote counts, sessions and auth tokens also live in the database. Node SQLite in WAL mode still has one writer; pointing several Node processes at the same file adds lock waits without more write capacity.
- If you need more write capacity later, move the database to a client/server database first. The shared `AppDatabase` interface is the seam for another adapter.

## Reverse proxy example

`deploy/nginx.conf.example` is an nginx example for TLS, HTTP/2, compression, timeouts and client address forwarding. Copy it, replace `maplestack.example` and the certificate paths, and set these app variables:

- `HOST=127.0.0.1` and `PORT=3000` so the app listens only for the proxy.
- `TRUST_PROXY=1` so the app reads the client address from the rightmost valid `X-Forwarded-For` entry.
- `APP_ORIGINS=https://maplestack.example` only when another layer rewrites the `Host` header. With `proxy_set_header Host $host;`, the app's origin check already matches the public origin.
- `APP_BASE_URL=https://maplestack.example` so email links use the public HTTPS origin.

Proxy notes:

- **TLS:** terminate TLS at the proxy. Production cookies use the `__Host-` prefix and `Secure`, so the public site must be HTTPS.
- **HTTP/2:** the example sets `http2 on;` (nginx 1.25.1 or newer). On older nginx use `listen 443 ssl http2;`.
- **Compression:** the example enables gzip for text, JSON, JavaScript and SVG, and sets `gzip_proxied any;` so responses from the app are compressed. Brotli needs the `ngx_brotli` module; add `brotli on;` if it is installed.
- **Timeouts:** connect 5 s, send and read 30 s. The API has no long-lived streams or uploads. Request bodies over 32 KiB are rejected by the app with `413`; the example proxy limit is 64 KiB.
- **Headers:** let the app set security headers. Do not add a second CSP at the proxy; two policies block each other. The app sets its own static cache headers: hashed `/assets/*` files are immutable for a year, while `index.html` and SPA routes use `no-cache`. Do not override these at the proxy.
- **Body size:** keep `client_max_body_size` near the app limit so large requests stop at the proxy.

## Process manager example

`deploy/maplestack.service` is a systemd unit for a single long-running process. Adjust the user, working directory, node path and writable paths for your host.

- `EnvironmentFile` uses `KEY=VALUE` lines. The app itself still reads `process.env` only and does not load `.env` files.
- `WorkingDirectory` must be the repository root: the app serves `./dist` and the default database path is relative.
- `ReadWritePaths` must include the folder that holds `DATABASE_PATH` and its `-wal` and `-shm` files. Create that folder before the first start and give it to the service user, for example `install -d -o maplestack -g maplestack -m 750 /var/lib/maplestack`.
- Start after `npm ci && npm run build`. `ExecStart=/usr/bin/node server/index.ts` with `NODE_ENV=production` is the same as `npm start`, without the npm wrapper.
- On shutdown the app stops the email outbox timer, closes the HTTP server and closes the database. `TimeoutStopSec=15` is longer than the app's 8-second exit timer.
- Logs are JSON lines on stdout and stderr. Each request logs `time`, `level`, `msg`, `requestId`, `method`, `path` (no query string), `status` and `durationMs`, and the `X-Request-Id` response header carries the request id. Error logs include `stack`. Confirmation/reset tokens, passwords, request bodies and email bodies are not logged. Use a process manager or log collector that keeps JSON lines, such as `journald` with `journalctl -u maplestack -o cat`.
- `GET /api/health` returns `200 { "ok": true }` after a cheap SQLite query, or `503 { "ok": false }` when that query fails. The 503 reply has no paths or error detail, so it is safe for a load balancer check.

## Backups (Node SQLite)

These backup steps apply to the Node SQLite deployment only. For the Freebuff Sites D1 deployment, see [D1 backups and restore checks](#d1-backups-and-restore-checks-freebuff-sites).

`npm run backup` runs `scripts/backup-db.ts`. It opens the database through SQLite and uses `VACUUM INTO`, which writes a consistent copy while the app is running in WAL mode. The copy is written to a temporary file, set to mode `600`, then renamed into place. No WAL or SHM files are needed to restore it.

```bash
# Uses DATABASE_PATH (default data/maplestack.db) and BACKUP_DIR (default backups).
npm run backup

# Or choose the exact output path.
npm run backup -- /var/backups/maplestack/maplestack-2026-12-19.db
```

The script stops with an error if the source database is missing or if the target file already exists. It never overwrites a backup.

`npm run backup:check` runs `scripts/restore-check.ts`. It copies one backup file into a temporary folder, opens that copy, and checks:

- `PRAGMA integrity_check` returns `ok`.
- `PRAGMA foreign_key_check` returns no rows.
- All 16 required tables exist (the shared list lives in `scripts/backup-tables.ts`): `users`, `sessions`, `auth_tokens`, `servers`, `votes`, `voter_totals`, `daily_stats`, `view_seen`, `saved_items`, `launch_progress`, `submissions`, `project_candidates`, `project_stats`, `email_outbox`, `rate_limits` and `site_settings`.
- Row counts for those tables.

```bash
# Check a specific backup.
npm run backup:check -- /var/backups/maplestack/maplestack-2026-12-19.db

# Or check the newest .db file in BACKUP_DIR (default backups).
npm run backup:check
```

### Schedule and retention

- **Schedule:** run one backup every day, for example at 03:15 server time. A daily backup plus a manual backup before upgrades or migrations is a reasonable start.
- **Retention:** keep at least 7 daily backups and 4 weekly copies. Remove local backups older than the retention window after a newer backup and its off-site copy succeed.
- **Off-site copy:** copy each finished backup to storage on another host, disk or provider. The database holds email addresses, password hashes, session token hashes and account data. Pending rows in `email_outbox` also hold one-time confirmation or reset link tokens until they are sent or expire. Restrict access, encrypt at rest, and do not put backups in the repository or a public bucket.
- **Schema note:** `npm run backup:check` expects the current 16-table schema. An older backup that lacks newer tables (for example `email_outbox`, `project_candidates`, `project_stats`, `rate_limits` or `site_settings`) fails the required-table check. Restore it with the app, which creates missing tables on startup, or check it with an older script.
- **Secrets:** keep `APP_SECRET` in your secret store, not only in the backup folder. Restoring with the same `APP_SECRET` keeps signed voter cookies and rate-limit fingerprints stable. Sessions are not affected by changing it, because they use random tokens. A new `APP_SECRET` invalidates existing voter cookies and changes the IP and email fingerprints, so voters get new identities and the rate-limit and vote IP checks start fresh.

Example cron entry (adjust paths and user):

```cron
15 3 * * * cd /opt/maplestack && BACKUP_DIR=/var/backups/maplestack /usr/bin/npm run backup >> /var/log/maplestack-backup.log 2>&1
```

A systemd timer can replace cron. Run the off-site copy after the backup finishes, and alert when no new backup file appears for more than 24 hours.

### Restore drill

Run this drill after setup and then monthly:

1. Copy the newest off-site backup to a test machine or temporary folder.
2. Run `npm run backup:check -- /path/to/maplestack-YYYY-MM-DD.db`. Confirm `integrity_check: ok`, `foreign_key_check: 0 violations`, all core tables are present, and counts for `users` and `servers` are close to what you expect.
3. For a full restore to a running host: stop the app process, move the current database and any `-wal` and `-shm` files aside, copy the backup file to `DATABASE_PATH`, set its owner to the app user and mode `600`, then start the app. Any pending `email_outbox` rows resume on startup.
4. Check `GET /api/health` returns `200 { "ok": true }`, load `/toplist`, and sign in with a test account. Confirm counts in `/api/toplist` and `/api/account/state` match before you delete the old files.

The backup and restore-check scripts were verified on a temporary database during Task 9. A drill against a real production host and an off-site copy has not been run yet.

## When `Host` is rewritten

If a tunnel or preview proxy rewrites the `Host` header, state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) fail the origin check with `403`. Set `APP_ORIGINS` to the public browser origin, comma-separated. This is separate from `TRUST_PROXY`, which only controls how the client address is read.
