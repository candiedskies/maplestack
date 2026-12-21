# MapleStack

MapleStack is a fan-made index of open MapleStory projects, developer resources and private servers. It links to source code and public docs only. It hosts no game files, clients, WZ archives or extracted assets.

MapleStory and its assets belong to Nexon. MapleStack is not affiliated with or endorsed by Nexon.

MapleStack source code is released under the [MIT License](LICENSE). See [License and legal](#license-and-legal) for the fan-project disclaimer, privacy policy, terms and contact address.

## Features

| Route | Page | What it does |
| --- | --- | --- |
| `/` | Projects | Browse 32 curated MapleStory projects plus approved GitHub discoveries. Filter by category, language, Saved and search; sort; bookmark projects from cards or the detail modal; open detail modals (deep-linkable with `?project=<repo>`); suggest a project when signed in; see server-refreshed GitHub stats with **Archived** and **No license** badges; and optionally refresh stats in the browser. |
| `/resources` | Resources | Browse 16 curated resources in 6 categories, bookmark resources, use the Saved filter, suggest a resource when signed in, and track a 5-step launch path synced to the account or saved in this browser for guests. |
| `/toplist` | Top list | View ranked servers from the API. Search, filter by era, sort, vote once per server every 24 hours, and follow visit links. |
| `/account` | Account | Register or sign in; see My Stack saved projects, resources and launch progress; see your project and resource suggestions with status, staff note and date; add a server listing; edit owned listings; see hidden status; view 7/30/90-day analytics; remove custom listings; and use Settings to change your password, sign out or delete your account. Staff accounts also see Moderation to review GitHub discoveries, see the last GitHub stats refresh result and error, approve or reject suggestions and hide, restore or delete listings. |
| `/account/confirm` | Email confirmation | Consumes a one-time confirmation link and signs the account in. |
| `/account/reset` | Password reset | Sets a new password from a one-time reset link and signs the account in. |
| `/privacy` | Privacy policy | Explains account email data, session and voter cookies, saved items, launch progress, suggestions, public listings, logs and account deletion. |
| `/terms` | Terms of use | Rules for accounts, server listings, suggestions, votes and views, moderation and copyright or abuse reports. |
| `/owners`, `/owners/confirm`, `/owners/reset` | Redirects | Redirect to the matching `/account*` path and keep the query string, including `?token=...`. |
| `*` | Not found | Shows a real not-found page with links back to Projects, Resources and Top list. |

## Stack

- **Frontend:** React 19, React Router 7, Vite 8, TypeScript, lucide-react, bundled font packages.
- **Backend:** Hono 5, zod and Web Crypto. Node 24 runs the same app with `@hono/node-server` and `node:sqlite`; Cloudflare Workers runs it with D1 (`env.DB`) and static assets (`env.ASSETS`). Passwords use PBKDF2-SHA256 (100,000 iterations, the Cloudflare Workers Web Crypto limit); tokens use SHA-256; voter cookies and IP/email fingerprints use HMAC-SHA256.
- **Email:** Resend REST API through `fetch`. Confirmation and reset emails are queued in the `email_outbox` table, retried with backoff and resumed after a restart. In Node development, email messages print in the API log. On Workers, due retries run in the background of API requests because Workers have no long-lived timers.
- **Database:** Node uses SQLite in WAL mode; Workers use D1. Tables are created on startup, including `rate_limits` so limits are shared across processes or Worker isolates, `project_candidates` for GitHub discoveries and `project_stats` for cached GitHub stats. The 9 starter top-list servers are seeded on startup.
- **GitHub discovery:** the server searches GitHub for MapleStory projects automatically when a scan is due (every 12 hours) and staff can start a scan from Account → Moderation. Approved discoveries go live on the Projects page through `GET /api/projects`. `GITHUB_TOKEN` is optional and raises the GitHub search rate limit.
- **Project stats cache:** the server refreshes stars, forks, issues, language, license, homepage, last push and archived state for curated and approved discovery repos into `project_stats` in scheduled batches and returns them from `GET /api/projects`. After a GitHub rate-limit stop, the next attempt is due after 15 minutes instead of 12 hours. Staff see the last refresh result and error in Account → Moderation. Project cards show **Archived** and **No license** badges from the refreshed state; the detail modal shows **No license** (its status pill covers Archived).
- **Hosting:** Published on Freebuff Sites (Cloudflare Workers + D1): production `https://maplestack.freebuff.site` (the old `maplestack-k7mqnq.freebuff.site` redirects there), preview `https://maplestack-k7mqnq-preview.freebuff.site`.
- **Checks:** ESLint 10 (JavaScript and TypeScript recommended rules, React Hooks and React Refresh), Prettier and Playwright Chromium smoke tests.

## Requirements

- Node.js 24 or newer. Verified with Node `v24.22.1` and npm `11.19.1`. `package.json` declares this with `engines`.
- Node runs the TypeScript server files directly and uses the built-in `node:sqlite` module.
- For browser tests, install Playwright Chromium once with `npx playwright install chromium` (on Linux CI use `npx playwright install --with-deps chromium`).
- `tsc` and lint use two npm aliases: `typescript` resolves to `@typescript/typescript6` for the TypeScript 6.0 API that typescript-eslint requires, and `@typescript/native` resolves to TypeScript 7 for `tsc`. Keep both aliases when updating TypeScript.

## Start locally

```bash
npm ci
```

Start the API in one terminal:

```bash
npm run dev:api
```

Start the Vite frontend in another terminal:

```bash
npm run dev
```

Open `http://localhost:3000`. Vite proxies `/api` requests to the API on `http://127.0.0.1:8787`.

Development defaults:

- Database: `data/maplestack.db` (created on first start, with the 9 seed servers).
- App secret: generated once in `data/.dev-secret` when `APP_SECRET` is empty.
- Email: without `RESEND_API_KEY`, full emails (including confirmation and reset links) print in the API log as `[email:dev]`.
- Frontend URL used in email links: `http://localhost:3000`.

**Important:** The server does not load `.env` files automatically. It reads `process.env` only. Export variables in your shell or set them in your hosting panel. `.env.example` is a template; copying it to `.env` has no effect unless your process manager loads it.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on `0.0.0.0:3000`, with an `/api` proxy to `127.0.0.1:8787`. |
| `npm run dev:api` | API with `node --watch server/index.ts`. |
| `npm run build` | Typechecks client and server, then builds the frontend to `dist/`. |
| `npm run build:worker` | Bundles the Worker to `dist-worker/worker.js` and writes the Sites deploy manifest `dist-worker/manifest.json`. Run `npm run build` first so `dist/` is current. |
| `npm run build:site` | Runs `npm run build` and `npm run build:worker`. |
| `npm run dev:worker` | Builds the site, then starts Wrangler with `wrangler.local.jsonc`, a local D1 database and development cookies/log email. |
| `npm run typecheck` | `tsc --noEmit` for `src` and `server`. |
| `npm run lint` | Runs ESLint over source, server, scripts, tests, `public/theme.js` and config files. Generated `dist/`, `dist-worker/` and `.wrangler/` are ignored. |
| `npm run format:check` | Checks formatting with Prettier. Markdown, `public/`, build output (`dist`, `dist-worker`), `.wrangler`, backups and test reports are ignored. |
| `npm test` / `npm run test:api` | Runs the 28 API tests with `node --test server/api.test.ts`. |
| `npm run test:e2e` | Builds the frontend and runs 13 Playwright Chromium smoke tests with a temporary database and a JSONL fake mail sink. No real email or GitHub request is made. |
| `npm start` | Runs the production server (`NODE_ENV=production node server/index.ts`). It serves `dist/` and the API. |
| `npm run backup` | Writes a consistent SQLite backup with `VACUUM INTO` through `scripts/backup-db.ts`. Uses `DATABASE_PATH` and `BACKUP_DIR` (default `backups`); an optional path argument sets the output file. |
| `npm run backup:check` | Restores a backup to a temporary path and checks integrity, foreign keys and core table counts through `scripts/restore-check.ts`. Uses an optional path argument or the newest `.db` file in `BACKUP_DIR`. |
| `npm run preview` | Vite preview of `dist/` on port 3000. It does not start the API. Use `npm start` for the full production app. |

`npm start` uses POSIX shell syntax to set `NODE_ENV=production`. On Windows, set the variable in your shell or host panel and run `node server/index.ts` instead.

## Configuration

Copy the names from `.env.example` into your environment. Never put secret values in the repository.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `APP_SECRET` | Production | Random dev file | At least 32 characters. Signs voter cookies and derives IP and email rate-limit hashes. Keep it stable; changing it resets signed voter identities and rate-limit fingerprints. On Workers, an explicit `APP_SECRET` is used when set; otherwise a generated secret is stored once in D1 `site_settings`. Set `APP_SECRET` in Sites secrets for explicit control. |
| `DATABASE_PATH` | No | `data/maplestack.db` | Node SQLite file path. Use a persistent disk in production. Ignored on Workers, which use the D1 binding `DB`. |
| `BACKUP_DIR` | No | `backups` | Folder for `npm run backup` output and the default for `npm run backup:check`. Read by the scripts only. `/backups` is gitignored. |
| `PORT` | No | `8787` dev, `3000` production | Listening port. Must be a whole number from 1 to 65535; any other value stops startup. |
| `HOST` | No | `127.0.0.1` dev, `0.0.0.0` production | Listening address. |
| `TRUST_PROXY` | No | On in dev when host is loopback; off in production | Set to `1` behind an HTTPS reverse proxy so the server reads the rightmost valid `X-Forwarded-For` address. Only `1` or `0` is accepted; any other value stops startup. Workers use Cloudflare's `CF-Connecting-IP` header when present and default to `TRUST_PROXY=1`, except local `APP_ENV=development`. |
| `APP_ORIGINS` | No | Empty | Comma-separated extra origins allowed to make state-changing API calls, for example `https://preview.example`. Entries are normalized (lowercase host, default ports removed) and must be origins with no path, query or hash. Production requires `https://`. Same-host origins are always allowed. Set this when a proxy or tunnel rewrites the `Host` header. |
| `APP_BASE_URL` | Production | `http://localhost:3000` in dev; request origin on Workers | Public frontend origin used in email links, canonical URLs and sitemap links. Must be an `https://` origin with no path, query or hash in production. On Workers it derives from each request origin when unset. |
| `RESEND_API_KEY` | Production (email) | Empty | Resend API key. When empty in Node development, emails print in the API log. On Workers the app still boots without it so public pages work, but delivery fails and queued emails retry until the secret is set. |
| `EMAIL_FROM` | Production (email) | `MapleStack <noreply@localhost>` in dev | Sender address on a verified Resend domain. Must contain a valid email address. Same Worker boot behavior as `RESEND_API_KEY`. |
| `ADMIN_EMAILS` | No | Empty | Comma-separated staff email allowlist. Entries are trimmed, lowercased, deduplicated and must be valid email addresses. An invalid entry stops startup in development and production. Staff routes also require the account to confirm its email address. |
| `GITHUB_TOKEN` | No | Empty | Optional GitHub token for the server-side project discovery scan and stats refresh. Without it, discovery uses GitHub's public search limit (10 requests per minute) and stats use the public core limit (60 requests per hour); a token raises both limits. It is never sent to the browser or logged. |
| `NODE_ENV` | No | Development | `production` enables production checks, HTTPS-only cookies with the `__Host-` prefix, and static hosting of `dist/`. |

Node production startup fails fast when `APP_SECRET`, `APP_BASE_URL`, `RESEND_API_KEY` or `EMAIL_FROM` is missing or invalid. Startup also fails in development and production when `PORT`, `TRUST_PROXY` or `APP_ORIGINS` is invalid, or when any `ADMIN_EMAILS` entry is not a valid email address. Production also requires `https://` entries in `APP_ORIGINS`. Workers allow missing email settings and missing `APP_SECRET` at boot (D1 bootstrap); set all four in Sites secrets for full account email and staff features.

## Freebuff Sites deployment (Cloudflare Workers + D1)

The live site runs on Freebuff Sites. Preview (`https://maplestack-k7mqnq-preview.freebuff.site`) and production (`https://maplestack.freebuff.site`) each have their own D1 database bound as `DB`.

1. Build with `npm run build:site`. This writes `dist/`, `dist-worker/worker.js` and `dist-worker/manifest.json`.
2. Deploy the manifest with Sites (`manifestPath: "dist-worker/manifest.json"`) or the Publish button. The manifest uploads only `dist-worker/worker.js` and the public files in `dist/`; `spa` is `false` because the Worker handles SPA fallback itself and missing assets must return `404`.
3. The Worker creates its tables and seeds the 9 starter servers on the first request. The D1 adapter skips the schema batch on later cold isolates once `site_settings` exists.
4. Add secrets in Sites → Secrets: `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS` (for staff moderation) and optionally `APP_SECRET`. Production has the email and admin secrets and passed live account, email and staff checks. Preview still needs these secrets. Without the email secrets, public pages work, but registration and reset emails fail to send and stay queued for retry until the secrets are added. Without `ADMIN_EMAILS`, no account has staff access.
5. Open the deployed URL and repeat the account, staff and origin checks from [docs/HANDOFF.md](docs/HANDOFF.md#manual-smoke-checklist-after-deployment).

Worker differences from the Node server:

- No Node built-ins, native addons, filesystem or long-lived timers. The email outbox processes due retries on API requests (except `/api/health`) through `waitUntil`. GitHub discovery scans and project stats refreshes use the same request hook: when due (default every 12 hours), an API request starts them in the background with `waitUntil`. Staff can also start a discovery scan manually.
- Rate limits live in the D1 `rate_limits` table and are shared by all Worker isolates. `GET /api/health` still runs a cheap D1 query.
- Static files come from the `ASSETS` binding. Hashed `/assets/*` files are immutable; root files and SPA routes use `no-cache`; missing assets and file-like paths return `404`; extensionless app routes fall back to the HTML shell.
- `APP_ENV=development` is only for local Wrangler. Deployed preview and production use production cookies (`__Host-` with `Secure`), HSTS and the real mailer.
- `scripts/backup-db.ts` and `scripts/restore-check.ts` operate on a local Node SQLite file only. D1 backup/restore has not been configured or verified yet.
- Freebuff Sites injects a Cloudflare Web Analytics beacon into HTML; the site's CSP intentionally blocks it, so the privacy policy statement of no third-party analytics remains true. The browser console shows that one blocked-script error on deployed pages.

## Production deployment (Node)

## Production deployment

1. Install dependencies with `npm ci`.
2. Build with `npm run build`.
3. Set the production environment variables:
   - `APP_SECRET` (random value of at least 32 characters)
   - `APP_BASE_URL` (public `https://` origin)
   - `RESEND_API_KEY` and `EMAIL_FROM` (with a verified sending domain)
   - `ADMIN_EMAILS` for staff moderation access (optional; leave empty for no staff)
   - `DATABASE_PATH` on a persistent disk
   - `TRUST_PROXY=1` when an HTTPS reverse proxy sits in front
   - `APP_ORIGINS` when a proxy rewrites the `Host` header
4. Start from the repository root with `npm start`. The server serves `dist/` for non-API routes. Hashed files under `/assets/*` get `Cache-Control: public, max-age=31536000, immutable`. `index.html`, root static files and SPA fallbacks get `Cache-Control: no-cache`. The server replaces the `__APP_BASE_URL__` placeholder in `index.html`, `/robots.txt` and `/sitemap.xml` with `APP_BASE_URL`, so canonical, Open Graph and sitemap links use the public origin. Missing `/assets/*` paths and missing file-like paths (for example `/missing.png`) return `404`; only extensionless app routes fall back to `dist/index.html`.
5. Check `GET /api/health`. It runs a cheap SQLite query and returns `{"ok":true}` with `200`, or `{"ok":false}` with `503` when the database query fails. The reply does not include file paths.
6. Run one app process behind the reverse proxy. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for an nginx example (`deploy/nginx.conf.example`) and a systemd unit (`deploy/maplestack.service`). The nginx example enables gzip for proxied responses; brotli needs the `ngx_brotli` module.
7. Run `npm run backup` on a schedule, copy backups off-site, and run `npm run backup:check` as a restore drill. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#backups) for schedule, retention and restore steps.

Important production notes:

- Start the server from the repository root. Static files are served from `./dist`, and the default database path is relative.
- Run one app process per database on Node. Rate-limit counters are stored in the `rate_limits` table and are shared by any process that uses the same database, but Node SQLite still has one writer. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Logs are JSON lines. Each request logs method, path (without query string), status, duration and a request id, also sent as the `X-Request-Id` response header. Server errors log a stack trace. Tokens, passwords, request bodies and email bodies are not logged.
- Confirmation and reset emails wait in the `email_outbox` table until sent or until the link expires. Failed sends retry with backoff (30 seconds, doubling to a 15-minute cap). A restart resumes pending rows. Pending rows hold a one-time link token, so backups contain them until they are sent or expire.
- Backups contain email addresses, password hashes and account data. Keep them out of the repository (the `/backups` folder is gitignored), restrict access and copy them off-site.
- The contact address is `maplestack@opalms.org`, set as `CONTACT_EMAIL` in `src/data/legal.ts`. It is linked in the footer, Account page, Privacy policy and Terms of use.
- Production cookies are named `__Host-maplestack_session` and `__Host-maplestack_voter` and are `HttpOnly`, `SameSite=Lax` and `Secure`. The site must run over HTTPS.
- Security headers include a Content Security Policy. `connect-src` allows same-origin requests and `https://api.github.com` so the Projects page GitHub sync works in production. `font-src` allows `data:` for Fontsource font data. See [Known issues](docs/HANDOFF.md#known-issues-and-next-steps) for remaining open items.
- `npm start` does not load `.env`. Set variables in the host environment.

## Project structure

```text
.
├── scripts/
│   ├── backup-db.ts      # WAL-safe SQLite backup (VACUUM INTO)
│   ├── build-worker.mjs  # Bundles the Worker and writes the Sites deploy manifest
│   ├── e2e-server.ts     # Serves dist and the API for E2E with a temp DB and fake mail sink
│   └── restore-check.ts  # Restore a backup to a temp path and check core table counts
├── deploy/
│   ├── nginx.conf.example # TLS, HTTP/2, compression, timeouts and proxy headers
│   └── maplestack.service # systemd unit for one app process
├── server/
│   ├── index.ts          # Node server entry, config error exit, graceful shutdown
│   ├── app.ts            # Shared async Hono app: routes, middleware, auth, account, staff, toplist, analytics, logs
│   ├── app-node.ts       # Node app factory (SQLite + Node static hosting)
│   ├── app-env.ts        # Shared Hono environment types
│   ├── database.ts       # Async AppDatabase interface, statement helper and constraint checks
│   ├── db.ts             # Node SQLite adapter, migrations and seed
│   ├── db-shared.ts      # Shared schema, row mappers, seed statements and pruning helpers
│   ├── d1.ts             # D1 adapter, schema/seed init and D1 app-secret bootstrap
│   ├── config.ts         # Node environment loading, strict validation and production checks
│   ├── config-shared.ts  # Shared config parsing and validation
│   ├── worker.ts         # Cloudflare Worker entrypoint using env.DB and env.ASSETS
│   ├── worker-config.ts  # Worker config from request origin and env
│   ├── worker-frontend.ts # Asset serving and caching for Workers
│   ├── node-frontend.ts  # Static and SPA serving for Node
│   ├── security.ts       # PBKDF2-SHA256, Web Crypto tokens/HMACs, sessions, voter cookie, origin check, rate limits
│   ├── email.ts          # Resend delivery and development log mailer
│   ├── outbox.ts         # Email outbox with backoff retries (SQLite/D1)
│   ├── github-discovery.ts # GitHub project search, filtering, queue and due-scan lease
│   ├── github-stats.ts   # GitHub repo stats cache, scheduled refresh and project catalog merge
│   ├── log.ts            # JSON log line helpers
│   ├── validation.ts     # zod request schemas
│   └── api.test.ts       # Node API test suite (28 tests)
├── tests/
│   └── e2e/
│       ├── smoke.spec.ts      # Serial Playwright smoke flow (13 tests)
│       ├── helpers.ts         # Mail sink, API sign-up and test database seed helpers
│       └── global-teardown.ts # Removes the temporary E2E directory
├── src/
│   ├── App.tsx           # Routes
│   ├── main.tsx          # React entry and font imports
│   ├── context/          # AccountContext with shared state and guest merge
│   ├── pages/            # Lazy-loaded ProjectsPage, ResourcesPage, TopListPage, AccountPage, LegalPage, NotFoundPage
│   ├── components/       # Layout, RouteFallback, ErrorBoundary, Modal, BookmarkButton, ProjectCard, ProjectModal, SubmissionModal, SubmitServerModal, VoteButton, ThemeToggle, Logo, account/AccountStack, account/AccountSubmissions, account/AccountModeration, account/AccountProjectDiscovery, account/AccountSettings
│   ├── data/             # Project seeds and snapshot, resources, launch steps, top-list seeds, legal documents and contact email
│   ├── lib/              # API client, formatting, storage, theme, SEO meta, submission normalization and display
│   ├── styles/           # Layered CSS (see below)
│   ├── styles.css        # CSS import order
│   └── types.ts          # Shared TypeScript types
├── public/
│   ├── theme.js          # Pre-paint theme boot script
│   ├── favicon.svg
│   ├── robots.txt        # Crawler rules (keeps /account* out of search)
│   ├── sitemap.xml       # Public routes with the APP_BASE_URL placeholder
│   ├── og-image.png      # 1200x630 Open Graph share image
│   └── images/           # Hero illustrations
├── docs/
│   ├── API.md            # API reference
│   ├── DEPLOYMENT.md     # Node proxy/process/backup guide and Sites notes
│   ├── HANDOFF.md        # Verified state, export steps, known issues
│   └── PRODUCTION_PLAN.md # Phases and launch gate
├── data/                 # Local SQLite DB and dev secret (gitignored)
├── dist/                 # Frontend build output (gitignored)
├── dist-worker/          # Worker bundle and Sites manifest (gitignored)
├── wrangler.local.jsonc  # Local Wrangler config with ASSETS and D1 bindings
├── LICENSE               # MIT license for the MapleStack source code
├── package.json
├── package-lock.json
├── eslint.config.js
├── .prettierrc.json
├── .prettierignore
├── playwright.config.ts
├── vite.config.ts
├── tsconfig.json
├── tsconfig.server.json
└── .env.example
```

## Data and local storage

- **Projects:** 32 seeds in `src/data/projects.ts` with fallback stats from `src/data/repoStats.json` (snapshot `2026-12-18T04:00:00.000Z`). `GET /api/projects` returns all curated projects plus approved GitHub discoveries with server-refreshed stats from `project_stats` when present. The Projects page stores the returned stats in local storage (`maplestack.repoStats.v1`), updates its synced timestamp from `statsUpdatedAt`, shows **Archived** and **No license** badges from the cached state, and keeps **Sync GitHub** as a manual browser refresh (it does not write back to `repoStats.json`).
- **Project stats cache:** `server/github-stats.ts` refreshes stars, forks, open issues, language, license, homepage, creation time, last push and archived state for curated and approved discovery repos into `project_stats`. In production it runs from API requests when the last attempt is at least 12 hours old, claims a 10-minute lease in `site_settings` and refreshes up to 20 stale repos per run (oldest first, 4 concurrent requests, 5-second timeout each). Failures keep old rows and stop early on GitHub rate limits; a rate-limited run retries after 15 minutes instead of waiting 12 hours. Staff see the last refresh result and error in Account → Moderation. Set `GITHUB_TOKEN` for higher GitHub limits. Tests inject a fake GitHub fetch and never call GitHub.
- **GitHub discoveries:** `server/github-discovery.ts` searches GitHub repository topics and names/descriptions for MapleStory projects, filters forks, duplicates, curated projects, blocked list repos, gameplay-automation/cheat repos and irrelevant results, and stores up to 24 new candidates per scan in `project_candidates` as `pending`. Scans run at most every 12 hours in production when an API request is due, guarded by a lease in `site_settings`; staff can start a scan manually and approve, ignore or remove candidates. Approved projects appear on `/` at once and can be bookmarked; project suggestions for an approved discovery return `409` as already in the catalog. Set `GITHUB_TOKEN` for a higher GitHub search limit. Tests inject a fake GitHub fetch and never call GitHub.
- **Resources:** 16 resources and 5 launch steps in `src/data/resources.ts`.
- **Top list:** 9 starter servers in `src/data/servers.ts`. `openDatabase()` inserts them with `INSERT OR IGNORE`, so they appear in a fresh database. Changes to seed definitions do not update rows that already exist. Staff can hide any listing; hidden listings are left out of the public top list, view tracking, redirects and votes.
- **Account data:** `/api/account/state` returns saved projects and resources, launch progress, owned listings and submissions. Signed-in users can add or remove saved items and launch steps through `/api/account/saved/...` and `/api/account/progress/...`; `/api/account/merge` unions guest values and is idempotent. Signed-in users submit project and resource suggestions through `POST /api/account/submissions` from `SubmissionModal`; suggestions allow at most 10 pending items per account, reject existing catalog targets and duplicate open targets, and are rate limited to 10/hour per IP and account. Staff use `GET /api/admin/submissions`, `PATCH /api/admin/submissions/:id`, `GET /api/admin/servers`, `PATCH /api/admin/servers/:id/visibility` and `DELETE /api/admin/servers/:id` through the Account Moderation section. Approved suggestions stay in the record and their entries are added to `src/data/` in the next site update. Signed-in users change their password through `POST /api/account/password`, which revokes other sessions and sets a new session cookie, and delete their account through `DELETE /api/account` from Account Settings; deletion removes owner-added listings and account data, keeps seed servers and clears the session cookie. The shared `AccountProvider` feeds the header CTA, bookmark buttons, Saved filters, launch progress, Account page My Stack, submissions, staff moderation, settings and listing dashboard, including a load-error retry state. Bookmark and launch-progress controls stay disabled until the first `/api/account/state` response succeeds or returns `401`; a slow or failed load therefore cannot write guest data that a later account load would overwrite. Guests save locally in `maplestack.saved.v1` and `maplestack.launchPath.v1`; sign-in and confirmation merge those values and clear the guest keys only after success.
- **Browser local storage keys:** `maplestack.theme.v1`, `maplestack.repoStats.v1`, `maplestack.launchPath.v1`, `maplestack.saved.v1`.
- **Theme boot:** `public/theme.js` sets the theme before React loads. `src/lib/theme.ts` uses the same storage key and colors.

## Styling

`src/styles.css` imports styles in this order:

1. `base.css` — design tokens, reset, shared controls, header, footer, animations, `.page` entrance.
2. `projects.css`, `modals.css`, `resources.css`, `toplist.css`, `owners.css`, `legal.css` — page and component styles.
3. `responsive.css` — media queries for every page, including owner breakpoints at 1040/720/520 px.
4. `dark.css` — dark-theme overrides.

There is no `maple.css`; it was merged into the page styles and deleted. Keep one source of truth per style. Design tokens live in `base.css`, media queries in `responsive.css`, and dark overrides in `dark.css`.

## Testing

```bash
npm test
```

The suite uses temporary databases and a fake mailer. It does not touch `data/maplestack.db` or call real network services.

GitHub Actions runs these checks on pushes and pull requests: `npm ci`, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build`, `npm test`, `npx playwright install --with-deps chromium`, `npm run test:e2e` and `npm audit --omit=dev`.

Lint and format checks:

```bash
npm run lint
npm run format:check
```

Browser smoke tests:

```bash
npm run test:e2e
```

`npm run test:e2e` builds the app, starts `scripts/e2e-server.ts` on `127.0.0.1:4173` with development cookies and headers, and uses `/tmp/maplestack-e2e` for the temporary SQLite database and `emails.jsonl` fake mail sink. The fake mailer captures confirmation emails locally; the suite never calls Resend or GitHub. The 12 serial tests cover public routes at 1440 px and 390 px without horizontal overflow, old `/owners` links keeping query tokens, the theme toggle, the project modal deep link, guest saves and launch progress, sign-up and confirmation with guest merge, sign-out and sign-in, adding and editing a listing, staff hide and restore, suggestion review, deleting a listing and account deletion. The test server and `globalTeardown` remove the temporary database and mail sink after the run.

Last verified on 2026-12-20 (Phase 4 Sites port and deployment):

- GitHub project discovery: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build:site` and `npm test` (25 tests, 0 failures) passed, including fake-GitHub scan/filter/dedupe, admin approve/ignore/remove, live `GET /api/projects`, dynamic saved-item checks and D1 existing-schema bootstrap checks. A local Node app run with a real GitHub scan (no token) returned 24 pending candidates; the staff **GitHub discoveries** panel was viewed in the browser at 1280 px, a candidate was approved there, and it appeared on the Projects page (33 projects) with its **GitHub find** tag and saved correctly to My Stack. The admin panel layout at mobile widths, deployment, the live Worker scan and a Playwright E2E rerun were not checked.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run build:worker` and `npm test` (21 tests, 0 failures) passed. `npm run test:e2e` passed 12 Playwright Chromium tests against the Node test server.
- GitHub Actions run `50696898971` passed for pushed commit `509b973`, which includes the Phase 4 changes and later fixes. Earlier run `50556372432` passed for the pre-Phase 4 commit.
- A local Wrangler + D1 run (`APP_ENV=development`, config `wrangler.local.jsonc`) passed the API/static flow: `/api/health`, home and asset headers, SPA fallback, missing asset `404`, robots/sitemap, toplist seeds, registration plus confirmation via the dev mail log, session state, listing create/edit/analytics/vote/redirect/delete and origin `403`. D1 tables and seed rows were created by the Worker.
- Freebuff Sites preview and production were deployed with `manifestPath: dist-worker/manifest.json` and both report `published: true` via `sites inspect`. Live preview checks covered HTTP headers, immutable assets, missing-asset `404`, SPA routes, production `__Host-` voter cookies, origin `403`, public pages at 1440 px and 390 px, project modal, fonts and console errors. Production repeated the HTTP checks and browser checks on `/`, `/resources`, `/toplist`, `/privacy`, `/terms`, `/account` and `/missing-route` with no horizontal overflow. The only browser console errors were the host-injected Cloudflare beacon blocked by CSP and the expected guest `/api/account/state` `401`; all three bundled fonts loaded.
- Not verified on the live Site: real Resend delivery, account confirmation/reset, sign-in, listings, votes, staff moderation, saved/progress sync, password change and account deletion. No Resend, email sender or `ADMIN_EMAILS` secrets exist there yet. D1 backup/restore, monitoring and the full manual staging checklist also remain open.

Earlier verification on 2026-12-19:

- `npm run typecheck` passed.
- `npm run build` passed.
- Task 13 automated checks and documentation: `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build` and `npm test` (21 tests, 0 failures) passed. `npm run test:e2e` passed 12 Playwright Chromium tests with a temporary database and fake mail sink. The temporary E2E database, mail sink, test output and helper artifacts were removed afterward. All local Markdown links and anchors were checked.
- Task 13 fresh-eyes review fixes passed `npm ci --dry-run`, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build`, `npm test` (21 tests) and `npm run test:e2e` (12 tests). The review scoped browser globals out of server lint, kept the React Refresh Vite preset rules unchanged, made `scripts/e2e-server.ts` require a database path directly inside `/tmp/maplestack-e2e` before config loading, removed an unused mail-sink override, and corrected docs. A bad database path was rejected with exit 1 and created no files.
- `npm test` passed (21 tests, 0 failures), including owner edit, staff moderation, hidden listing filtering, project and resource submissions, staff suggestion review, confirmed staff gate, merge isolation, `ADMIN_EMAILS` parsing, account saved items, launch progress, guest merge, account settings/deletion, health failure, strict config and origin checks, static caching and 404s, structured logs and email outbox retries/restart.
- Task 10 server hardening passed under `npm start` with a temporary database: invalid production config exited 1 with a clear message; `/api/health` returned `200 {"ok":true}` with `Cache-Control: no-store` and `X-Request-Id`; a hashed `/assets/*.js` file returned `200` with `Cache-Control: public, max-age=31536000, immutable`; missing `/assets/missing.js` returned `404` with `no-store`; `/toplist` returned `200` with `no-cache`; and the server log showed JSON request lines. The server stopped cleanly on `SIGTERM`.
- Task 12 legal and trust pages passed `npm run typecheck`, `npm run build` and `npm test` (20 tests). A temporary-database production `npm start` smoke check returned `200` `text/html` with `no-cache`, the SPA shell and the CSP header for `/privacy` and `/terms`. Dev-preview browser checks with a temporary database passed for `/privacy` and `/terms`: titles, canonical URLs and `index, follow` robots; 8 privacy sections and 10 terms sections with matching table-of-contents links; the table-of-contents anchor moved to `#saved-items`; the Privacy-to-Terms link worked; the footer linked to both legal pages and `mailto:contact@maplestack.example`; `/account` showed the legal note with Terms, Privacy and Report abuse links; no horizontal overflow at 1440 px or 390 px; dark-theme surfaces; and coarse-pointer legal, footer and Account note links measured at least 44 px. Screenshots of Privacy at 1440 px, Terms in dark theme at 390 px and Account at 390 px were reviewed. The contact email fit on one line at 390 px after its font size was set to 14.5 px. The temporary dev servers and database were removed afterward.
- Task 12 fresh-eyes review fixes passed `npm run typecheck`, `npm run build` and `npm test` (20 tests). Browser re-checks with a temporary database confirmed the updated legal text and contact email, direct `/privacy#saved-items` and mobile `/terms#reports` fragment loads that clear the sticky header (section at 88 px and 8 px), 44 px coarse-pointer legal contact and table-of-contents links, and Account legal-note Terms/Privacy links kept inline-flex at 44 px with no horizontal overflow at 390 px. The temporary dev servers and database were removed afterward.
- Task 11 frontend resilience, accessibility and discovery passed `npm run typecheck`, `npm run build` and `npm test` (20 tests). The production build emits separate lazy chunks for the route pages (six after Task 12, including `LegalPage`). A temporary-database `npm start` smoke check passed for `APP_BASE_URL` replacement in `/` (`app-base-url`, canonical and Open Graph tags), `/robots.txt` (200, `no-cache`, `Sitemap` with the public origin, `Disallow: /account`), `/sitemap.xml` (200, `no-cache`, public origin in `<loc>`), `/og-image.png` (200, `image/png`, 9563 bytes), `/account/confirm?token=...` (200, `no-cache`) and an unknown path (200 SPA shell for the client not-found page). Dev-preview browser checks with a temporary database passed for lazy route loading and the initial `Suspense` fallback (`Loading page…`), card and direct `?project=<repo>` modal links, modal `#root` inert state and `overscroll-behavior: contain` with `Escape` focus restore, the not-found page with `noindex`, the skip link focusing `main#main` after `Enter`, ARIA `table`/`row`/`columnheader`/`cell` roles on the top list at 1440 px and 390 px (headers visually hidden at 1x1 on mobile), and 44 px coarse-pointer touch targets at 390 px with no horizontal overflow. The browser check found the labeled bookmark button in the project modal at 39 px on touch; a coarse-pointer `min-height: 44px` rule raised it to 44 px and the re-check passed. The temporary database and dev servers were removed afterward.
- Task 7 browser checks passed with a temporary database and `APP_ORIGINS` set to the preview origin: the signed-in project and resource suggestion modals showed validation errors, normalized and submitted both kinds, and showed notices; guests saw sign-in links instead of buttons; Account Submissions showed both pending suggestions with their dates, status and “Approved entries are added in the next site update.” copy; staff Moderation approved a project and rejected a resource with notes, filters showed the reviewed records, and custom listings could be hidden, restored and deleted while seed listings had no delete control; the owner then saw the approved/rejected statuses and staff notes, and non-staff accounts did not see Moderation. The new Account sections had no horizontal overflow at 390 px and 320 px. The temporary database and API were removed after the checks.
- Task 8 browser checks passed on the dev preview with a temporary database and `APP_ORIGINS`: the Settings section showed the change-password form, sign out and the delete-account confirmation in light and dark themes; empty, mismatch, weak-password and wrong-current-password errors showed inline with focus on the first invalid field; a successful password change showed a toast, cleared the fields and kept the session; the delete form rejected missing or lowercase confirmation text and a wrong password with inline errors; sign out returned to the sign-in form; and a confirmed deletion returned to the sign-in form with a notice, cleared the session cookie and removed the account data. No horizontal overflow at 1440 px or 390 px. The temporary database and API were removed, and the normal dev API was restored.
- Task 9 operations scripts passed on a temporary database: `npm run backup` wrote a copy (`VACUUM INTO`, mode `600`) while a second connection held an open write transaction, and the uncommitted row was absent from the backup; `npm run backup:check` restored the file to a temporary path with `integrity_check: ok`, 0 foreign-key violations and matching counts for all 12 core tables (including `email_outbox`); existing targets, missing files and a non-database file returned errors with exit 1. A backup/restore drill on a real production host and off-site copy was not run.
- A Task 7 follow-up browser check passed in dark theme with a temporary database: the suggestion modal, Account Submissions and staff Moderation used dark surfaces with no horizontal overflow at 390 px; desktop and mobile screenshots were reviewed. Expired-session checks showed that project and resource submissions and a staff moderation action first dropped to guest or sign-in state with no message. The pages now show clear session-expired notices, and the 390 px user note no longer breaks `Your note:` across two lines. The fix was browser-checked and the temporary database and API were removed afterward.
- Earlier browser checks passed for `/account` as guest and signed-in user, `/owners/confirm?token=bad` redirecting to `/account/confirm?token=bad` and keeping the token, and adding, editing and deleting a listing from My servers. Task 6 browser checks passed for project and resource bookmarks, Saved filters, guest saves and launch progress, the sign-in merge, and My Stack at empty, partial and full lists (1/1/1, 32/16/5 and empty) at 390 px and 1440 px with no horizontal overflow. The checks also covered dark theme, remove buttons and step links to `/resources#step-...`; they used a temporary database and `APP_ORIGINS` set to the preview origin. A follow-up browser check delayed `/api/account/state` by 4 seconds and confirmed bookmark and launch-progress controls stayed disabled, early clicks wrote no guest or API data, and controls worked after signed-in (200) and guest (401) responses. A review then added the `ready` guard for failed first loads; `npm run typecheck` and `npm run build` passed, but the failed-first-load path was not browser-checked.
- Production CSP smoke check passed under `npm start`: the response header allows `https://api.github.com`, and the production bundle synced all 32 GitHub repos with 200 responses and no console errors. The preview ticket proxy replaces the CSP header with `frame-ancestors *` for iframe previews, so the header itself was checked directly from the Node server. The production API test also asserts the GitHub API source in `connect-src`.

There are no frontend unit tests yet. The Playwright suite is a serial smoke flow and runs on Chromium only; it uses a temporary database and fake mail, so it does not replace the manual staging checklist in [docs/HANDOFF.md](docs/HANDOFF.md#manual-smoke-checklist-after-deployment).

## License and legal

MapleStack source code is licensed under the [MIT License](LICENSE). Copyright (c) 2026 MapleStack contributors.

MapleStory and its assets belong to Nexon. MapleStack is a fan-made index and is not affiliated with or endorsed by Nexon. It links to public source code and docs and hosts no game files, clients, WZ archives or extracted assets.

- **Privacy policy (`/privacy`)** covers account email addresses and password hashes, session and voter cookies, saved items, launch progress, suggestions, public server listings and analytics, request logs, rate-limit fingerprints, and account deletion and backups.
- **Terms of use (`/terms`)** covers acceptable use for accounts, server listings, project and resource suggestions, votes and views, moderation, content permission, disclaimers, and copyright or abuse reports.
- **Contact and abuse reports:** `maplestack@opalms.org`, defined as `CONTACT_EMAIL` in `src/data/legal.ts` and linked in the footer, Account page and legal pages.

The legal pages render from `src/data/legal.ts` through `src/pages/LegalPage.tsx`. Route-specific metadata uses `usePageMeta`.

## Documentation

- [docs/PRODUCTION_PLAN.md](docs/PRODUCTION_PLAN.md) — approved product decisions, account features and production-readiness phases.
- [docs/HANDOFF.md](docs/HANDOFF.md) — verified state, export steps, deployment notes and known issues.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — reverse-proxy and systemd examples, single-process rule, backup schedule, retention, off-site copy and restore drill.
- [docs/API.md](docs/API.md) — API endpoints, limits and security behavior.
- [AGENTS.md](AGENTS.md) — working guide for the next coding agent.
- [CHANGELOG.md](CHANGELOG.md) — change record and verification notes.
