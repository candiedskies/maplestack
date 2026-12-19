# AGENTS.md

Working guide for coding agents who take over MapleStack. Read this file, [README.md](README.md), [docs/HANDOFF.md](docs/HANDOFF.md), [docs/API.md](docs/API.md) and [docs/PRODUCTION_PLAN.md](docs/PRODUCTION_PLAN.md) before you change code.

## Verified baseline (2026-12-19)

These commands passed on Node `v24.22.1` / npm `11.19.1` from the project root:

```bash
npm run typecheck
npm run build
npm test
```

Results after Task 9: typecheck passed, build passed, 14 API tests passed with 0 failures. `npm run backup` and `npm run backup:check` passed on a temporary database: the backup excluded an uncommitted write from a second connection, the check restored the file to a temporary path with `integrity_check: ok`, 0 foreign-key violations and matching core table counts, and error paths exited 1. Earlier results: Task 8 browser checks with a temporary database and `APP_ORIGINS` passed for Settings in light and dark themes, password form validation and focus, wrong-current-password error, successful password change, sign out, delete-account validation, wrong delete password, and confirmed deletion with a sign-in notice and cleared session; no horizontal overflow at 1440 px or 390 px. The temporary database and API were removed, and the normal dev API was restored. Earlier results: Task 7 browser checks with a temporary database and `APP_ORIGINS` passed for guest sign-in links, project and resource suggestion modals with validation and normalized payloads, Account Submissions status/date/staff-note display, staff Moderation approve/reject with notes and filters, and custom listing hide/restore/delete while seed listings have no delete control; the new Account sections had no horizontal overflow at 390 px and 320 px. The temporary database and API were removed after the checks. A Task 7 follow-up check in dark theme passed with a temporary database: the suggestion modal, Account Submissions and staff Moderation had correct dark surfaces and no horizontal overflow at 390 px. An expired-session check found that suggestion submissions and staff actions dropped to guest or sign-in state with no message; both now show a clear session-expired notice, and the mobile user note wrap was fixed. Those fixes were browser-checked, and the temporary database and API were removed afterward. Earlier checks remain in [docs/HANDOFF.md](docs/HANDOFF.md): Account routes, add/edit/delete listing flow, saved filters, guest merge, My Stack and launch progress UI, and the delayed `/api/account/state` guard for pending 200 and 401 responses. A Task 6 review closed the failed-first-load case: controls stay blocked and actions reject until account state is known (`ready`); typecheck and build passed after that change, but the failed-first-load path was not browser-checked. `.github/workflows/ci.yml` runs `npm ci`, typecheck, build, tests and `npm audit --omit=dev` on pushes and pull requests. `package.json` declares Node `>=24` in `engines`.

Production CSP smoke check (2026-12-18): after adding `https://api.github.com` to `connectSrc`, `npm run build` and `npm test` passed again. `npm start` served `connect-src 'self' https://api.github.com`; the production bundle loaded and **Sync GitHub** synced all 32 repos with `200` responses and no console errors. The preview ticket proxy replaces the CSP header with `frame-ancestors *` for iframe previews, so the header itself was checked directly from the Node server. The production API test asserts this `connect-src` allowlist.

State at handoff:

- Baseline commit `7d45519` (`chore: record pre-Phase 1 baseline`) records all app files and docs. Phase 1 Tasks 1–5, Phase 2 Tasks 6–8 and Phase 3 Task 9 are complete and committed on this branch; check `git log --oneline` for the latest commit. Earlier commits include `10a3e4c Import cloud project files` and `9750b53 Initial cloud project`. Check `git status` before changes.
- No push or deploy was made. Ask the user before a push, deploy or destructive data change. Commits for approved plan tasks are allowed.
- `data/` is gitignored and was left clean of test accounts: `users`, `sessions`, `auth_tokens`, `votes` and `voter_totals` have 0 rows; `servers` has 9 seed rows; `claims` was dropped and `hidden_at` exists. A fresh database re-seeds the 9 starter servers automatically.
- Do not copy `data/.dev-secret` or a real database when exporting the project unless the user explicitly wants to migrate data.

## Commands

| Task | Command |
| --- | --- |
| Install exactly from lockfile | `npm ci` |
| Frontend dev server (port 3000, proxies `/api` to 8787) | `npm run dev` |
| API dev server (port 8787, watch mode) | `npm run dev:api` |
| Typecheck client and server | `npm run typecheck` |
| Build production frontend to `dist/` | `npm run build` |
| Run API tests | `npm test` |
| Production server (serves `dist/` and API) | `npm start` |
| SQLite backup (`VACUUM INTO`; uses `DATABASE_PATH`, `BACKUP_DIR` or an output path argument) | `npm run backup` |
| Restore a backup to a temp path and check integrity, foreign keys and core table counts | `npm run backup:check` |

- There is no lint or format script. There are no frontend tests.
- `npm test` creates temporary databases and uses a mock mailer. It does not touch `data/maplestack.db` or real networks.
- Run the smallest check that covers your change. For server logic, run `npm test` and `npm run typecheck`. For builds, CSS or routing, run `npm run build`. For a docs-only change, verify links and facts.
- The server reads `process.env` only and does **not** load `.env` files. Export variables in the shell or set them in the host environment.
- `npm run preview` does not proxy `/api`; use `npm start` for a full production check.

## Architecture map

### Backend (`server/`)

- `index.ts` — starts the Hono app with `@hono/node-server`, logs the dev email hint, handles `SIGINT`/`SIGTERM` with graceful shutdown and an 8-second exit timer.
- `app.ts` — all routes and middleware. Public top list, voting, view tracking, redirect tracking, account routes (`/api/account/*`), project/resource submissions, staff moderation routes (`/api/admin/*`), auth tokens, listings, owner edit/delete, analytics, hidden listing filtering and staff visibility control. `POST /api/account/submissions` checks the existing project/resource catalogs, open pending target, pending cap and rate limits. `POST /api/account/password` verifies the current password, applies the password rules, revokes all sessions and auth tokens and issues a fresh session cookie. `DELETE /api/account` verifies the password, deletes owner-added listings and the user row in one transaction, leaves seed rows and clears the session cookie. `GET /api/admin/submissions` and `PATCH /api/admin/submissions/:id` review suggestions with `userEmail`; `GET /api/admin/servers` lists all listings including hidden ones. Emails link to `/account/confirm?token=...` and `/account/reset?token=...`. `createApp(config, options)` accepts an injected `mailer` for tests.
- `config.ts` — reads and validates environment values. Production requires `APP_SECRET` (>= 32 chars), HTTPS `APP_BASE_URL` origin, `RESEND_API_KEY`, `EMAIL_FROM`. Parses `ADMIN_EMAILS` in development and production: trims, lowercases, deduplicates, validates each address and fails startup on invalid values. Exports `isAdminEmail(email, config)`. Production sets `serveFrontend`, `secureCookies`, and `__Host-` cookie names.
- `db.ts` — SQLite schema (including `saved_items`, `launch_progress` and `submissions`), WAL/foreign keys/busy timeout, seed insert, pruning, legacy migration (rebuilds old `servers` tables without `verified`, drops `claims`, adds `hidden_at`), and row mapping (`rowToPublicServer`, `rowToAccountServer`).
- `security.ts` — Argon2 hashing, SHA-256 session token hashes, signed voter cookie, HMAC IP/email fingerprints, origin check, in-memory rate-limit buckets.
- `email.ts` — Resend `POST https://api.resend.com/emails` with 8s timeout when a key is set; development log mailer otherwise.
- `validation.ts` — zod schemas for auth, listing, staff visibility, account merge and submission payloads. `submissionSchema` is a discriminated union for project and resource suggestions; `reviewSubmissionSchema` validates `status` (`approved` or `rejected`) and optional `staffNote` up to 500 characters. Listing tag validation trims entries, drops empty entries, removes case-insensitive duplicates and drops entries after the first 4 unique tags. It then enforces the 24-character limit on the kept tags, so extra tags do not cause a `400`. Merge normalization accepts arrays of mixed values, keeps unique non-empty strings and lets the route ignore keys outside the catalogs.
- `api.test.ts` — 14 API tests covering public API, content type, origin checks, rate limits, account auth, confirmation, reset, account saved items, launch progress, guest merge, cascade deletion, listings, owner edit/delete, analytics, voting, ownership boundaries, staff hide/restore/delete, hidden filtering, seed delete `400`, project/resource submissions with validation, catalog/duplicate conflicts, pending cap, rate limits, owner isolation and staff suggestion review, account password change and deletion, `ADMIN_EMAILS` parsing and production config.

### Operations (`scripts/`, `deploy/`)

- `scripts/backup-db.ts` (`npm run backup`) — opens the database raw (no migrations or seed), runs `VACUUM INTO` on a temporary file in the target folder, sets mode `600` and renames it into place. Uses `DATABASE_PATH` (default `data/maplestack.db`), `BACKUP_DIR` (default `backups`) or an explicit output path. Refuses to overwrite an existing file. Works while the app runs in WAL mode.
- `scripts/restore-check.ts` (`npm run backup:check`) — copies one backup file to a temporary folder, opens the copy, and checks `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, the 11 core tables and their row counts. Uses an explicit path or the newest `.db` file in `BACKUP_DIR`. Always removes the temporary folder.
- `deploy/nginx.conf.example` and `deploy/maplestack.service` — reverse-proxy and systemd examples. `docs/DEPLOYMENT.md` explains TLS, HTTP/2, gzip/brotli, timeouts, `TRUST_PROXY=1`, `APP_ORIGINS` on `Host` rewrites, the single-process rule, backup schedule, retention, off-site copy and the restore drill. These examples are not run on a real host yet. Both scripts are included in `tsconfig.server.json`.

### Frontend (`src/`)

- `App.tsx` — wraps the routes in `AccountProvider`; routes: `/`, `/resources`, `/toplist`, `/account`, `/account/confirm`, `/account/reset`; `/owners` and `/owners/*` redirect to the matching `/account*` path and keep the query string and hash; unknown paths redirect to `/`.
- `context/AccountContext.tsx` — shared account state and guest saved/progress storage. Loads `/api/account/state`; `401` means guest, not an error. Exposes `user`, `servers`, `saved`, `progress`, `submissions`, `isAdmin`, `loading`, `ready`, `error`, `refresh`, `saveItem`, `removeItem`, `setStep`, `clearStep` and `applyLocal`. `loading` is true during the first request; `ready` becomes true only after a `200` account state or a `401` guest response. `error` keeps a failed account load or refresh visible for the Account page retry panel; `401` stays a guest state, not an error. Guest keys are `maplestack.saved.v1` (`{ projects, resources }`) and `maplestack.launchPath.v1` (string array). `applyLocal` merges guest values through `/api/account/merge` and clears guest keys only after success.
- `components/Layout.tsx` — header, navigation, theme toggle, footer; scrolls to top on path change. Nav and footer say “Account”; the header CTA shows “Sign in” for guests and “My account” for signed-in users from `useAccount()`.
- `components/BookmarkButton.tsx` — shared bookmark toggle for projects and resources. Uses `AccountContext` `saveItem`/`removeItem`, sets `aria-pressed`, has a descriptive accessible label, stops click propagation so it does not open a card or modal, and does not stop key events so `Escape` still closes modals.
- `pages/ProjectsPage.tsx` — local project list (`src/data/projects.ts` + `repoStats.json`), category/Saved filters, language/search filters, sort, 12-card pages, client-side GitHub sync cached in local storage, project modal and bookmark buttons. The Saved filter and bookmark state come from `AccountContext`. Signed-in users get **Suggest a project**, which opens `SubmissionModal`; guests get a sign-in link. A successful suggestion shows a notice and refreshes account state.
- `pages/ResourcesPage.tsx` — resources and launch path from `src/data/resources.ts`; resource bookmark buttons, Saved filter, resource suggestions and launch progress from `AccountContext`. Guests write through the context to local storage; signed-in users write through the API. Signed-in users get **Suggest a resource** with `SubmissionModal`; guests get a sign-in link. A successful suggestion shows a notice and refreshes account state. Launch controls use `ready` and `accountLoading`; a failed account load shows retry copy instead of enabling guest writes.
- `pages/TopListPage.tsx` — fetches `/api/toplist`, tracks views once, renders podium when no controls are active, ranks list rows, handles voting, cooldown timers and toasts.
- `pages/AccountPage.tsx` — all account auth screens (loading, load-error retry, sign in, register, forgot password, check email, confirmation, reset), the My Stack section via `AccountStack`, Submissions via `AccountSubmissions`, staff Moderation via `AccountModeration` when `isAdmin` is true, and My servers dashboard (owned listings from `AccountContext`, hidden status, edit/add via `SubmitServerModal`, analytics panel, delete confirmation, toast). Sign-in, confirmation and reset refresh account state and call `applyLocal()` to merge guest saved data/progress. Claim and DNS verification UI were removed in Task 2.
- `components/account/AccountStack.tsx` — signed-in My Stack panel: saved projects and resources with remove buttons and external links, plus launch progress with completed count, progress bar, step checkboxes and step links to `/resources#step-...`.
- `components/account/AccountSubmissions.tsx` — signed-in user's project and resource suggestions with status, sent/reviewed dates, user note, staff note and empty-state browse links. Its copy says approved entries are added in the next site update.
- `components/account/AccountModeration.tsx` — staff-only panel: status filters and pending/all suggestion cards with note field, Approve and Reject; listing cards with Hide/Restore/Delete and confirm-delete. It uses refs for `onAuthFailure` to avoid reload loops from the non-memoized `AccountPage` callback.
- `components/SubmissionModal.tsx` — shared project/resource suggestion modal. Validates fields, focuses the first invalid field, limits notes to 500 characters and shows the next-site-update copy. Calls `onSubmit` from Projects or Resources page.
- `components/account/AccountSettings.tsx` — change-password form with inline errors and focus management, sign out button, and delete-account form that requires the password and typed `DELETE` confirmation and explains what is deleted. Changing a password signs out other sessions; deleting the account returns to the sign-in form with a notice.
- `lib/submissions.ts` — shared project repo reference and resource URL normalization plus suggestion payload summary helpers. Files imported by server code use explicit `.ts` import extensions so Node can run server TypeScript directly.
- `components/ProjectCard.tsx`, `components/ProjectModal.tsx` — render `BookmarkButton`; the project card ignores key events from child controls so bookmark activation does not open the card modal.
- `components/SubmitServerModal.tsx` — client-side validation of listing fields and confirmation checkbox; keeps the first 4 tags without rejecting extra tags; supports add and edit mode (`editingServer`) and calls `onSubmit` from `AccountPage`.
- `components/VoteButton.tsx` — voted/cooling state with `aria-disabled="true"`, and busy state (`Voting…`).
- `components/Modal.tsx` — portal to `document.body`, focus on open, `Escape` close, Tab focus trap, body scroll lock, focus restore.
- `components/Logo.tsx`, `components/ThemeToggle.tsx`.
- `lib/api.ts` — typed same-origin `fetch` wrapper; `ApiError` carries `status`, `code`, `retryAfterSeconds`. Use it for API calls instead of raw `fetch`.
- `lib/format.ts`, `lib/storage.ts`, `lib/theme.ts` — formatting, safe local-storage JSON helpers (including `removeKey`), theme read/apply/save.

### Styles (`src/styles/`)

- `src/styles.css` import order: `base.css`, `projects.css`, `modals.css`, `resources.css`, `toplist.css`, `owners.css`, `responsive.css`, `dark.css`.
- `base.css` — MapleStory palette tokens, fonts, reset, shared layout, buttons, forms, header, footer, animations. This is the only token source.
- Page files hold page/component styles only. Do not add new shared tokens in page files.
- `responsive.css` holds media queries for all pages, including owner breakpoints at 1040/720/520 px and tablet/mobile rules.
- `dark.css` is the theme override layer and must stay last.
- `maple.css` was intentionally removed. Do not recreate it.
- Fonts: Fredoka (display), Nunito (body), Pixelify Sans (pixel labels), JetBrains Mono (mono), imported in `src/main.tsx`.

## Invariants and conventions

### API and security

- Every state-changing `/api/*` request (`POST`, `PUT`, `PATCH`, `DELETE`) must have an `Origin` header that matches the request `Host` (same origin, HTTPS only in production) or is listed in `APP_ORIGINS`. Keep this middleware when adding routes. The frontend `api.ts` wrapper sends same-origin requests with `credentials: 'same-origin'`.
- JSON request bodies must use `Content-Type: application/json` (parameters such as `charset=utf-8` are allowed). Missing or other content types return `415`. Body limit is 32 KiB (`413` otherwise).
- All `/api/*` responses get `Cache-Control: no-store`.
- `secureHeaders` applies site-wide, including static files. The CSP `connect-src` allows `'self'` and `https://api.github.com` for the Projects page GitHub sync. If client code needs a new external host (fetch, images, fonts, frames), update the CSP in `server/app.ts` and allow only the exact origin.
- Session tokens are random 32-byte base64url values; only SHA-256 hashes are stored. Session TTL is 14 days. Production uses `__Host-` cookies, `Secure`, `HttpOnly`, `SameSite=Lax`.
- Voter identity is a signed `httpOnly` cookie valid for 400 days. It is not the same as an owner session. Changing `APP_SECRET` changes derived voter/IP/email keys; set a stable value in production.
- Email confirmation and reset tokens are 32-byte base64url values (43 chars), stored hashed. Only the newest token per user and purpose stays valid. Confirm tokens live 24 hours; reset tokens live 1 hour. Confirming or resetting consumes the token; password reset also deletes all sessions for that user and confirms an unconfirmed email.
- Password rules: 12–128 characters. Passwords must not include the email local part (case-insensitive) when the local part has 4 or more characters. Email addresses are trimmed and lowercased.
- `auth_tokens` and `sessions` are pruned on startup and when tokens are issued. Raw `votes` and `view_seen` are pruned to a 48-hour window during view/vote tracking. `voter_totals`, `daily_stats` and server vote counters are cumulative.
- Rate limits are in memory in `server/security.ts`. They are per process and reset on restart. They are not shared across replicas.
- Never redirect to a stored URL without `toHttpUrl()`. `GET /api/go/:id` must stay limited to `http`/`https`.
- Listing IDs are slug + `-` + 6 random hex chars. Website uniqueness is enforced by a case-insensitive unique index, and app logic checks before insert.
- Seed listings (`is_seed = 1`) cannot be deleted or edited by owners. Owner edit and delete routes check `is_seed` before ownership, so a seed returns `400`. Owners can edit and delete only their own custom listings. Staff can hide or restore any listing and delete owner-added listings; seed listings can be hidden but not deleted. Deleting a server cascades votes, daily stats and view_seen.
- Hidden listings (`servers.hidden_at IS NOT NULL`) must stay out of `/api/toplist` (including `votedAt` ids), view tracking, voting (vote returns `404`) and `/api/go/:id` (plain-text `404 Listing not found.`). `GET /api/account/state` includes owned hidden listings with `hidden: true`; owner analytics still works for hidden listings.
- Staff routes require a confirmed session and an email in `ADMIN_EMAILS`. Non-staff accounts get `403`; missing sessions get `401`. `GET /api/account/state` returns `isAdmin` for UI display only; authorization must always run in `requireAdmin`. `GET /api/admin/servers` returns all listings including hidden ones so the Moderation UI can restore them.
- Submissions accept a project repo as `owner/name` or a GitHub URL, stored in `payload.repo` as `owner/name` with lowercase `targetKey`; resource URLs pass `toHttpUrl()`, are stored normalized in `payload.url`, and use the lowercase URL as `targetKey`. The server rejects targets already in `PROJECTS` or `RESOURCES`, open duplicate pending targets, and accounts with 10 pending suggestions (`409`); `POST /api/account/submissions` is limited to 10 / hour / IP and 10 / hour / account. Suggestions belong to the author; `GET /api/account/state` returns only the author's own items, while `GET /api/admin/submissions` and `PATCH /api/admin/submissions/:id` return `userEmail` only to staff. Approved suggestions stay in the record and their entries are added to `src/data/` manually in the next site update; UI copy must say approved entries are added in the next site update.
- Seed rows are inserted with `INSERT OR IGNORE`. Updating objects in `src/data/servers.ts` will **not** change rows in an existing database. Write an explicit migration or seed refresh if seed content changes.
- Schema changes must be idempotent. There is no migration framework. Example: `openDatabase()` checks `PRAGMA table_info(users)` and adds `email_verified_at` if missing, marking old accounts verified with `created_at`. It also rebuilds old `servers` tables to drop `verified`, add `hidden_at` and drop `claims`.
- Email delivery errors are logged in `deliverEmail()` and swallowed. Registration still returns `201` and unknown/known resend or forgot calls return generic `202` replies to avoid account enumeration. Keep these generic replies.
- `POST /api/servers/:id/vote` limit order: 60 attempts / 10 min per IP; then 24-hour cooldown per voter+server, 8 accepted votes per day per IP+server, 30 accepted votes per hour per IP. When a vote is blocked, set `Retry-After` and return `{error, code, retryAfterSeconds}` with `429`.

### Frontend behavior

- **Toasts must portal to `document.body`.** `.page` runs `pageIn` with a `translateY` transform for 0.35 seconds. A `position: fixed` toast inside `.page` is anchored to the animated page, not the viewport, and jumps. Keep `createPortal(..., document.body)` in `TopListPage.tsx` and `AccountPage.tsx`. Modal already portals to `document.body`.
- `.toast` in `modals.css` uses `width: max-content`, `max-width: min(560px, calc(100% - 28px))`, `overflow-wrap: anywhere`. Keep the viewport clamp and wrapping so narrow screens keep 14 px side margins and long text wraps inside the box.
- Busy buttons use `aria-disabled="true"` plus a guard in the click handler instead of native `disabled`, so focus stays put and layout does not shift. The busy vote button is not `.voted`, so `.btn[aria-disabled='true']:not(.voted)` dims it and shows `not-allowed`. Voted buttons use `.voted` and stay visually unchanged when clicked during cooldown (the handler shows a toast).
- `VoteButton` shows a countdown when cooling. `TopListPage` refreshes the list after a `429` vote error so stale cooldown state is corrected.
- Auth confirmation and reset routes share `AccountPage` via `location.pathname` and `?token=`. Confirmation is attempted once per link; leaving the route resets the guard for browser Back. Old `/owners/confirm?token=...` and `/owners/reset?token=...` URLs redirect to the matching `/account*` path and must keep the query string.
- `AccountPage` uses request IDs in `analyticsRequest` to ignore stale analytics responses. Keep this when adding range changes or retries.
- Route and email copy says “account”, not “owner account”, except where it refers to a server listing owner. Keep `/account`, `/account/confirm` and `/account/reset` as the canonical paths.
- Account guest keys use `maplestack.saved.v1` and `maplestack.launchPath.v1`. On sign-in, call `refresh()` then `applyLocal()`; `applyLocal` clears guest keys only after the merge succeeds. Do not clear guest keys before a successful merge.
- Projects, Resources, AccountStack and BookmarkButton read and write saved items and launch progress through `useAccount()`. Do not read or write `maplestack.saved.v1` or `maplestack.launchPath.v1` directly in pages; guest persistence belongs to `AccountContext`.
- While `AccountContext.loading` is true or `AccountContext.ready` is false, `saveItem`, `removeItem`, `setStep` and `clearStep` reject, and `BookmarkButton`, the Resources launch controls and `AccountStack` controls stay disabled (`aria-disabled` or native `disabled`). A pending load throws `Your account is still loading. Try again in a moment.`; a failed first load throws `Your account could not load. Try again from the Account page.` Since `ready` becomes true only after a `200` state or a `401` guest response, a slow or failed first load cannot write guest storage that a later retry or reload would overwrite. Keep these guards.
- `BookmarkButton` stops click propagation so clicking a bookmark on a project card or inside the modal does not open or close the modal. Do not stop `keydown` propagation there: `Escape` must still reach `Modal` to close dialogs. `ProjectCard` ignores key events whose target is a child control.
- API calls in components go through `src/lib/api.ts`. Do not scatter raw fetch URLs in components (the GitHub API sync in `ProjectsPage` is the one deliberate external fetch).
- Local storage keys are versioned: `maplestack.theme.v1`, `maplestack.repoStats.v1`, `maplestack.launchPath.v1`, `maplestack.saved.v1`. `public/theme.js` and `src/lib/theme.ts` must agree on the theme key and meta colors (`#FBF2DE` light, `#101a17` dark).
- Accessibility patterns already in place: labelled dialogs and forms, `aria-pressed` on toggles/pills, `aria-busy` on busy actions, `aria-live` status toasts, `aria-hidden` on decorative icons, visible `:focus-visible` outline, reduced-motion media query. Preserve them.

### CSS rules

- Add new shared tokens or controls to `base.css`. Add page-specific rules to that page's file. Add responsive overrides to `responsive.css`. Add dark overrides to `dark.css`.
- Do not reintroduce removed dead selectors or tokens without a markup use. The previous cleanup removed `maple.css`, dead tokens such as `--brown-soft` and `--blue`, and unused utility rules.
- Keep `.btn-ghost` in `base.css`; it sets the 3 px small-button shadow geometry. Removing it changes small ghost buttons.
- The site uses a warm MapleStory palette and pixel accents. Keep the look "less busy and more maplestory": simple surfaces, clear hierarchy, playful accents.
- There is no visual baseline test. If you change CSS, view the affected pages at narrow and wide widths in light and dark themes.

## Data model notes

Tables in `server/db.ts`: `users`, `sessions`, `auth_tokens`, `servers`, `votes`, `voter_totals`, `daily_stats`, `view_seen`, `saved_items`, `launch_progress`, `submissions`. `src/data/` is tracked source; `.gitignore` ignores only the root `/data` folder.

- `servers.era` allows `classic`, `postbb`, `modern`.
- `servers.hidden_at` is `NULL` for visible listings and a millisecond timestamp for hidden listings. `hidden` is not a stored column; API mappers derive `hidden: row.hidden_at !== null`.
- `servers` has no `verified` column and there is no `claims` table. Seed rows have `is_seed = 1` and no owner. Custom listings have `is_seed = 0` and `owner_user_id` set to the creator. A new custom listing is live at once after account confirmation.
- `POST /api/servers` returns the public server directly. `PATCH /api/account/servers/:id` uses the same field rules, returns `400` for seed rows, and enforces a case-insensitive unique website excluding the listing's own id. `GET /api/account/state` returns `{ user, servers, saved: { projects, resources }, progress, submissions, isAdmin }`; each server includes `hidden`.
- Account saved items and progress require a session. Direct writes validate project keys against `PROJECTS`, resource ids against `RESOURCES` and step ids against `LAUNCH_STEPS`, returning `400` for unknown values. `POST /api/account/merge` is idempotent and ignores unknown and non-string guest values. Deleting a saved item that is not saved returns `404`. `DELETE /api/account/progress/:stepId` is idempotent. `saved_items`, `launch_progress` and `submissions` rows cascade when the user row is deleted.
- `submissions` stores `id`, `user_id`, `kind`, `target_key`, JSON `payload`, `status` (`pending`, `approved` or `rejected`), `staff_note`, `created_at`, `reviewed_at` and `reviewed_by`. A partial unique index allows only one `pending` suggestion per `(kind, target_key)`; reviewed suggestions do not block a later suggestion. The pending cap is 10 per user. `reviewed_by` becomes `NULL` if the reviewer is deleted.
- Analytics are computed from `daily_stats` in UTC day buckets, with missing days filled with zeros. `clickRate = clicks / views` or `0` when views are zero.
- `daily_stats.votes` increments with accepted votes; `servers.votes` is the displayed cumulative count (seeds have initial demo values, new listings start at 0).

## Known issues and next steps

1. **Live Resend delivery is unverified.** No `RESEND_API_KEY` or verified sender was available. Tests use a fake mailer; development prints emails to the API log. Verify a real confirmation and reset email with a Resend key and verified domain.
2. **Proxy-origin auth/vote POSTs need `APP_ORIGINS`.** When a proxy or tunnel rewrites the `Host` header, set `APP_ORIGINS` to the public origin. Do not assume state-changing calls work through a new proxy host without that variable. Task 5 browser auth and listing checks passed with the preview origin in `APP_ORIGINS`; preview-origin voting is still unverified.
3. **No frontend tests, E2E tests, lint or format script.** Only API tests exist. If you touch complex UI state, consider adding a focused test or document manual checks.
4. **Rate limits are per process and in memory.** Run one app process per database; a multi-replica deployment needs a shared store for rate limits and sessions. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
5. **`.env` files are not loaded automatically.** Use host environment settings or export values before starting. If you add `.env` loading, do not change production fail-fast behavior silently.
6. **Account UI is complete for Phase 2.** The `/account` page supports auth, My Stack (saved projects, resources and launch progress), project/resource submissions, staff Moderation, Settings (change password, sign out, delete account) and My servers with hidden status, edit and delete listings. The old `/owners*` URLs redirect to `/account*`.
7. **Minor dependency cleanup candidate:** `package.json` lists `@fontsource-variable/bricolage-grotesque` and `@fontsource-variable/dm-sans`, but `src/main.tsx` imports only Fredoka, Nunito, Pixelify Sans and JetBrains Mono. Confirm nothing else uses them before removing.

## Export checklist

Copy the source and config files, not generated or secret files:

- Include: `src/`, `server/`, `scripts/`, `deploy/`, `public/`, `docs/`, `README.md`, `AGENTS.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`, `index.html`, `vite.config.ts`, `tsconfig.json`, `tsconfig.server.json`, `.env.example`, `.gitignore`.
- Exclude: `node_modules/`, `dist/`, `data/`, `backups/`, `.env`, `.env.*` (except `.env.example`), `screenshots/`. Backups contain account data.
- The next owner runs `npm ci`, sets production variables, runs `npm run build` and `npm start` from the repository root.
- A fresh database is created and seeded automatically. If migrating real data, back up and copy `maplestack.db` (with WAL/SHM files when present) and set the same `APP_SECRET` to keep signed voter cookies and rate-limit fingerprints stable.

## Recent handoff summary

- MapleStory restyle and CSS cleanup are complete: 8 stylesheets, one source of truth, `maple.css` removed, owner media queries moved to `responsive.css`.
- Phase 1 Tasks 1–5 are complete: CI and Node engine requirement, removal of DNS verification/claims/Verified badge with old-schema migration, listing edit and staff moderation APIs, `/api/owner/*` to `/api/account/*` rename, hidden listing filtering, `ADMIN_EMAILS` config validation, account saved items/progress/merge routes, the shared `AccountProvider` with guest merge storage, and the Account page with `/account*` routes, redirects, listing edit/delete UI and edit-mode listing modal.
- Phase 2 Task 6 is complete: `BookmarkButton` on project cards, project modal and resource cards; Saved filters with empty states on Projects and Resources; Resources launch path wired to `AccountContext`; Account page My Stack section with saved projects/resources, remove buttons, launch progress and step links. Guest saves and progress merge into the account on sign-in. Browser checks passed at 390 px and 1440 px for empty, partial and full lists, no horizontal overflow and dark theme. A browser check caught and fixed a `BookmarkButton` keydown bug that blocked `Escape` in the project modal. A follow-up guard blocks bookmark and launch-progress actions while account state loads; the delayed-state browser check passed for signed-in and guest responses.
- Phase 2 Task 7 is complete: project and resource suggestion routes with normalization, catalog/duplicate/pending-cap checks and rate limits; `POST /api/account/submissions`; staff `GET /api/admin/submissions`, `PATCH /api/admin/submissions/:id` and `GET /api/admin/servers`; shared `SubmissionModal` on Projects and Resources with guest sign-in links; Account Submissions and staff Moderation sections; `ProjectCard`/page/account CSS updates. `npm run typecheck`, `npm run build` and `npm test` passed (13 tests). Dev-preview browser checks with a temporary database covered validation, normalized project/resource submissions, Account status/date/note display, staff approve/reject with notes and filters, custom listing hide/restore/delete, seed delete absence, owner visibility and no horizontal overflow at 390 px and 320 px; the temporary database and API were removed afterward. A follow-up dark-theme check confirmed the new screens, and an expired-session check found missing messages after a 401; Projects/Resources and Account now show session-expired notices, and the mobile user note layout was fixed and browser-checked.
- Account screens still include email confirmation, password reset, analytics and clean error/loading states. Top-list toasts portal to `document.body`; toast width/wrapping and busy vote styling were fixed and measured in the browser earlier. Browser checks passed after Task 5 for `/account`, old `/owners` redirects with tokens, and add/edit/delete listing flows.
- Phase 2 Task 8 is complete: `POST /api/account/password` and `DELETE /api/account` with current-password checks, password rules and rate limits; `AccountSettings` with change password, sign out and typed-confirmation account deletion; the account bar sign out moved into Settings. `npm run typecheck`, `npm run build` and `npm test` passed (14 tests). Dev-preview browser checks with a temporary database covered Settings light/dark layouts, password validation/focus, wrong-current error, successful change, sign out, delete validation, wrong delete password and confirmed deletion with a sign-in notice; the temporary database and API were removed and the normal dev API restored.
- Phase 3 Task 9 is complete: `npm run backup` (`scripts/backup-db.ts`, WAL-safe `VACUUM INTO` backup) and `npm run backup:check` (`scripts/restore-check.ts`, temporary restore plus integrity, foreign-key and 11-table count checks); `deploy/nginx.conf.example`, `deploy/maplestack.service` and `docs/DEPLOYMENT.md` cover TLS/HTTP/2/compression/timeouts, `TRUST_PROXY=1`, `APP_ORIGINS`, the single-process rule, backup schedule, retention, off-site copy and the restore drill; `.env.example` adds `BACKUP_DIR` and operations notes. Scripts were checked on a temporary database including a live writer and error paths; typecheck, build and 14 API tests passed. The proxy and service examples were not run on a real host.
- Docs were updated after Task 9. Full API and behavior details are in [docs/API.md](docs/API.md), [docs/HANDOFF.md](docs/HANDOFF.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Production CSP now allows only `'self'` and `https://api.github.com` in `connect-src`; the GitHub sync was smoke-tested under `npm start` with all 32 repos returning `200`, and the production API test covers the allowlist.
- Full API and behavior details are in [docs/API.md](docs/API.md) and [docs/HANDOFF.md](docs/HANDOFF.md).
