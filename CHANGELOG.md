# Changelog

All notable changes to MapleStack are recorded here. The project version is `0.1.0`. Earlier work was not tracked in a changelog file; this record starts with the completed application state on 2026-12-18.

## [Unreleased]

### Added

- **Production plan:** `docs/PRODUCTION_PLAN.md` records the approved Account redesign, no-DNS listing model, task order and servers table migration.
- **CI and runtime guard:** `.github/workflows/ci.yml` runs `npm ci`, typecheck, build, tests and `npm audit --omit=dev` on pushes and pull requests. `package.json` declares Node `>=24` in `engines`.
- **Baseline history:** `7d45519` records the application and docs before Phase 1 changes.
- **Phase 1 Task 2 — no-DNS listing model:** removed `server/verify.ts`, claim and verify routes, the pending-listing cap, the analytics verification gate, DNS/Verified UI and the `verified` column. The startup migration rebuilds old `servers` tables with `hidden_at`, drops `claims`, keeps rows and owner links, and checks foreign keys. Confirmed accounts publish listings immediately.
- **Phase 1 Task 3 — listing management and staff moderation:** added `ADMIN_EMAILS` parsing and validation plus `isAdminEmail` and `requireAdmin`; owner edit at `PATCH /api/account/servers/:id`; staff hide/restore at `PATCH /api/admin/servers/:id/visibility` and delete at `DELETE /api/admin/servers/:id`; account API rename to `/api/account/*` with state `{ user, servers, isAdmin }` and `hidden` on owned servers. Hidden listings are filtered from the toplist (`votedAt` included), view tracking, votes and `/api/go/:id`. Tags now keep the first 4 after trim and case-insensitive dedupe without rejecting extra or empty entries; only the kept tags face the 24-character limit. Owner edit and delete check seed listings before ownership, so seeds return `400`. Updated the old `/owners` API client and state field names; added tests for owner edit, duplicate edit, non-owner `403`, staff moderation, hidden filtering including `votedAt`, seed edit/delete `400` and `ADMIN_EMAILS` validation. Docs updated.
- **Phase 1 Task 4 — account state, saved items, launch progress and shared context:** added `saved_items`, `launch_progress` and `submissions` tables. `GET /api/account/state` now returns `{ user, servers, saved: { projects, resources }, progress, submissions, isAdmin }`. Added `POST /api/account/merge` for guest saves and progress, `PUT/DELETE /api/account/saved/:kind/:id` and `PUT/DELETE /api/account/progress/:stepId`; direct writes validate catalog keys and step ids (`400` for unknown), while merge ignores unknown and non-string guest values and is idempotent. Added `AccountProvider` around the app routes. It loads `/api/account/state`, treats `401` as guest, persists guest saves in `maplestack.saved.v1` and guest progress in `maplestack.launchPath.v1`, and exposes account actions plus `applyLocal`, which merges guest data and clears guest keys only after a successful merge. Added API tests for auth guards, add/remove, isolation, merge idempotence, unknown keys, submissions shape and cascade deletion. Docs updated.
- **Phase 1 Task 5 — Account page and route rename:** replaced `OwnersPage` with `AccountPage` using `AccountProvider`. Routes and email links now use `/account`, `/account/confirm` and `/account/reset`; old `/owners*` paths redirect to the matching `/account*` path and keep the query string. Layout uses the Account nav and footer link and shows “Sign in” or “My account” based on account state; Projects, Top list and Resources links point to `/account`. AccountPage supports My servers with hidden status, add and edit listing through `SubmitServerModal` edit mode, delete confirmation and analytics. Sign-in, confirmation and password reset refresh account state and merge guest saved data/progress. Server tests and docs use the new email links. Browser checks passed for `/account`, `/owners/confirm?token=bad` keeping its token, and adding, editing and deleting a listing. Review fixes restored the account load-error retry panel through `AccountContext.error`, kept state reload failures from showing as invalid confirmation or reset links, checked confirmation once per token, and made hidden-listing edit copy say the listing stays hidden. Docs updated.
- **Phase 2 Task 6 — saved filters, My Stack and launch progress UI:** added `BookmarkButton` to project cards, the project modal and resource cards. The button has a descriptive accessible label and `aria-pressed`, stops click propagation so it does not open a card or modal, and keeps key events flowing so `Escape` closes dialogs. Added Saved filters and empty states to Projects and Resources. Resources now uses `AccountContext` for launch steps and resource bookmarks instead of local page storage. Added signed-in `AccountStack` My Stack on `/account` with saved projects/resources, open and remove links/buttons, completed launch step count, progress bar, step checkboxes and step links to `/resources#step-...`. Guest saves and progress merge into the account after sign-in. Docs updated.

## [0.1.0] - 2026-12-18

### Added

- **Projects index (`/`):** 32 curated open MapleStory projects in 5 categories, with fallback GitHub stats from `src/data/repoStats.json` (snapshot `2026-12-18T04:00:00.000Z`), search, category and language filters, sorting, paging, detail modals and browser-side GitHub stats sync cached in local storage.
- **Resources page (`/resources`):** 16 curated resources in 6 categories and a 5-step launch path with progress saved in local storage.
- **Top list (`/toplist`):** API-backed rankings with 9 seed servers, podium for the top three, search, era filter, sort, 24-hour per-server voting, cooldown countdowns, podium and table layouts, view tracking, and visit links through `/api/go/:id` with click tracking.
- **Owner tools (`/owners`):** Registration with email confirmation, sign in/out, forgot password and password reset, add listing modal with validation, claim flow for unowned listings, DNS TXT website verification, 7/30/90-day analytics (views, clicks, votes, click rate, daily UTC table), and deletion of custom listings with confirmation.
- **API server:** Hono on Node 24 with SQLite (`node:sqlite`), zod validation, Argon2 password hashing, signed voter cookie, hashed session tokens, origin checks for state-changing requests, JSON content-type enforcement, 32 KiB body limit, security headers, in-memory rate limits, generic reply flows for email actions, and graceful shutdown.
- **Email delivery:** Resend REST API integration with a development log mailer that prints full messages, including one-time links.
- **DNS verification:** TXT record check at `_maplestack.<hostname>` with value `maplestack-verify=<token>`, with a 5-second timeout and race-safe ownership update.
- **Test suite:** 8 API tests using temporary databases, a fake mailer and a fake DNS resolver.
- **Documentation:** `README.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/HANDOFF.md` and `docs/API.md`.

### Changed

- **MapleStory restyle:** moved the UI to a warm MapleStory palette with pixel accents, Fredoka/Nunito/Pixelify Sans/JetBrains Mono fonts, updated cards, controls, header/footer and light/dark themes.
- **CSS cleanup:** reduced styles to 8 files with clear roles: `base.css` for tokens and shared rules, page files for component rules, `responsive.css` for all media queries, `dark.css` for theme overrides. Owner media queries moved to `responsive.css`. Removed dead tokens (`--brown-soft`, `--blue`), old reset rules, repeated font declarations, default borders/shadows, `background-size: auto`, redundant overrides, dead disabled selectors and the unused `select-full` class. Deleted `src/styles/maple.css`; removed the `auth-shell-single` class.
- **Busy vote styling:** `.btn[aria-disabled='true']:not(.voted)` now dims busy vote buttons and shows `not-allowed`, while voted buttons keep their normal look.
- **Theme boot:** `public/theme.js` applies the saved or system theme before React loads; `src/lib/theme.ts` shares the same storage key and meta theme colors.

### Fixed

- **Toast position during page entrance:** toasts in `TopListPage.tsx` and `OwnersPage.tsx` now portal to `document.body`. Before the fix, the `.page` entrance animation (`pageIn` with `translateY`) made fixed toasts jump with the animated page.
- **Toast width on narrow screens:** `.toast` now uses `max-width: min(560px, calc(100% - 28px))` and `overflow-wrap: anywhere`, preventing horizontal overflow and preserving 14 px side margins at 320 px and 390 px widths.
- **Small ghost button geometry:** restored the base `.btn-ghost` block after a cleanup check showed removing it changed small ghost button shadows from 3 px to 4 px.
- **Production GitHub sync CSP:** added `https://api.github.com` to `connect-src` in `server/app.ts`. The Projects page **Sync GitHub** button now works under `npm start`.
- **Auth and dashboard states:** added/confirmed email-pending screen, resend handling, invalid/expired link states, analytics loading/error states with retry, stale analytics response guard, and error banners for failed actions. Earlier browser checks confirmed error, loading and voted-cooldown behavior.
- **Task 6 account-load race:** while `/api/account/state` loads, bookmark and launch-progress controls are now disabled and `AccountContext` save/remove/step actions reject. Early clicks can no longer write guest local storage before the account state arrives and then be overwritten. `BookmarkButton` shows loading labels and spinner state, Resources launch steps and reset are guarded, and `AccountStack` actions check the loading flag. The delayed-state browser check passed for signed-in (200) and guest (401) responses.
- **Task 6 failed-load guard:** a fresh-eyes review found that a failed first `/api/account/state` load still unlocked controls as guest, so a later retry could overwrite guest writes. `AccountContext` now exposes `ready`, which becomes true only after a `200` account state or `401` guest response. Controls stay blocked and actions reject until then; failed loads show retry copy on the launch path and in bookmark labels. Duplicate loading checks in the Resources launch handlers were removed.

### Verified

Phase 2 Task 6 checks on 2026-12-19: `npm run typecheck` passed, `npm run build` passed, and `npm test` passed (12 tests, 0 failures). Dev-preview browser checks with a temporary database and `APP_ORIGINS` covered project and resource bookmarks, Saved filters and empty states, guest progress reload, the sign-in merge (guest keys cleared, account state matched), My Stack remove buttons and step links, and dark theme. My Stack was checked at 390 px and 1440 px with empty, partial (1 project, 1 resource, 1 step) and full (32 projects, 16 resources, 5 steps) lists; `scrollWidth` stayed within the viewport at both widths. A follow-up check delayed `/api/account/state` by 4 seconds: bookmark and launch-progress controls stayed disabled, early clicks wrote no guest storage or API writes, and the controls unlocked and worked after the account response. After the review added the `ready` guard, `npm run typecheck` and `npm run build` passed; the failed-first-load path was not browser-checked. The temporary database and API were removed after the checks.

Phase 1 Task 5 checks on 2026-12-19: `npm test` passed (12 tests, 0 failures), `npm run typecheck` passed, `npm run build` passed and browser checks passed for `/account`, `/owners/confirm?token=bad` redirect keeping the token, and adding, editing and deleting a listing. The browser flow used a temporary database and `APP_ORIGINS` set to the preview origin. Review browser checks with a mocked `/api/account/state` response confirmed the load-error **Try again** path and hidden-listing edit copy. Earlier CSP/browser checks below remain historical records.

On 2026-12-18, from the project root on Node `v24.22.1`:

- `npm run typecheck` passed.
- `npm run build` passed (Vite production build to `dist/`).
- `npm test` passed: 8 tests, 0 failures.
- Production CSP smoke check passed after the fix: `npm start` served `connect-src 'self' https://api.github.com` and `{"ok":true}` from `/api/health`. The production bundle synced all 32 GitHub repos (32 × `200` responses, 0 console errors). The preview ticket proxy replaces the CSP header with `frame-ancestors *` for iframe previews, so the header was verified directly from the Node server. The production API test now asserts the GitHub API source in `connect-src`.
- Earlier browser checks: toast stays fixed during `.page` animation after portaling; toast width measured at 320, 390, 520, 720 and 1440 px; busy vote button dimmed with `not-allowed`; voted buttons unchanged.
- Local test database was cleaned of test users, sessions, tokens, claims, votes and voter totals after checks. `data/` is ignored by git.

### Not verified / known issues

- **Live Resend delivery:** not tested with a real API key and verified sender. Tests use a fake mailer and development logs emails.
- **Successful real DNS TXT lookup:** not tested against a domain with a live TXT record. Tests use a fake resolver; the failure path was checked against a real NXDOMAIN.
- **State-changing requests through a rewriting proxy without `APP_ORIGINS`:** not verified. Same-host origin checks require the `Origin` header to match `Host` or an entry in `APP_ORIGINS`.
- **Frontend tests, E2E tests, lint and format:** no scripts or suites exist yet.
