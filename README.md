<p align="center">
  <img src="public/mascot.svg" alt="MapleStack mushroom mascot" width="88" height="88">
</p>

<h1 align="center">MapleStack</h1>

<p align="center"><strong>Open MapleStory projects, tools &amp; servers.<br>Links only. Never game files.</strong></p>

<p align="center">
  <a href="https://maplestack.freebuff.site"><img src="https://img.shields.io/badge/live-maplestack.freebuff.site-ea580c" alt="Live site"></a>
  <a href="https://github.com/candiedskies/maplestack/actions/workflows/ci.yml"><img src="https://github.com/candiedskies/maplestack/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2f7d4f" alt="MIT license"></a>
</p>

<p align="center">
  <img src="public/og-image.png" alt="MapleStack — Open MapleStory projects, tools and servers. Links only. Never game files." width="840">
</p>

MapleStack is a fan-made index of open-source MapleStory projects, developer tools and private servers, built for players, developers and server owners who want to find good work quickly.

Browse **32 curated projects** plus staff-approved GitHub discoveries, pick from **16 curated resources**, track a **5-step launch path**, and vote on the **top servers** without digging through dead links and scattered forum posts. Every entry links to public source code or docs. MapleStack hosts no game files, clients, WZ archives or extracted assets.

**Live site:** [maplestack.freebuff.site](https://maplestack.freebuff.site)

## What you can do

- **Explore projects** — filter by category, language or Saved; search and sort; and open shareable project detail links (`/?project=<repo>`). Cards show cached GitHub stats and **Archived** and **No license** badges, and can be bookmarked from the card or the detail view.
- **Plan a launch** — work through a 5-step launch path with hand-picked resources in 6 categories. Your progress and bookmarks save to your account, or to this browser as a guest.
- **Find a server** — search, filter by era and sort the ranked top list. Vote once per server every 24 hours and visit server sites through tracked links.
- **Keep your Stack** — one account keeps saved projects, resources and launch progress in sync across devices. Guest saves merge into your account when you sign in.
- **Suggest and moderate** — signed-in users can suggest a project or resource. Staff review suggestions, manage custom server listings and approve GitHub discoveries in Account → Moderation.
- **Fresh data** — a background job discovers new MapleStory projects on GitHub (every hour, or on demand) and caches stars, forks, issues, languages and license data for curated and approved projects.

## Pages

| Page | Route | What you'll find |
| --- | --- | --- |
| Projects | `/` | Curated and discovered projects, filters, search, bookmarks and detail modals. |
| Resources | `/resources` | Tools, guides and communities, plus the 5-step launch path. |
| Top list | `/toplist` | Ranked MapleStory servers with search, era filters and voting. |
| Account | `/account` | Sign in or register, My Stack, suggestions, listings and staff Moderation. |
| Privacy & Terms | `/privacy`, `/terms` | How MapleStack handles data and the rules for using the site. |

## Tech stack

- **Frontend:** React 19, React Router 7, Vite 8, TypeScript, lucide-react, Fontsource fonts (Fredoka, Nunito, Pixelify Sans, JetBrains Mono).
- **Backend:** Hono 5, Zod and Web Crypto. The same API runs on Node 24 with `node:sqlite` and on Cloudflare Workers with D1 (`env.DB`) and static assets (`env.ASSETS`).
- **Data:** SQLite in WAL mode for Node, D1 for Workers. Tables cover accounts, sessions, listings, votes, analytics, saved items, launch progress, suggestions, GitHub discoveries, cached project stats, rate limits and settings.
- **GitHub:** server-side project discovery and a stats cache with an optional `GITHUB_TOKEN` for higher GitHub limits. Tokens never reach the browser.

## Requirements

- Node.js 24 or newer. Verified with Node `v24.22.1` and npm `11.19.1`.
- For browser tests, install Playwright Chromium once with `npx playwright install chromium` (on Linux CI use `npx playwright install --with-deps chromium`).

## Getting started

```bash
npm ci
```

Start the API and the Vite dev server in two terminals:

```bash
npm run dev:api   # API on http://127.0.0.1:8787
npm run dev       # frontend on http://localhost:3000 (proxies /api to the API)
```

Open [http://localhost:3000](http://localhost:3000). The first start creates `data/maplestack.db` with 9 starter servers and a local dev secret in `data/.dev-secret`. Without `RESEND_API_KEY`, confirmation and reset links print in the API log as `[email:dev]`.

> **Note:** MapleStack reads `process.env` directly and does not load `.env` files. Use `.env.example` as a reference and export variables in your shell or set them in your hosting panel.

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `APP_SECRET` | Production | Signs voter cookies and derives rate-limit fingerprints. Use at least 32 random characters. On Workers, optional: a generated value is stored once in D1 `site_settings`. |
| `APP_BASE_URL` | Production | Public `https://` origin used in email links, canonical URLs and sitemap links. |
| `RESEND_API_KEY` | Production email | Resend API key. Leave empty in development to log emails instead. |
| `EMAIL_FROM` | Production email | Verified sender, for example `MapleStack <maplestack@opalms.org>`. |
| `ADMIN_EMAILS` | No | Comma-separated staff email addresses for Account → Moderation. Staff must confirm their email first. |
| `GITHUB_TOKEN` | No | Optional token for higher GitHub search and core API limits. Never sent to browsers or logged. |
| `DATABASE_PATH` | No | Node SQLite file path (default `data/maplestack.db`). Workers use the D1 binding `DB`. |
| `PORT`, `HOST` | No | Defaults: `8787` / `127.0.0.1` in development, `3000` / `0.0.0.0` in production. |
| `TRUST_PROXY` | No | Set to `1` behind an HTTPS reverse proxy so client addresses come from `X-Forwarded-For`. |
| `APP_ORIGINS` | No | Extra origins allowed to make state-changing API calls when a proxy rewrites the `Host` header. |
| `BACKUP_DIR` | No | Output folder for `npm run backup` (default `backups`). |
| `NODE_ENV` | No | Set to `production` for production checks, `__Host-` secure cookies and static hosting of `dist/`. |

See [`.env.example`](.env.example) for annotated examples and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for proxy, TLS and backup guidance. Node production startup stops with a clear error when required values are missing or invalid.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on `0.0.0.0:3000` with an `/api` proxy to `127.0.0.1:8787`. |
| `npm run dev:api` | Node API with watch mode (`node --watch server/index.ts`). |
| `npm run build` | Typechecks client and server, then builds the frontend to `dist/`. |
| `npm run build:worker` | Bundles the Cloudflare Worker to `dist-worker/worker.js` and writes the Sites deploy manifest `dist-worker/manifest.json`. |
| `npm run build:site` | Runs `npm run build` and `npm run build:worker`. Use this before a Sites deploy. |
| `npm run dev:worker` | Builds the site, then runs Wrangler locally with D1, development cookies and log email. |
| `npm run typecheck` | Runs `tsc --noEmit` for client and server code. |
| `npm run lint` | Runs ESLint over source, server, scripts, tests and config files. |
| `npm run format:check` | Checks formatting with Prettier (Markdown, `public/` and generated folders are ignored). |
| `npm run check:contrast` | Checks WCAG AA color contrast for light and dark theme tokens and key components (4.5:1 for text, 3:1 for UI). |
| `npm test` | Runs the 28 Node API tests with a temporary database and fake mailer. |
| `npm run test:e2e` | Builds the app and runs 14 Playwright Chromium smoke tests with a temporary database and fake mail sink. |
| `npm start` | Runs the production Node server, serving `dist/` and the API. |
| `npm run backup` | Writes a consistent SQLite backup with `VACUUM INTO`. |
| `npm run backup:check` | Restores a SQLite backup to a temporary path and checks integrity, foreign keys and all 16 table counts. |
| `npm run backup:d1` | Exports a Sites D1 database to a private SQL dump (`--env production\|preview`, or `--local`); remote runs need `CLOUDFLARE_API_TOKEN`. |
| `npm run backup:d1:check` | Restores a D1 SQL dump into temporary SQLite and checks integrity, foreign keys, all 16 tables and row counts. |
| `npm run verify:deploy` | Checks a deployed URL (default production) for health, HTML and hashed assets, APIs, missing-asset `404` and foreign-origin `403`. |
| `npm run preview` | Vite preview of `dist/` on port 3000 (no API; use `npm start` for a full local production check). |

`npm start` uses POSIX shell syntax to set `NODE_ENV=production`. On Windows, set the variable in your shell or hosting panel and run `node server/index.ts`.

## Deployment

### Node server

1. Run `npm ci` and `npm run build`.
2. Set the production environment variables: `APP_SECRET`, `APP_BASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `DATABASE_PATH` and `ADMIN_EMAILS` (optional). Set `TRUST_PROXY=1` behind an HTTPS reverse proxy, and `APP_ORIGINS` if the proxy rewrites `Host`.
3. Start with `npm start` from the repository root. Run one app process per SQLite database.
4. Schedule `npm run backup`, copy backups off-site and check restores with `npm run backup:check`.

Hashed `/assets/*` files are served with immutable caching; HTML, root files and SPA routes use `no-cache`. `GET /api/health` returns `{"ok":true}` with `200` or `{"ok":false}` with `503`. Request logs are JSON lines with a request id and never include passwords, tokens, request bodies or email bodies. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the nginx example, systemd unit, D1 backups, uptime monitoring, rollback runbook, backup retention and restore drill.

### Freebuff Sites operations

`.github/workflows/d1-backup.yml` exports, restore-checks and encrypts production and preview D1 backups daily at 03:15 UTC and on demand. The repository secrets `CLOUDFLARE_API_TOKEN` and `D1_BACKUP_PASSPHRASE` are set, but the first manual run (2026-12-31) failed at export because the token belongs to a different Cloudflare account than the Sites account; no live D1 backup exists yet. Replace the token with one that can export D1 on the Sites account, or ask Freebuff Sites for a D1 export method. `.github/workflows/uptime.yml` is active: it checks production health and public routes every 10 minutes, opens or updates an alert issue when checks fail, and closes it after recovery; its first manual run passed. `docs/DEPLOYMENT.md` lists the required secrets, decrypt and restore steps, the rollback drill results and the Sites rollback runbook.

## Project structure

```text
.
├── src/            React frontend: pages, components, data, lib and layered CSS
├── server/         Hono API, SQLite/D1 adapters, auth, security, email outbox,
│                   GitHub discovery and stats jobs, API tests
├── public/         favicon.svg, mascot.svg, og-image.png, robots.txt, sitemap.xml,
│                   theme.js and hero illustrations
├── scripts/        Worker build, local E2E server, SQLite/D1 backups and restore checks,
│                   uptime and deploy checks, contrast check
├── tests/e2e/      Playwright smoke tests, helpers and teardown
├── deploy/         nginx and systemd examples
├── docs/           API reference, deployment guide, handoff notes and production plan
├── .github/        GitHub Actions CI, D1 backup and uptime workflows
├── CHANGELOG.md    Change history and verification notes
├── AGENTS.md       Working guide for coding agents
└── LICENSE         MIT license
```

## Testing and CI

```bash
npm run lint
npm run format:check
npm run check:contrast
npm run typecheck
npm test          # 28 API tests
npm run test:e2e  # 14 Playwright Chromium smoke tests
```

The contrast check reads stylesheet imports from `src/styles.css`, parses only top-level rules (so media-query and keyframe blocks do not replace default colors), and checks 162 light and dark pairs for WCAG AA (4.5:1 for text, 3:1 for UI). It handles layered gradient backgrounds, opacity, 4/8-digit hex colors, modern `rgb()` syntax and dark-theme overrides by specificity, and fails loudly on missing selectors or unsupported color syntax. The API tests use temporary databases and a fake mailer. The browser suite builds the app, starts a local E2E server with a temporary database and JSONL fake mail sink, and never calls Resend or GitHub. Use `npm start` and the [manual smoke checklist](docs/HANDOFF.md#manual-smoke-checklist-after-deployment) for a full staging check. Local D1 backup tooling can be tested with `npm run backup:d1 -- --local` followed by `npm run backup:d1:check`.

GitHub Actions runs on every push and pull request to `main`: `npm ci`, lint, format check, contrast check, typecheck, build, API tests, Playwright Chromium browser tests and `npm audit --omit=dev`. The latest runs passed: `50719700317` for commit `f6091ef`, `50720233375` for merge commit `66114db`, `50722882150` for README/docs commit `712bbdc`, `50723331235` for docs commit `b8f1273`, `50732717478` for hourly refresh commit `3668715`, and `50742206494` for accessibility/contrast commit `f9d9855`, and `53018632645` for operations commit `4563174` on `main`.

## Documentation

- [docs/API.md](docs/API.md) — endpoints, payloads, rate limits and security behavior.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Freebuff Sites, reverse proxy, systemd, backups and restore.
- [docs/HANDOFF.md](docs/HANDOFF.md) — verified state, export steps and known issues.
- [docs/PRODUCTION_PLAN.md](docs/PRODUCTION_PLAN.md) — product decisions, phases and launch gate.
- [AGENTS.md](AGENTS.md) — working guide for coding agents.
- [CHANGELOG.md](CHANGELOG.md) — change history and verification notes.

## License and legal

MapleStack source code is released under the [MIT License](LICENSE). Copyright (c) 2026 MapleStack contributors.

MapleStory and its assets belong to Nexon. MapleStack is a fan-made index and is not affiliated with or endorsed by Nexon. It links to public source code and docs, and hosts no game files, clients, WZ archives or extracted assets.

Questions, corrections or abuse reports: **maplestack@opalms.org**. See the [Privacy policy](https://maplestack.freebuff.site/privacy) and [Terms of use](https://maplestack.freebuff.site/terms) for how the live site handles data and what is expected from users.
