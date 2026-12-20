# Handoff Guide

Use this guide to export MapleStack or hand it to another coding agent. It records what was verified, what is still open, and what to copy.

## Status snapshot (2026-12-20)

| Item | State |
| --- | --- |
| Version | `0.1.0` |
| Live site | Freebuff Sites production `https://maplestack-k7mqnq.freebuff.site` and preview `https://maplestack-k7mqnq-preview.freebuff.site`; both `published: true` via `sites inspect` |
| Sites runtime | Cloudflare Worker (`server/worker.ts`) with D1 binding `DB` and static assets binding `ASSETS`; separate D1 database per environment; no Node built-ins or filesystem in the bundle |
| Phase 4 checks | `npm run typecheck`, `lint`, `format:check`, `build`, `build:worker` and `npm test` (21) passed; `npm run test:e2e` passed 12 tests; local Wrangler + D1 flow passed; live preview and production HTTP/browser checks passed |
| Phase 4 gaps | No Resend, verified sender or `ADMIN_EMAILS` secrets on the Site, so live email and account/staff flows are unverified; D1 backup/restore, monitoring/uptime and the full manual checklist are not set up; production contact email is still a placeholder |
| Runtime verified | Node `v24.22.1`, npm `11.19.1` |
| Typecheck | Passed (`npm run typecheck`) |
| Production build | Passed (`npm run build`, with separate lazy chunks for ProjectsPage, ResourcesPage, TopListPage, AccountPage, LegalPage and NotFoundPage) |
| Lint and format | Passed (`npm run lint`: 0 errors; `npm run format:check`: all matched files formatted) |
| API tests | Passed (`npm test`): 21 tests, 0 failures |
| Browser smoke tests | Passed (`npm run test:e2e`): 12 Playwright Chromium tests with a temporary database and JSONL fake mail sink (public routes at 1440 px and 390 px, legacy `/owners` token redirects, theme toggle, project modal deep link, guest saves and progress, sign-up/confirm with guest merge, sign-out/sign-in, listing add/edit/delete, staff hide/restore, suggestion review and account deletion); no real Resend or GitHub request |
| Legal and trust pages | Passed: `npm run typecheck`, `npm run build`, `npm test` (20 tests), a temporary-database production `npm start` smoke check (`200` `text/html` with `no-cache`, the SPA shell and the CSP header for `/privacy` and `/terms`) and dev-preview browser checks for `/privacy` and `/terms` (titles, canonical URLs, `index, follow` robots, 8 privacy and 10 terms sections with matching table-of-contents links, `#saved-items` anchor navigation, Privacy-to-Terms link, footer legal/contact links, Account legal note links, dark theme, single-line contact email at 390 px, 44 px coarse-pointer links including footer and Account note, and no horizontal overflow at 1440 px and 390 px). Screenshots of Privacy at 1440 px, Terms in dark theme at 390 px and Account at 390 px were reviewed. The contact address is a placeholder. |
| Frontend resilience and discovery | Passed: typecheck, build, 20 API tests, a temporary-database `npm start` smoke check (`APP_BASE_URL` replaced in `/`, `/robots.txt` and `/sitemap.xml`; `/og-image.png` `200 image/png` 9563 bytes; `/account/confirm?token=...` and unknown route return the SPA shell with `no-cache`), and dev-preview browser checks with a temporary database for lazy routes, the initial `Suspense` fallback, `?project=` deep link, not-found page, skip link, modal `inert`, ARIA top-list table and coarse-pointer touch targets. The browser check found the modal labeled bookmark button at 39 px on touch; a coarse-pointer `min-height: 44px` rule fixed it and the re-check measured 44 px. |
| Server hardening | Passed: `npm run typecheck`, `npm run build`, 20 API tests, and a `npm start` smoke check with a temporary production database (invalid-config exit 1, health `200`/`503`, static cache and `404` headers, JSON logs, `SIGTERM` shutdown) |
| Account browser checks | Passed on dev preview with a temporary database and `APP_ORIGINS`: `/account` as guest and signed-in user, `/owners/confirm?token=bad` redirect keeping the token, add/edit/delete listing from My servers, and the staff-hidden listing flow |
| Submission and moderation browser checks | Passed on dev preview with a temporary database and `APP_ORIGINS`: guest sign-in links, project/resource suggestion modals with validation and normalized payloads, Account Submissions, staff Moderation approve/reject with notes and filters, custom listing hide/restore/delete, seed delete absence, owner status visibility, and no horizontal overflow at 390 px and 320 px |
| Dark theme and expired-session checks | Passed on dev preview with a temporary database: Task 7 modal, Account Submissions and staff Moderation in dark theme at 1440 px and 390 px with no horizontal overflow; expired-session submissions and moderation actions now show clear notices; mobile user note layout fixed |
| Account settings browser checks | Passed on dev preview with a temporary database and `APP_ORIGINS`: Settings light/dark layout at 1440 px and 390 px with no horizontal overflow, password validation and focus, wrong-current-password error, successful password change, sign out, delete-account validation, wrong delete password, and confirmed deletion returning to sign in with a notice |
| Saved UI browser checks | Passed at 390 px and 1440 px: empty, partial and full saved lists; guest saves, launch progress reload and sign-in merge; My Stack remove and step links; no horizontal overflow; dark theme; delayed account-state guard passed for signed-in and guest loads |
| Production CSP smoke check | Passed (`npm start`): header checked directly, including `connect-src 'self' https://api.github.com`; production bundle synced all 32 repos with 0 console errors |
| Operations scripts | Passed on a temporary database: `npm run backup` wrote a mode-`600` copy safely while another connection held an open write transaction (the uncommitted row was excluded); `npm run backup:check` restored it to a temporary path with `integrity_check: ok`, 0 foreign-key violations and matching counts for all 12 core tables (including `email_outbox`); existing targets, missing files and non-database input returned errors with exit 1 |
| Git | Baseline commit `7d45519` records all app files and docs. Phase 1 Tasks 1–5, Phase 2 Tasks 6–8 and Phase 3 Tasks 9–13 were pushed on branch `freebuff/2a7328989e34385600b6092f` at `c9c8415`. The latest local commit records the Phase 4 Sites port and docs (check `git log --oneline`); it has not been pushed. |
| CI | `.github/workflows/ci.yml` runs `npm ci`, lint, format check, typecheck, build, 21 API tests, Playwright Chromium browser tests and `npm audit --omit=dev` on pushes and pull requests. GitHub Actions run `50556372432` passed for the pushed pre-Phase 4 commit. The Phase 4 commit has not been pushed, so CI has not run on it. `package.json` requires Node `>=24`. |
| Local database | `data/maplestack.db` (gitignored): migrated with `hidden_at` and no `verified` column or `claims` table; includes `saved_items`, `launch_progress`, `submissions` and `email_outbox` tables on startup; 9 seed servers, 0 users, sessions, auth tokens, votes and voter totals. |
| Docs | `README.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/HANDOFF.md`, `docs/API.md`, `docs/DEPLOYMENT.md` and `docs/PRODUCTION_PLAN.md` are updated for the Phase 4 Sites port and deployment. |

## Phase 4 Sites deployment (2026-12-20)

**What changed:** the Hono app was made async around a shared `AppDatabase` interface. Node keeps its SQLite adapter and tests; Workers use a D1 adapter, env `ASSETS`, Web Crypto PBKDF2-SHA256 password hashing (replacing `@node-rs/argon2`), SHA-256 session/auth tokens, HMAC-SHA256 voter/IP/email hashes, and a `rate_limits` table shared across isolates. Confirmation/reset emails use the same outbox; Workers run due retries through `ctx.waitUntil` on API requests. `site_settings` stores a generated `APP_SECRET` in D1 when the env secret is absent. The manifest uses `spa: false` so missing assets return `404`; the Worker handles the HTML shell fallback itself.

**Checked:**

- Local checks: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run build:worker` (564.4 KB bundle, no Node imports) and `npm test` (21 tests, 0 failures) passed. `npm run test:e2e` passed 12 Playwright Chromium tests against the Node test server.
- Local Wrangler + D1 (`http://127.0.0.1:8788`, `APP_ENV=development`): `/api/health` returned `200 {"ok":true}` with `no-store`, CSP, security headers and `X-Request-Id`; `/` and assets had the expected cache headers; missing assets returned `404`; robots/sitemap used the request origin; `/api/toplist` returned 9 seeds and set the voter cookie; registration `201` followed by a confirmation link from the Wrangler email log, confirm `200` and account state; listing create/edit/analytics/vote/redirect/delete worked; origin `403` worked. D1 schema and seeds were created by the Worker without manual setup.
- Freebuff Sites preview and production deploy receipts succeeded, and `sites inspect` reported `published: true` for both. Live preview checks passed for CSP/HSTS/no-cache, immutable assets, missing-asset `404`, SPA routes, `__Host-` `Secure` voter cookie, origin `403`, robots/sitemap, fonts, public pages at 1440 px and 390 px, and project modal. Production repeated the HTTP and browser checks on `/`, `/resources`, `/toplist`, `/privacy`, `/terms`, `/account` and `/missing-route`: all `200`, no horizontal overflow at 1440 px or 390 px, no failed fonts, and no unexpected console errors. The only console errors were the host-injected Cloudflare beacon blocked by CSP and the expected guest `/api/account/state` `401`.

**Not checked on the deployed Site:** real Resend confirmation/reset delivery, account confirmation/reset/sign-in, listing create/edit/delete, voting, staff hide/restore, submission review, saved/progress sync, password change and account deletion because the Site has no `RESEND_API_KEY`, `EMAIL_FROM` or `ADMIN_EMAILS`. D1 backup/restore and monitoring are not set up. Browser checks covered public pages only and were not a full manual smoke pass.

**Next steps:**

1. Add `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS` and optionally `APP_SECRET` in Sites → Secrets for preview and production. `EMAIL_FROM` must use a verified Resend domain.
2. Register a test account on preview, confirm the email link, test password reset, sign in, add/edit/delete a listing, vote, and repeat staff moderation and account deletion with a second account. Then repeat the critical path on production.
3. Set up D1 backup/restore and an uptime monitor, replace the placeholder contact address, and record the rollback procedure under a tested commit.
4. Before a rollback, revert the bad commit, run `npm run build:site`, deploy the manifest to the affected environment, and re-check `/api/health`, the home page, assets and a state-changing request. This procedure has not been exercised; there is no Sites data snapshot or automated D1 backup yet.

## What was verified in code review

- A Task 13 fresh-eyes review fixed ESLint config and E2E harness issues. Browser globals now apply only to `src/`, `public/` and E2E test callbacks; server, scripts and config files get Node globals only. The React Refresh Vite preset rules are used unchanged (`error` with constant and compound exports allowed; the repository export is off only in `AccountContext.tsx`). `scripts/e2e-server.ts` now requires `DATABASE_PATH` to be a direct child of `/tmp/maplestack-e2e` before `loadConfig()` can write a development secret, removes the temporary directory on cleanup, and no longer has an unused mail-sink override; `playwright.config.ts` no longer passes that override. README, AGENTS and HANDOFF were corrected for lint and `npm ci --dry-run` details. `npm ci --dry-run`, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build`, `npm test` (21 tests, 0 failures) and `npm run test:e2e` (12 passed) passed again. `eslint --print-config` confirmed server files have no browser `window` global. A bad path (`/tmp/maplestack-e2e-evil/e2e.db`) was rejected with exit 1 and created no directory. All 36 local Markdown links and anchors resolved; temporary E2E files and test output were removed.
- Task 13 automated checks and documentation added ESLint 10 with typescript-eslint, React Hooks and React Refresh rules, Prettier, and 12 serial Playwright Chromium smoke tests. `package.json` aliases `typescript` to `@typescript/typescript6` for the typescript-eslint 6.0 API and `@typescript/native` to TypeScript 7 for `tsc`; `npm ci --dry-run` passes without `--legacy-peer-deps`. `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build` and `npm test` (21 tests, 0 failures) passed. `npm run test:e2e` passed all 12 tests against `scripts/e2e-server.ts` with development cookies/headers, a temporary database under `/tmp/maplestack-e2e`, a JSONL fake mail sink and no real Resend or GitHub request: public routes at 1440 px and 390 px had no horizontal overflow; old `/owners/confirm` and `/owners/reset` links redirected to `/account*` and kept their tokens; the theme toggle persisted after reload; the `?project=` deep link opened and closed the project modal; guest saves and launch progress persisted locally and merged into the new account with guest keys cleared; sign-up confirmation used the captured email link; sign-out and sign-in worked; the owner added and edited a listing; staff hid and restored it; the owner submitted a suggestion and staff approved it with a note visible on `/account`; the owner deleted the listing and then the account, after which `/api/account/state` returned `401`. The E2E server and `globalTeardown` removed the temporary directory. Two API checks were added for guest-merge isolation and the confirmed-staff gate. All local Markdown links and heading anchors resolved.
- A Task 12 fresh-eyes review replaced the hard-coded contact addresses in legal text with `CONTACT_EMAIL` interpolation, removed an internal development-mailer detail from the privacy policy, refined the staff-note and vote-limit wording, changed the Account legal-note coarse links to `inline-flex` so the sentence stays inline, added a 44 px coarse target for the legal contact email, moved `scroll-margin-top` from the section headings to the section anchors so table-of-contents navigation clears the sticky header, and added a `LegalPage` hash effect so direct section links work after lazy mounting. The README chunk count now says six route pages. `npm run typecheck`, `npm run build` and `npm test` (20 tests) passed. A dev-preview browser re-check with a temporary database confirmed the updated legal text and rendered contact email; direct `/privacy#saved-items` placed the section at 88 px below the top and the clicked table-of-contents link placed it at 96 px; mobile `/terms#reports` placed it at 8 px; the legal contact and table-of-contents links measured 44 px on coarse pointers; and the Account legal note kept its Terms/Privacy links `inline-flex` at 44 px with no horizontal overflow at 390 px. The temporary dev servers and database were removed afterward.
- Task 12 legal and trust pages added `/privacy` and `/terms` through lazy `LegalPage.tsx` and `src/data/legal.ts`, with footer links to both pages and `mailto:contact@maplestack.example`, an Account page legal note with Terms, Privacy and Report abuse links, `src/styles/legal.css`, responsive one-column layout, 44 px coarse-pointer links, dark-theme surfaces, MIT `LICENSE` and `license: MIT` in `package.json`/`package-lock.json`. `npm run typecheck`, `npm run build` and `npm test` passed (20 tests). A temporary-database production `npm start` smoke check returned `200` `text/html` with `no-cache`, the SPA shell and the CSP header for `/privacy` and `/terms`. Dev-preview browser checks with a temporary database passed: `/privacy` and `/terms` set titles, canonical URLs and `index, follow` robots; 8 privacy and 10 terms sections matched their table-of-contents links; clicking the third table-of-contents link moved to `#saved-items`; the Privacy-to-Terms link and footer links worked; `/account` showed the legal note with Terms, Privacy and Report abuse links; Privacy at 1440 px and Terms dark at 390 px and Account at 390 px had no horizontal overflow; dark legal surfaces used the dark panel tokens; the contact email fit on one line at 390 px after its font size was set to 14.5 px; and coarse-pointer legal table-of-contents, footer and Account note links measured 44 px. Screenshots of Privacy at 1440 px, Terms in dark theme at 390 px and Account at 390 px were reviewed. The temporary dev servers and database were removed afterward.
- A Task 11 fresh-eyes review removed the unreachable outer `Suspense` boundary (the inner `RouteFallback` in `Layout` handles lazy pages), moved response body reads inside the API timeout/abort handler so aborts after headers still map to `aborted`/`timeout`, added `role="presentation"` to the top-list `.server-facts` wrapper so cells are direct row children, updated a stale static-serving comment and removed a duplicated HANDOFF sentence. `npm run typecheck`, `npm run build` and `npm test` (20 tests) passed. A dev-preview browser re-check with a temporary database confirmed the delayed `ProjectsPage` still shows `Loading page…` inside `main#main` with the header rendered, 12 project card links load, and the top list still has one `role="table"`, 7 column headers, 6 data rows with 7 cells each and `role="presentation"` on `.server-facts`.
- Read all server files, all frontend source files, styles, configs, data files and tests.
- Ran the typecheck, production build and all API tests successfully (20 tests after Task 12).
- Task 11 frontend resilience, accessibility and discovery added lazy route pages with `Suspense` and a root `ErrorBoundary`; `AbortSignal.timeout` in `lib/api.ts` plus unmount aborts for account state, top-list load, analytics, moderation loads and GitHub sync; `toHttpUrl` sanitizing for GitHub `homepage` and cached stats; partial-sync sync-time retention; modal `inert` on `#root` and `overscroll-behavior: contain`; a skip link, footer `<h2>` headings, real project card overlay links with `?project=<repo>` deep links, first-invalid auth/reset focus, ARIA table roles on the top list and 44 px coarse-pointer touch targets; `usePageMeta` metadata, `robots.txt`, `sitemap.xml`, a 1200x630 `og-image.png` and `NotFoundPage`; and server-side `__APP_BASE_URL__` replacement in `index.html`, `/robots.txt` and `/sitemap.xml`. `npm run typecheck`, `npm run build` and `npm test` passed (20 tests). A temporary-database `npm start` smoke check passed: `/` returned `https://maple.example` in `app-base-url`, canonical and `og:image`; `/robots.txt` returned `200` `text/plain` `no-cache` with `Disallow: /account` and `Sitemap: https://maple.example/sitemap.xml`; `/sitemap.xml` returned `200` `application/xml` `no-cache` with public-origin `<loc>` entries; `/og-image.png` returned `200 image/png` with 9563 bytes; `/account/confirm?token=...` returned `200` `no-cache`; and an unknown path returned the SPA shell. Dev-preview browser checks with a temporary database passed for the Task 11 UI paths: lazy page modules loaded on demand (`ProjectsPage.tsx` at first load, then `TopListPage.tsx`, `ResourcesPage.tsx`, `AccountPage.tsx`, `NotFoundPage.tsx`); delaying `ProjectsPage` showed the initial `Suspense` fallback `Loading page…` (`role="status"`) under the header before the page loaded; clicking a project card opened `/?project=kjvenalainen%2FOpenStoryRS` with the OpenStoryRS dialog, `#root` `inert` and `overscroll-behavior: contain`, `Escape` closed it, removed the query param and returned focus to the card link; direct load of that `?project=` URL opened the same dialog; `/no-such-page` rendered `This page is not on the map.` with title `Page not found — MapleStack`, `robots` `noindex, nofollow` and three working links; the first `Tab` press revealed `.skip-link` at `top: 12` with a 45.7 px height, and `Enter` moved focus to `main#main` with hash `#main`; `/resources` and `/account` updated title, heading and canonical (`Account` set `robots` `noindex, nofollow`); the top list had one `role="table"`, 7 `role="columnheader"` items (`#`, `Server`, `Version`, `Rates`, `Online`, `Votes`, `Actions`), 6 data rows each `role="row"` with 7 `role="cell"` items, a visible 1108x45 header at 1440 px and a visually hidden 1x1 header at 390 px with no horizontal overflow; and a touch context (`pointer: coarse`, `hover: none`, 390x844) measured 44 px controls for theme toggle, bookmark, search clear, pills, nav links, header CTA, text buttons, modal close, row site links, vote buttons and launch step checks, with no horizontal overflow on home, top list or resources. The labeled bookmark button in the project modal measured 39 px, so a coarse-pointer `min-height: 44px` rule was added; the re-check measured 44 px and the close button stayed 44 px. Images were checked for intrinsic dimensions, hero `loading`/`fetchPriority`/`decoding`, and bundled Fontsource fonts keep `font-display: swap`. The temporary database, browsers and dev servers were removed afterward.
- Task 10 server hardening added the SQLite health check with a failing-database test; production static caching (`/assets/*` immutable, root files and index/SPA `no-cache`), `404` for missing `/assets/*` and file-like paths with SPA fallback only for extensionless routes; strict `PORT`/`TRUST_PROXY`/`APP_ORIGINS` validation (normalized origins, `https://` in production), default-port host comparison and startup exit 1 on invalid config; JSON request logs with request id and duration plus stack traces in error logs (no tokens, passwords or email bodies); and the SQLite `email_outbox` with 30 s doubling backoff up to 15 minutes, startup resume, stale-mail cleanup and a failing-mailer test. `npm run typecheck`, `npm run build` and `npm test` passed (20 tests). A temporary-database `npm start` smoke check with production env values passed: invalid `PORT` exited 1 with `[config] ERROR:`, `/api/health` returned `200 {"ok":true}` with `Cache-Control: no-store` and `X-Request-Id`, a hashed `/assets/*.js` file returned `200` with `public, max-age=31536000, immutable`, missing assets and `/robots.txt` returned `404` with `no-store`, `/toplist` returned `200` with `no-cache`, JSON request log lines appeared, and `SIGTERM` shut the server down. The nginx and systemd examples remain unverified on a real host, and live Resend retry against the real service is unverified.
- A Task 10 fresh-eyes review added stack traces to health and outbox error logs, redacted email addresses from stored and logged mailer errors (with a failing-mailer test that includes the recipient), added HEAD checks for static caching, simplified the test config helper and confirmed docs match behavior. `npm run typecheck`, `npm run build` and `npm test` (20 tests) passed.
- Task 9 operations baseline added `scripts/backup-db.ts`, `scripts/restore-check.ts`, `npm run backup` and `npm run backup:check`, a nginx reverse-proxy example, a systemd unit and `docs/DEPLOYMENT.md`. The scripts were checked on a temporary database with a live writer, an uncommitted write excluded from the backup, a full restore check of all core tables, and error paths; `npm run typecheck`, `npm run build` and `npm test` passed (14 tests). The nginx and systemd examples were not run on a real host.
- A Task 9 fresh-eyes review added `gzip_proxied any;` and `text/javascript` to the nginx gzip settings so proxied app responses compress, set a private umask and temp-file cleanup on failure in `backup-db.ts`, skipped directories named `*.db` in `restore-check.ts`, and corrected the deployment guide wording about in-memory rate limits, `APP_SECRET` changes, cron time and service folder ownership. `npm run typecheck`, `npm run build`, `npm test` (14 tests), `npm run backup` and `npm run backup:check` passed again; the nginx example edits were not tested with nginx.
- Task 8 review checked password change and deletion schemas, current-password and password-rule errors, session and auth-token revocation, fresh session cookie, per-account rate-limit responses, transactional deletion of owner-added listings and account data, seed-row preservation with owner links cleared, cookie clearing, Settings validation/focus, sign out and the typed-confirmation delete form. `npm run typecheck`, `npm run build` and `npm test` passed (14 tests).
- A Task 8 fresh-eyes review simplified the Settings error-clearing handlers, clarified the delete-account copy to name staff notes, added auth-token insertion and cleanup checks to the password-change and deletion test, and fixed the CHANGELOG list spacing and HANDOFF wording. `npm run typecheck`, `npm run build` and `npm test` passed (14 tests). The copy change was not browser-checked.
- Task 7 review checked submission normalization and display helpers, catalog and duplicate-open checks, the pending cap, IP and account rate limits, owner isolation, admin `403` and staff `404`/`400` handling, moderation filters, staff listing visibility access, notes limits, re-submission after rejection, and UI focus/validation states. `npm run typecheck`, `npm run build` and `npm test` passed (13 tests).
- A Task 7 fresh-eyes review made the API test prove the account and IP submission rate limits separately (rotating IPs for the account limit and two accounts for the shared IP limit), made the Moderation Approve/Reject busy state appear only on the clicked button, and fixed the README test count (`13 tests`) and component list. `npm test` and `npm run typecheck` passed after the change. The Approve/Reject busy-state change was not browser-checked.
- Task 7 follow-up browser checks found two session-expiry gaps: the suggestion modal closed with no message, and staff moderation dropped to the sign-in form with no message. `ProjectsPage` and `ResourcesPage` now close the modal and show `Your session expired. Sign in again to send a suggestion.` before refreshing to guest state. `AccountPage.handleAuthFailure` now sets the login form notice `Your session expired. Sign in again.` The `AccountSubmissions` user note text is wrapped in a span so `Your note:` stays on one line at 390 px. `npm run typecheck`, `npm test` and `npm run build` passed after the fix.
- Task 5 review restored the Account page load-error retry state through `AccountContext.error`, separated auth API errors from account-state reload errors, checked confirmation once per token, and fixed hidden-listing edit copy.
- Task 6 added `BookmarkButton`, Saved filters and empty states on Projects and Resources, `AccountContext` wiring for resource bookmarks and launch progress, and the `AccountStack` My Stack section. Browser checks caught a keydown bug in `BookmarkButton` that blocked `Escape`; the fix keeps click propagation stopped but lets key events reach the modal.
- Task 6 follow-up guarded bookmark and launch-progress controls while `AccountContext.loading` is true. `BookmarkButton`, Resources launch steps/reset and `AccountStack` actions are disabled during the initial account-state load, and `AccountContext` `saveItem`/`removeItem`/`setStep`/`clearStep` reject while loading so early clicks cannot write guest storage and then be overwritten.
- Task 6 fresh-eyes review found that a failed first `/api/account/state` load still unlocked the controls as guest, so a later retry could overwrite guest writes. `AccountContext` now exposes `ready` (true only after a `200` account state or `401` guest response). `BookmarkButton`, Resources launch controls and `AccountStack` stay blocked and actions reject while `ready` is false. The review also removed duplicate loading checks in the Resources launch handlers. `npm run typecheck` and `npm run build` passed after this change; the failed-first-load path was not browser-checked.
- Checked counts: 32 projects, 16 resources, 5 launch steps, 9 starter servers.
- Checked database state after tests: tests use temporary directories and did not touch the local database.
- Checked the documented env vars against `server/config.ts`. Production requires `APP_SECRET` (>= 32 chars), HTTPS `APP_BASE_URL`, `RESEND_API_KEY`, and `EMAIL_FROM`.
- Checked the CSP in `server/app.ts` against the client-side GitHub fetch in `ProjectsPage.tsx`; found a production mismatch during review and fixed it in a follow-up by adding `https://api.github.com` to `connectSrc`.

## Production CSP fix and smoke check (2026-12-18)

- **Change:** `server/app.ts` now sets `connectSrc: ["'self'", 'https://api.github.com']`. This lets the Projects page `syncGitHub()` fetch GitHub repository stats in production without opening `connect-src` to other origins.
- **Review follow-up:** Audited browser network calls under `src/`. The only cross-origin `fetch` is `https://api.github.com/repos/<repo>` in `ProjectsPage.tsx`. Every other request is same-origin `/api/*` or a local asset. Links to other sites are anchors and not limited by `connect-src`. Adding one exact origin is the smallest fix; a server proxy would add a route, timeout and caching logic, and would need a GitHub token to avoid a shared 60-requests-per-hour limit. The current browser-side sync sends no credentials and keeps saved stats if GitHub returns an error or rate limit.
- **Build and tests (at the time of the CSP fix):** `npm run build` passed (client and server typecheck plus Vite build). `npm test` passed: 8 tests, 0 failures then; the suite has 12 tests after Task 5. The existing production API test now asserts that `connect-src` allows `'self'` and `https://api.github.com`.
- **Header check:** Started `npm start` with production env values (`NODE_ENV=production`, temporary `DATABASE_PATH`, placeholder `RESEND_API_KEY`, valid `APP_BASE_URL` and `EMAIL_FROM`). `GET /api/health` returned `{"ok":true}`. `HEAD /` returned `content-security-policy: default-src 'self'; base-uri 'self'; connect-src 'self' https://api.github.com; font-src 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'` and the production HSTS header.
- **Browser smoke check:** Loaded the hashed production bundle under `/assets/` under `npm start`. Clicked **Sync GitHub** with an empty local repo cache. The page reported `Synced all 32 repos with GitHub.`, saved `32` repos in `maplestack.repoStats.v1`, made 32 `https://api.github.com/repos/...` requests that all returned `200`, and logged no console errors.
- **Preview proxy caveat:** The signed-in preview ticket proxy replaces the CSP header with `frame-ancestors *` when it serves HTML in the browser, so browser-side CSP blocking could not be observed through that proxy. The production CSP header was checked directly from the Node server with `curl`, and the production bundle's GitHub requests were exercised in the browser. A real deployment behind no preview proxy should still get a quick click check on **Sync GitHub**.
- **Cleanup:** Stopped the temporary production server, removed the temp databases and logs, restored Vite on port 3000 and the dev API on 8787, and cleared `maplestack.repoStats.v1` from the preview browser.

## Earlier browser checks (from the previous work pass)

These were measured in a browser before this docs pass and remain valid for the current code:

- **Toast portaling:** before the fix, a toast inside `.page` was at y = 2625.3 px during the entrance animation and y = 828.4 px after it. After portaling to `document.body`, the toast parent is `BODY` and its rectangle stays fixed while `.page` animates. A second toast replaces the first node and replays `toastIn`.
- **Toast widths:** at 320 px viewport, toast is 277 px wide with 14 px margins and no horizontal overflow; at 390 px, 347 px wide with 14 px margins; at 520 px, 477 px; at 720 px and 1440 px, 560 px centered.
- **Busy vote button:** while a mocked vote request is pending, the busy vote button has `opacity: 0.62`, `cursor: not-allowed`, `transform: none`; voted buttons keep `opacity: 1`, `cursor: default`.
- **CSS cleanup neutrality:** re-injecting removed declarations and owner media rules matched the cleaned styles across pages, widths and themes, except known order artifacts for equal-specificity `.server-tag`/`.rank-1 .server-tag` and the `.btn-ghost` regression that was restored.
- **Auth and account states:** earlier checks covered email confirmation/password reset flows, dashboard error/loading/analytics states, and voted cooldown banners. Task 5 review restored the account load-error retry panel.

## Task 6 browser checks (2026-12-19)

These checks ran on the dev preview with a temporary SQLite database and `APP_ORIGINS` set to the preview origin. The temporary API and database were removed after the checks.

- **Projects bookmarks and Saved filter:** the empty Saved state showed “No saved projects yet.” with the Browse all projects link. Clicking a card bookmark set `aria-pressed="true"` and did not open a modal. The project modal bookmark toggled off and on, and `Escape` closed the modal after the keydown fix. The Saved filter showed the saved project at 1440 px and 390 px.
- **Resources bookmarks, Saved filter and guest progress:** the empty Saved state showed “No saved resources yet.” with the Browse all resources link. Clicking a resource bookmark kept the page at `/resources` and set `aria-pressed="true"`. Guest progress marked one step done, saved `maplestack.launchPath.v1`, and stayed done after reload.
- **Guest merge:** after registering and confirming a temporary account, the guest saved project, resource and completed step appeared in `/api/account/state`, My Stack showed 1 project, 1 resource and 1 of 5 steps, and the guest local-storage keys were cleared.
- **Full and empty lists:** Projects saved all 32 cards, Resources saved all 16 cards, and Account completed all 5 launch steps. My Stack showed 32 projects, 16 resources and 5 of 5 steps with no horizontal overflow at 1440 px (scrollWidth 1425) and 390 px (scrollWidth 375). Remove buttons removed a project and a resource with toasts and matching API counts. Step links used `/resources#step-<id>`. After clearing saved items and progress, My Stack showed both empty states and 0 of 5 steps with no overflow.
- **Dark theme:** Account at 390 px and Projects at 390 px and 1440 px had no horizontal overflow, and the dark panel and active bookmark colors matched the theme tokens.
- **Account-load race guard (2026-12-19):** On the dev preview with a temporary API, the browser delayed `/api/account/state` by 4 seconds. While signed-in state was pending, all launch step buttons, resource bookmarks and project bookmarks had `aria-disabled="true"`, bookmarks had `aria-busy="true"` with “Loading saved items…” labels, the reset button was disabled, and the launch path showed “Loading your saved progress…”. Real mouse clicks on a resource bookmark and on a launch step before the state response changed no pressed state, wrote no `maplestack.saved.v1` or `maplestack.launchPath.v1` keys, and sent no `/api/account/saved*` or `/api/account/progress*` requests. After the 200 state response, the account’s saved project and completed step appeared, the early-clicked step stayed unchecked, controls unlocked, and a later project bookmark sent `PUT /api/account/saved/project/...` without writing guest storage. On `/resources` after session clear, the delayed 401 guest response also kept controls disabled and early clicks wrote nothing; after the 401, guest controls unlocked, a step and resource bookmark saved to guest local storage, and no API writes were sent. The temporary database and API were removed after the checks. This browser check covered pending 200 and 401 responses; the later `ready` guard for a failed first load (500 or network error) was verified by typecheck and build only, not in a browser.

## Task 7 browser checks (2026-12-19)

These checks ran on the dev preview with a temporary SQLite database, two temporary accounts (one in `ADMIN_EMAILS`) and `APP_ORIGINS` set to the preview origin. The temporary API and database were removed after the checks, and the normal dev API was restored.

- **Guest and signed-in suggestion entry points:** as a guest, Projects and Resources showed a `Sign in to suggest a project` or `Sign in to suggest a resource` link to `/account` and no suggestion button. As a signed-in confirmed account, both pages showed the suggestion button and opened the shared modal with the correct heading.
- **Validation and normalization:** submitting the empty project form showed the name, GitHub repository and summary errors. A valid project submission (`Browser-Org/Maple-Tool` as a GitHub URL) stored `payload.repo` as `Browser-Org/Maple-Tool` and `targetKey` as `browser-org/maple-tool`, showed the project notice, closed the modal and appeared in `/api/account/state`. A resource submission with `example.com/browser-guide` stored `https://example.com/browser-guide` as `payload.url` and `targetKey`, showed the resource notice and appeared in account state.
- **Account Submissions:** the owner's `/account` page showed both pending suggestions with `Pending review`, sent dates, and the copy `Approved entries are added in the next site update.` The owner did not see the Moderation panel. After review, the owner saw `Approved` and `Rejected` statuses and both staff notes.
- **Staff Moderation:** the confirmed staff account saw both Moderation panels. Pending suggestions included the submitting user's email. Approving the project with a note and rejecting the resource with a note left no pending suggestions; the Approved and Rejected filters showed the reviewed dates and notes. A custom listing was hidden, restored and deleted with confirmation; seed listings had no Delete listing control.
- **Narrow widths:** the `/account` page with the new submission and moderation sections had no horizontal overflow at 390 px (`scrollWidth` 375, `clientWidth` 375) and 320 px (`scrollWidth` 305, `clientWidth` 305).

## Task 7 dark theme and expired-session checks (2026-12-19)

These checks ran on the dev preview with a temporary SQLite database, temporary owner and staff accounts and `APP_ORIGINS` set to the preview origin. The temporary API and database were removed after the checks, and the normal dev API was restored.

- **Dark theme:** with `data-theme="dark"`, screenshots at 1440 px and 390 px were reviewed for the project suggestion modal with validation errors, Account Submissions cards and staff Moderation suggestion/listing panels. Modal fields, error text, status pills, notes, textareas, buttons and panels used the dark surfaces and readable contrast. The project modal at 390 px had `scrollWidth` 390 and `clientWidth` 390; Account Submissions and staff Moderation at 390 px had `scrollWidth` 375 and `clientWidth` 375.
- **Expired session on submissions:** the owner opened a filled project suggestion modal, then all sessions were deleted. Before the fix, clicking Send closed the modal and showed the guest sign-in link with no message. After the fix, the modal closed, the page showed `Your session expired. Sign in again to send a suggestion.` and the header changed to `Sign in`. The same check on `/resources` showed the same notice and guest state.
- **Expired session on staff moderation:** the staff account loaded Moderation, then all sessions were deleted. Before the fix, clicking Approve dropped to the sign-in form with no message. After the fix, the sign-in form showed `Your session expired. Sign in again.` and the header changed to `Sign in`.
- **Mobile note layout:** at 390 px, the `Your note:` label in Account Submissions previously wrapped onto two lines. After wrapping the note text in a span, the label measured 18 px high on one line, and the card had no horizontal overflow.

## Task 8 browser checks (2026-12-19)

These checks ran on the dev preview with a temporary SQLite database and `APP_ORIGINS` set to the preview origin. The temporary API and database were removed after the checks, and the normal dev API was restored.

- **Layout and theme:** `/account` showed the Settings section after Submissions with the change-password form, sign out button and delete-account form side by side at 1440 px (two columns, `scrollWidth` 1425) and one column at 390 px (`scrollWidth` 375). Light and dark screenshots showed readable fields, hints, error colors and the delete panel border.
- **Change-password errors:** submitting the empty form showed `Enter your current password.` and `Use at least 12 characters for your password.` with focus on the current password field. A confirmation mismatch showed `The two passwords do not match.` with focus on the confirm field. The wrong current password returned `Current password is incorrect.` inline on the current field with focus and kept the session. A short new password showed the length error inline with focus on the new password field.
- **Password change and sign out:** a valid change showed the toast `Password updated. Other sessions were signed out.`, cleared all three fields and kept the account signed in. Sign out returned to the sign-in form with the toast `Signed out.` and the header CTA changed to `Sign in`. Signing in with the new password reached the account page again.
- **Delete-account errors and confirmation:** the empty delete form showed `Enter your password.` and `Type DELETE to confirm.` with focus on the password field. Lowercase `delete` showed the confirmation error with focus on the confirm field. A wrong password showed `Password is incorrect.` inline with focus and kept the account. A valid submission with the password and `DELETE` returned to the sign-in form, showed `Your account and its data were deleted.`, changed the header CTA to `Sign in`, changed `/api/account/state` to `401`, and removed the account data in the temporary database.

## Export checklist

Copy these files and folders:

```text
src/
server/
scripts/
tests/
deploy/
public/
docs/
README.md
AGENTS.md
CHANGELOG.md
LICENSE
package.json
package-lock.json
eslint.config.js
.prettierrc.json
.prettierignore
playwright.config.ts
index.html
vite.config.ts
tsconfig.json
tsconfig.server.json
wrangler.local.jsonc
.env.example
.gitignore
```

Leave these out of a normal code export:

```text
node_modules/     # reinstall with npm ci
dist/             # rebuild with npm run build
dist-worker/      # rebuild with npm run build:worker
.wrangler/        # local Wrangler state
.sites.json       # local Sites IDs and URLs
data/             # local DB, WAL files, .dev-secret
.env / .env.*     # real secrets (keep .env.example)
screenshots/
backups/          # database backups contain account data
test-results/
playwright-report/
blob-report/
```

If you need to migrate existing data, stop the API first, then copy `data/maplestack.db` together with any `-wal` and `-shm` files. Keep the same `APP_SECRET` if signed voter cookies and rate-limit fingerprints should stay stable. Otherwise export code only and let the API create and seed a fresh database.

## Run the exported project

```bash
npm ci
npm run dev:api   # terminal 1, API on 127.0.0.1:8787
npm run dev       # terminal 2, frontend on localhost:3000
```

No environment variables are required for local development:

- `data/maplestack.db` is created automatically.
- `data/.dev-secret` is generated automatically.
- Emails print in the API log with `[email:dev]`.

The server does not load `.env` files automatically. Export variables or set them in the host environment.

## Production deployment

### Freebuff Sites (current live host)

- Production URL: `https://maplestack-k7mqnq.freebuff.site`. Preview URL: `https://maplestack-k7mqnq-preview.freebuff.site`. Both environments have separate D1 databases bound as `DB`.
- Build with `npm run build:site`, then deploy `dist-worker/manifest.json` with Sites (`manifestPath: "dist-worker/manifest.json"`). Deploy preview first, test it, then deploy production. Check the result with `sites inspect`; a successful deploy receipt alone does not prove `published: true`.
- Add secrets in Sites → Secrets for each environment: `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS` (staff access), and optionally `APP_SECRET`. Without the email secrets, public pages work but confirmation/reset emails fail and stay queued for retry. Without `APP_SECRET`, the Worker uses a generated value stored in D1 `site_settings`.
- The Worker has no Node built-ins, filesystem or long-lived timers. The outbox retries due messages on API requests (not `/api/health`). Rate limits are in D1 and shared across isolates. `GET /api/health` queries D1.
- Local Worker test: `npm run dev:worker` (config `wrangler.local.jsonc`, `APP_ENV=development`, local D1, email links in the Wrangler log). Do not use the development config for a public deployment.
- Backup/restore: the `npm run backup` and `npm run backup:check` scripts work on a local Node SQLite file only. No D1 backup or restore drill exists yet.
- Rollback: revert the bad commit, rebuild with `npm run build:site`, deploy the manifest to the affected environment, and re-check `/api/health`, assets, SPA routes and a state-changing request. This rollback has not been exercised and there is no D1 snapshot yet.

### Node server

1. Set environment variables in the host panel or shell:
   - `APP_SECRET` — random value of at least 32 characters.
   - `APP_BASE_URL` — public `https://` origin, no path, query or hash.
   - `RESEND_API_KEY` — key for a verified Resend domain.
   - `EMAIL_FROM` — sender on that verified domain.
   - `ADMIN_EMAILS` — optional comma-separated staff email allowlist for staff moderation routes. Invalid entries fail startup in development and production.
   - `DATABASE_PATH` — path on a persistent disk.
   - `TRUST_PROXY=1` — when an HTTPS reverse proxy is in front.
   - `APP_ORIGINS` — comma-separated extra browser origins allowed for state-changing API calls if a proxy rewrites `Host`. Entries must be origins with no path, query or hash and must use `https://` in production.
   - `PORT` must be a whole number from 1 to 65535 and `TRUST_PROXY` must be `1` or `0`; invalid values stop startup with exit code 1.
2. Run `npm ci && npm run build`.
3. Start with `npm start` from the repository root. `npm start` sets `NODE_ENV=production` and runs `node server/index.ts`.
4. Check `GET /api/health` returns `200 {"ok":true}` over HTTPS. A `503 {"ok":false}` means the SQLite query failed; the response has no path or detail.
5. Confirm cookies are `__Host-maplestack_session` / `__Host-maplestack_voter` with `Secure`, `HttpOnly`, `SameSite=Lax`.
6. Run one app process behind the proxy. `deploy/nginx.conf.example` and `deploy/maplestack.service` are starting points; see [docs/DEPLOYMENT.md](DEPLOYMENT.md) for the single-process rule, proxy headers, timeouts and compression (gzip for proxied responses; brotli needs `ngx_brotli`).
7. Back up with `npm run backup` on a schedule (default output `backups/maplestack-<timestamp>.db`). Copy backups off-site, keep 7 daily and 4 weekly copies, and run `npm run backup:check` monthly as a restore drill. See [docs/DEPLOYMENT.md](DEPLOYMENT.md#backups) for cron, retention and restore steps.

Before launch, replace the placeholder contact address `contact@maplestack.example` in `src/data/legal.ts` with a monitored mailbox. It is linked in the footer, Account page, Privacy policy and Terms of use.

The server serves the built frontend from `./dist`. Hashed `/assets/*` files get immutable one-year caching; `index.html`, root files and SPA routes get `no-cache`; missing `/assets/*` and file-like paths return `404`. The server replaces `__APP_BASE_URL__` in `index.html`, `/robots.txt` and `/sitemap.xml` with `APP_BASE_URL`. Only extensionless non-API paths fall back to `dist/index.html`, and unknown client routes show the not-found page. Start it from the project root. `npm run preview` serves `dist` only and does not start or proxy the API.

Logs are JSON lines. Request lines include method, path (no query string), status, duration and request id (`X-Request-Id`); server errors include stack traces. Tokens, passwords, request bodies and email bodies are not logged. Confirmation and reset emails wait in `email_outbox` and retry with backoff until sent or until the link expires; a restart resumes pending rows.

## Manual smoke checklist after deployment

Phase 4 live results (2026-12-20): public production and preview checks passed for health, headers, cache behavior, missing-asset `404`, SPA routes, robots/sitemap, fonts, origin `403`, and public pages at 1440 px and 390 px. The Playwright suite passed locally against the Node server. Everything below that needs real email, a signed-in account, staff access, a backup/restore or the full manual pass is still open on the live Site because the required Sites secrets and D1 backup/monitoring are not set up.

- [ ] Run the automated browser smoke suite (`npm run test:e2e`) against the built app first; it uses its own temporary database and fake mailer. Use this checklist for staging-specific checks, real email and production behavior.
- [ ] `GET /api/health` returns `200 {"ok":true}` with `Cache-Control: no-store` and an `X-Request-Id` header. A hashed `/assets/*` file returns `Cache-Control: public, max-age=31536000, immutable`; `/` and `/toplist` return `no-cache`; `/assets/missing.js` returns `404` with `no-store`. `/robots.txt` and `/sitemap.xml` return `200` `no-cache` with the public origin from `APP_BASE_URL`, and `/robots.txt` disallows `/account` and `/api/`. `/og-image.png` returns `200 image/png`.
- [ ] In a browser, confirm lazy page loads show the loading fallback and succeed, `/?project=<repo>` opens the project modal directly, an unknown path shows the not-found page with working links, and the first `Tab` press reveals the skip link. Open a modal and confirm the page behind it is `inert` and `Escape` closes it and restores focus. On mobile/touch, confirm the top-list table reads with row/column labels and small controls are at least 44 px.
- [ ] Open `/privacy` and `/terms` directly and from both footer links. Confirm titles, content sections, table-of-contents anchors, the cross-link and `mailto:` contact links work at 390 px and 1440 px in light and dark themes. On `/account`, confirm the legal note links to Terms, Privacy and Report abuse, and replace the placeholder contact address with a monitored mailbox before launch.
- [ ] `/` loads projects, filters/sort work, project modal opens and closes with `Escape` and focus returns.
- [ ] Theme toggle switches light/dark and persists after a reload. No flash of the wrong theme on load.
- [ ] `/resources` shows 16 resources, filters work, and launch path progress persists after reload.
- [ ] `/toplist` loads the 9 seeds, search/era/sort work, a vote increases the count and starts the 24-hour cooldown.
- [ ] A second vote or vote click during cooldown shows the cooldown message and does not increment.
- [ ] Visit link goes to `/api/go/:id` and redirects with `302` to the server website.
- [ ] Register with an email you control. In development, copy the confirmation link from the API log; in production, confirm the email arrives through Resend. The link uses `/account/confirm?token=...`.
- [ ] Open `/owners/confirm?token=bad` and confirm it redirects to `/account/confirm?token=bad` and keeps the token. Confirm an email, sign in and note the header CTA says “My account”. Add a listing from `/account`; the listing is live on `/toplist` at once; no DNS verification or Verified badge exists.
- [ ] Open analytics: 7/30/90-day ranges switch, loading/error/retry states work, table is in UTC.
- [ ] Make `/api/account/state` fail: `/account` shows “Could not load your account.” with a working **Try again** button. On `/` and `/resources`, confirm bookmark and launch-progress controls stay disabled, early clicks write no guest storage or API writes, and the launch path shows the retry message.
- [ ] Delay `/api/account/state` (for example in browser network throttling). Confirm bookmark and launch-progress controls stay disabled while the response is pending, early clicks write no guest storage or API writes, and controls unlock after a `200` account state or `401` guest response.
- [ ] With a second account, confirm another account cannot edit, delete or read analytics for the first account's listing (`403`).
- [ ] Edit the custom listing with **Edit listing** on `/account` and confirm the changes appear on `/toplist`. Duplicate website edits return `409` and seed edits return `400`.
- [ ] Delete a custom listing after confirmation with **Remove listing**. Seed listings must not be deletable (`400`). A hidden listing shows **Hidden by staff** on `/account`, and its edit modal says the listing stays hidden.
- [ ] With `ADMIN_EMAILS` set, use a confirmed staff account to hide and restore a listing and delete a custom listing. Confirm a hidden listing is absent from `/toplist`, view tracking, voting and `/api/go/:id`, and that a normal account gets `403` on `/api/admin/*`.
- [ ] As a guest, bookmark a project from its card and modal, bookmark a resource, filter both pages by Saved, and mark launch steps on `/resources`. Confirm the Saved empty states link back to browsing and reload keeps guest saves and progress.
- [ ] Sign in or confirm an account with guest saves and progress. Confirm they appear in `/account` My Stack, guest keys are cleared, remove buttons work, step links open `/resources#step-...`, and the account state matches `/api/account/state`.
- [ ] While signed in, add and remove saved items through `/api/account/saved/...` and mark/clear launch steps through `/api/account/progress/...`. Confirm `/api/account/state` reflects saved, progress and submissions, `POST /api/account/merge` ignores unknown values, and unknown direct writes return `400`.
- [ ] While signed in, use **Suggest a project** on `/` and **Suggest a resource** on `/resources`. Confirm empty-form errors focus the first invalid field, valid suggestions show a notice, and the new items appear under Submissions on `/account` with `Pending review`, a date and the next-site-update copy. As a guest, confirm both pages show a sign-in link instead of a suggestion button.
- [ ] Open a filled suggestion form, then expire the session. Submit and confirm the modal closes and the page shows `Your session expired. Sign in again to send a suggestion.` As staff on `/account` with an expired session, click Approve and confirm the sign-in form shows `Your session expired. Sign in again.` Check both in dark theme.
- [ ] In a second account, try to submit a project already in the catalog, a duplicate pending target, or an 11th pending suggestion; confirm `409` errors and that the first account's submissions are not visible to it. Confirm unknown non-staff calls to `/api/admin/submissions` and `/api/admin/servers` return `403`, and anonymous calls return `401`.
- [ ] As staff, open Moderation on `/account`. Approve one suggestion and reject another with notes. Confirm status filters show the records, the submitting owner sees status/date/staff notes, and pending lists clear. Hide, restore and delete a custom listing from Moderation; confirm seed listings can be hidden and restored but have no Delete listing control.
- [ ] On `/account` Settings, submit the empty change-password form, a mismatch, a wrong current password and a short password; confirm inline errors and focus. Change the password and confirm other sessions are signed out and this session stays signed in. Use Sign out and confirm `/account` returns to sign in, the header CTA says “Sign in”, old `/owners` URLs redirect to `/account`, and protected API calls return `401`.
- [ ] On `/account` Settings, try deleting the account without a password, with lowercase `delete`, and with a wrong password; confirm inline errors. With a test account, confirm the password and `DELETE`; confirm the page returns to sign in with a deletion notice, `/api/account/state` returns `401`, custom listings are gone, and seed servers remain.
- [ ] Click **Sync GitHub** on `/` and confirm it reports all 32 repos synced with no CSP errors in the console.
- [ ] Run `npm run backup`, then `npm run backup:check -- <backup file>`. Confirm `integrity_check: ok`, 0 foreign-key violations, and core table counts (including `email_outbox`) that match the live database.
- [ ] In the server log, confirm request lines are JSON with `requestId`, `method`, `path`, `status` and `durationMs`, and that no password, token or email body appears. With email delivery failing, confirm `Email delivery failed; retry scheduled` appears without the token and that the email arrives after the mail service recovers or the app restarts.
- [ ] On mobile widths (320–390 px), check toasts, modal layout and table overflow.

## Known issues and next steps

### 1. Live Resend delivery and Site account flows are unverified

- No real `RESEND_API_KEY`, verified sender or `ADMIN_EMAILS` exists in the workspace or in Sites secrets; the deployed preview and production databases have not received real account flows yet.
- Tests use a fake mailer; Node development prints the full email and link to the API log. Workers allow missing email env at boot so public pages work, but delivery fails and rows stay in `email_outbox`.
- Confirmation and reset emails queue in `email_outbox` and retry with backoff (30 s, doubling, 15 min cap) until sent or until the link expires. On Node a restart resumes pending rows; on Workers due rows run on API requests other than `/api/health`, so a pending email can wait for the next API request. Failed sends log JSON `Email delivery failed; retry scheduled` without tokens, recipients or bodies. Registration returns `201` and resend/forgot routes return generic `202` even when delivery fails.
- **Next step:** add `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS` and optionally `APP_SECRET` in Sites → Secrets for preview and production. Register an account on preview, confirm the link, test password reset, sign in, add/edit/delete a listing, vote, review a submission as staff, test saved/progress sync, change the password and delete the account. Then repeat the critical path on production. Test retry by adding an invalid key first and replacing it with a valid key.

### 2. State-changing requests through a rewriting proxy

- `POST`/`PUT`/`PATCH`/`DELETE` require an `Origin` header matching `Host` (HTTPS in production) or an origin listed in `APP_ORIGINS`.
- Through a tunnel or preview proxy that rewrites `Host`, set `APP_ORIGINS` to the public origin. Task 5 browser auth and listing checks, Task 6 saved-item/progress checks, Task 7 submission/moderation checks and Task 8 account-settings checks passed with the preview origin in `APP_ORIGINS`; preview-origin voting is still unverified.

### 3. Remaining test and tooling gaps

- There are no frontend unit tests. `npm test` has 21 API tests, and `npm run test:e2e` has 12 serial Playwright Chromium smoke tests covering the main flows. The browser suite runs Chromium only, with one worker, because it uses one temporary database and one fake mail sink.
- GitHub Actions run `50556372432` passed for the pushed pre-Phase 4 commit. The Phase 4 Sites changes are committed locally but not pushed, so CI has not run on them. Push and confirm the workflow before relying on CI for the Sites port.
- Worker-specific checks are local Wrangler plus public HTTP/browser checks on the live Site. Signed-in account, email, staff and voting flows have not been run on the deployed Worker. The Node E2E suite does not cover workerd behavior.
- Lint uses the TypeScript 6.0 API through the `typescript` npm alias (`@typescript/typescript6`) because typescript-eslint does not support TypeScript 7 yet. `@typescript/native` provides TypeScript 7 for `tsc`. Keep both aliases when updating TypeScript; do not replace the `typescript` alias with TypeScript 7 directly.
- Earlier Task 11 and Task 12 UI checks were manual browser checks and are recorded above; the automated E2E suite now covers the main user flows, but not every manual check.
- `npm run preview` serves `dist` without the API. Use `npm start` for a full production check.

### 4. Rate limits, Workers and Freebuff Sites limits

- All rate-limit counters live in the `rate_limits` table, keyed by HMAC-hashed IP or email fingerprint derived from `APP_SECRET`. They expire after their time window and are shared by all Node processes or Worker isolates that use the same database.
- On Node, SQLite still has one writer, so run one app process per database for write capacity. Workers use D1 and are limited by Freebuff Sites quotas: 200k requests per month, 20k per day, 200MB D1 storage, 200k D1 rows written per month and 20k per day (from `sites inspect`; no upgrade is applied).
- See [docs/DEPLOYMENT.md](DEPLOYMENT.md).

### 5. Seed changes need a migration

- `openDatabase()` seeds starter servers with `INSERT OR IGNORE`.
- Editing `src/data/servers.ts` does not update existing rows in an existing database. Use a fresh database for seed changes or add an explicit migration/update step.

### 6. Published contact address is a placeholder

- `CONTACT_EMAIL` in `src/data/legal.ts` is `contact@maplestack.example`. It is linked in the footer, Account page, Privacy policy and Terms of use.
- The `.example` domain is reserved for examples and does not deliver mail.
- **Next step:** replace it with a monitored abuse/contact mailbox and update `src/data/legal.ts` before launch. All contact mentions in the legal text, contact card, footer and Account note read `CONTACT_EMAIL`, so replacing the constant updates every link and text mention.

### 7. Smaller cleanup candidates (not required)

- `package.json` still lists `@fontsource-variable/bricolage-grotesque` and `@fontsource-variable/dm-sans`, but `src/main.tsx` imports only Fredoka, Nunito, Pixelify Sans and JetBrains Mono.
- The `/account` page supports auth, My Stack (saved projects, resources and launch progress), project/resource submissions, staff Moderation, Settings (change password, sign out, delete account) and My servers with hidden status, edit and delete listings. Old `/owners*` URLs redirect to `/account*`.
- `.env` loading is manual. If adding `--env-file` or dotenv support, keep production fail-fast validation and do not commit secrets.

## Where to look next

- [docs/PRODUCTION_PLAN.md](PRODUCTION_PLAN.md) — approved production plan, including the Account redesign and no-DNS listing model.
- [README.md](../README.md) — setup, env table, scripts, structure and deployment.
- [docs/API.md](API.md) — endpoints, payloads, errors, rate limits and cookies.
- [docs/DEPLOYMENT.md](DEPLOYMENT.md) — reverse proxy and systemd examples, single-process rule, backups, retention and restore drill.
- [AGENTS.md](../AGENTS.md) — agent rules, invariants, style architecture and known issues.
- [CHANGELOG.md](../CHANGELOG.md) — completed changes and verification record.
