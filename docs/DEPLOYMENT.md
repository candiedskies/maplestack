# Deployment Guide

Operations notes for a production MapleStack host: reverse proxy, process manager, backups and restore checks. Environment variables are listed in [README.md](../README.md#configuration) and `.env.example`.

## Run one app process

Run one MapleStack process against one SQLite database file.

- Rate-limit counters live in memory in `server/security.ts`. They reset on restart and are not shared between processes, so a second process would allow extra attempts. Vote cooldowns, vote counts, sessions and auth tokens are stored in SQLite and are shared by any process that opens the same database file.
- SQLite in WAL mode has one writer. Pointing several app processes at the same file adds lock waits without more write capacity.
- If you need more than one app process later, move rate limits and sessions to a shared store and move the database to a client/server database first.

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

## Backups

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
- All 12 core tables exist.
- Row counts for `users`, `sessions`, `auth_tokens`, `servers`, `votes`, `voter_totals`, `daily_stats`, `view_seen`, `saved_items`, `launch_progress`, `submissions` and `email_outbox`.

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
- **Schema note:** `npm run backup:check` expects the current 12-table schema. A backup made before Task 10 lacks `email_outbox` and fails the core-table check; restore it with the app, which creates the table on startup, or check it with an older script.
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
