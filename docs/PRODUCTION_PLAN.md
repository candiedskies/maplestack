# MapleStack Production Readiness Plan

> **For agentic workers:** Use the `executing-plans` skill to implement this plan task by task, or the `subagent-driven-development` skill for independent review after each task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Launch MapleStack as a production-ready community index with a unified Account area, email-verified server listings, saved projects and resources, synced launch progress, moderated submissions, and safe operations.

**Architecture:** Keep the React/Vite frontend and Hono/SQLite backend. **Deployment update (2026-12-20):** the same async Hono app also runs on Cloudflare Workers with D1 and static assets on Freebuff Sites; password hashing moved from Argon2 to Web Crypto PBKDF2-SHA256 and rate-limit counters from memory to the `rate_limits` table. The Node SQLite server, tests and backup scripts still work. Remove DNS verification and claims. Signed-in accounts own their own server listings and account data. A shared account context on the client syncs saved items and launch progress for signed-in users and falls back to local storage for guests. Staff accounts are selected by an environment allowlist and get a small moderation panel in the Account area.

**Tech Stack:** React 19, React Router 7, Vite 8, TypeScript, Hono 5, Node 24, `node:sqlite`, zod, Resend, Playwright for browser tests.

**Baseline (2026-12-18):** `npm run typecheck`, `npm run build` and `npm test` (8/8) pass. `npm audit --omit=dev` finds 0 vulnerabilities. The baseline commit `7d45519` records all application files and docs. Task 1 adds CI and the Node engine rule. The local database has 9 seed servers and no users, claims or votes.

**Spec:** The approved product decisions below replace the earlier production plan.

## Product decisions (approved 2026-12-18)

- Remove DNS TXT verification, the `claims` table, claim routes, verification routes and the 5-unverified-listing cap.
- Email confirmation at account creation is the only trust check. Login is blocked until the email is confirmed.
- A signed-in account can add a server listing. The listing appears on the public top list immediately. Owners can edit and delete their own listings and see analytics without a verification gate.
- Staff can hide or restore any listing and delete owner-added listings. Seed servers stay staff-managed. There is no self-serve claim flow for seed servers.
- Remove the public “Verified” badge and “Unverified” tag for now. Do not repurpose the old `verified` field for paid promotion.
- Replace the Owners tab and `/owners` routes with one Account tab at `/account`, `/account/confirm` and `/account/reset`. Redirect old `/owners*` URLs and keep query strings.
- First-release account features:
  - Saved projects and resources (“My Stack”) with a Saved filter on both pages.
  - Launch path progress synced to the account, with local progress for guests and a merge on sign-in.
  - Project and resource submissions, reviewed by staff in the Account area.
  - Account settings: change password, sign out and delete account.
- Later paid feature: a clearly labeled “Featured Servers” area above the normal ranking. Server owners will pay a monthly fee for placement, similar to gtop100. Do not build billing in the first release. Keep the data model and layout separate from organic ranking so it can be added later.

### Out of scope for the first release

- Private notes or status tags, shareable collections, link reports, comments, ratings, public profiles, GitHub login and maintainer pages.
- Automatic publishing of approved submissions. Projects and resources stay in `src/data/` for this release. Staff approve a submission, then add it in the next site update.
- Billing, checkout, subscriptions or paid placement UI.

## Global constraints

- Keep the existing API rules: JSON content type, 32 KiB body limit, origin check on unsafe methods, `Cache-Control: no-store` on `/api/*`, and `__Host-` cookies in production.
- All account data endpoints require a valid session. Users can read and change only their own data.
- Staff routes require a confirmed account whose email is listed in `ADMIN_EMAILS`. Staff can hide or restore any listing and delete owner-added listings. Seed listings can be hidden but not deleted.
- Never expose password hashes, session tokens, staff notes or other users' data in API responses.
- Seed servers remain editors' picks. Only owner-added listings can be deleted by their owner. Staff can hide any listing.
- Account deletion must remove the user's sessions, tokens, saved items, progress, submissions and owner-added server listings. Seed servers must stay.
- Do not commit secrets. Do not log one-time tokens or email bodies in production.
- Keep using `src/data/projects.ts`, `src/data/resources.ts` and `src/data/servers.ts` as the curated seed sources.
- Project identity for saved items is `project.repo`. Resource identity is `resource.id`. Step identity is `LaunchStep.id`.
- Route copy and email copy must say “account”, not “owner account”, except where it refers to a server listing owner.

## Review focus

These failure modes need tests in the task that owns them:

1. Guest saves or launch progress disappear, duplicate, or merge into the wrong account after sign-in.
2. Old `/owners/confirm?token=...` or `/owners/reset?token=...` links lose their token or break after the route rename.
3. A hidden listing still appears in `/api/toplist`, receives votes or views, or redirects through `/api/go/:id`.
4. A non-staff account can call moderation routes, read another user's submissions, or edit or delete another user's listing.
5. Account deletion removes a seed server, leaves orphaned owner listings, or leaves a valid session behind.

## Target data model and interfaces

### Database changes (`server/db.ts`)

- `servers`: remove `verified`; add `hidden_at INTEGER` (null when visible). Do not use `ALTER TABLE servers DROP COLUMN verified`: the existing column has `CHECK (verified IN (0, 1))`, so SQLite refuses to drop it. In `openDatabase()`, after creating missing tables and before seeding, check `PRAGMA table_info(servers)`. If `verified` exists or `hidden_at` is missing, rebuild the table once: turn `PRAGMA foreign_keys` off outside the transaction, start `BEGIN IMMEDIATE`, create `servers_new` with the target schema including `hidden_at` and without `verified`, copy every row with `hidden_at = NULL`, drop `claims` if present, drop `servers`, rename `servers_new` to `servers`, recreate the server indexes, run `PRAGMA foreign_key_check`, commit, and turn `PRAGMA foreign_keys` back on. Keep seed rows and owner links unchanged. On a fresh database, create `servers` with the target schema from the start and make the migration a no-op. Add a test that opens an old-schema database with seed and owner rows plus a claim, then verifies all rows survived, `verified` is gone, `hidden_at` is null and foreign keys are valid.
- `claims`: remove from schema; the migration drops it. No code reads or writes it.
- `saved_items`: `user_id TEXT REFERENCES users(id) ON DELETE CASCADE`, `kind TEXT CHECK (kind IN ('project', 'resource'))`, `item_key TEXT`, `created_at INTEGER`, primary key `(user_id, kind, item_key)`.
- `launch_progress`: `user_id TEXT REFERENCES users(id) ON DELETE CASCADE`, `step_id TEXT`, `completed_at INTEGER`, primary key `(user_id, step_id)`.
- `submissions`: `id TEXT PRIMARY KEY`, `user_id TEXT REFERENCES users(id) ON DELETE CASCADE`, `kind TEXT CHECK (kind IN ('project', 'resource'))`, `target_key TEXT` (lowercase `owner/name` for projects or normalized URL for resources), `payload TEXT` (JSON), `status TEXT CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending'`, `staff_note TEXT`, `created_at INTEGER`, `reviewed_at INTEGER`, `reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL`. Add a unique index on `(kind, target_key) WHERE status = 'pending'` so only one open suggestion exists per target.
- `users`: no new columns. Add `ADMIN_EMAILS` to `AppConfig`, parsed as comma-separated lowercase emails and validated in production and development.

### API changes (`server/app.ts`, `server/validation.ts`)

Remove:
- `/api/owner/servers/:id/claim`
- `/api/owner/servers/:id/verify`
- `/api/owner/state` (replaced by `/api/account/state`)
- `server/verify.ts` and all DNS resolver injection from tests and app options

Account routes (all require a session):
- `GET /api/account/state` returns `{ user, servers, saved: { projects, resources }, progress, submissions, isAdmin }`. `servers` includes the user's listings, including hidden ones with `hidden: true`. `submissions` includes the user's own suggestions. `isAdmin` is true only when the user's email is in `ADMIN_EMAILS`.
- `POST /api/account/merge` body `{ projects, resources, progress }` unions valid guest values into the account and returns the updated account state.
- `PUT /api/account/saved/:kind/:id` and `DELETE /api/account/saved/:kind/:id` add or remove a saved item. Return `400` for unknown project/resource keys and `404` when deleting an item that is not saved.
- `PUT /api/account/progress/:stepId` and `DELETE /api/account/progress/:stepId` mark or clear a launch step. Return `400` for unknown step ids.
- `POST /api/account/submissions` body is a project or resource suggestion. Store as pending; reject duplicate open targets and targets already in the curated catalog; limit to 10 pending per account and rate-limit like listing creation.
- `PATCH /api/account/servers/:id` edits an owned listing with the same field rules as creation. `DELETE /api/account/servers/:id` deletes an owner-added listing. Seed listings cannot be deleted by owners.
- `GET /api/account/servers/:id/analytics?days=7|30|90` works for any owned listing, including hidden listings; ownership is the only gate.
- `POST /api/account/password` body `{ currentPassword, newPassword }` verifies the current password, applies the same password rules, revokes all sessions and issues a fresh session cookie.
- `DELETE /api/account` body `{ password }` verifies the password, deletes the user's owner-added server listings in a transaction, then deletes the user. Cascades remove saved items, progress, submissions, sessions, tokens and any owner link on seed servers. Clear the session cookie.

Admin routes (require a session and `isAdmin`; non-staff users get `403`):
- `GET /api/admin/submissions?status=pending|approved|rejected` lists submissions with user email.
- `PATCH /api/admin/submissions/:id` body `{ status: 'approved' | 'rejected', staffNote?: string }` updates status, note, reviewer and review time.
- `PATCH /api/admin/servers/:id/visibility` body `{ hidden: boolean }` sets or clears `hidden_at`.
- `DELETE /api/admin/servers/:id` deletes an owner-added listing. Seed listings return `400` and must be hidden instead.

Public route changes:
- `GET /api/toplist` and view tracking skip listings with `hidden_at IS NOT NULL`. `GET /api/go/:id` returns plain-text `404` for hidden listings.
- `GET /api/toplist` response keeps the same `servers` array and removes `verified` from `PublicServer`.
- `POST /api/servers` creates an owned listing with no claim, no verification fields and no pending cap. It returns the created `PublicServer` directly. Keep duplicate website and rate-limit checks.
- New listing creation and edits use deduped tags trimmed to the first 4 without returning `400` for extra tags, matching the existing API doc. Update the client form to match.
- Email links use `/account/confirm?token=...` and `/account/reset?token=...`.

### Frontend routes and state

- Routes: `/account`, `/account/confirm`, `/account/reset`; `/owners*` redirects to the matching `/account*` path and keeps `location.search`.
- `AccountProvider` in `src/context/AccountContext.tsx` calls `/api/account/state` on load. A `401` means guest, not an error. It exposes `user`, `servers`, `saved`, `progress`, `submissions`, `isAdmin`, `loading`, `error`, `refresh`, `saveItem`, `removeItem`, `setStep`, `clearStep`, and `applyLocal`.
- Guest saved items use localStorage key `maplestack.saved.v1` with shape `{ projects: string[], resources: string[] }`. Guest launch progress keeps `maplestack.launchPath.v1` as a string array. On sign-in, merge both into the account, then clear the guest keys only after a successful merge.
- `Layout` nav: Projects, Resources, Top list, Account. Header CTA shows “Sign in” for guests and “My account” for signed-in users. Footer says “Account”.
- `AccountPage` sections: My Stack, My servers, Submissions, Settings, and Moderation for staff. Signed-out users see the existing sign-in, register and forgot-password forms. Confirmation and reset routes keep the existing token handling.
- Projects and Resources cards get a bookmark toggle. Both pages get a Saved filter. Guests can save locally; signed-in users save to the account.
- Add and edit listing forms reuse the existing listing modal validation. Add “Edit listing” on owned servers in My servers.
- Staff Moderation panel lists pending submissions with Approve/Reject and note, and active listings with Hide/Restore.
- Keep existing `.owners-*` CSS class names during this pass to limit churn; rename user-facing text only. Rename files and classes in a later cleanup if useful.

### Featured Servers future design (not in first release)

- Use a separate `featured_placements` table: `id`, `server_id REFERENCES servers(id) ON DELETE CASCADE`, `starts_at`, `ends_at`, `status` (`pending`, `active`, `expired`, `cancelled`), `provider`, `provider_reference`, `created_at`, `updated_at`. Do not reuse `verified`, `hidden_at` or `sort_order`.
- Extend `GET /api/toplist` with a separate `featured` array when this phase starts. The top list renders a clearly labeled “Featured Servers” area above the organic ranking. A paid placement does not change organic vote ranking. Hidden listings never appear as featured.
- Activation and cancellation must come from verified payment webhooks, with an idempotent handler and staff override. The server must never store card data; use a hosted checkout and subscription flow.
- Add billing terms, refund policy and a clear “Featured” or “Sponsored” label before accepting money. Choose the payment provider at the start of the phase.

## File map

Create:
- `docs/PRODUCTION_PLAN.md` — this plan.
- `.github/workflows/ci.yml` — CI checks.
- `scripts/backup-db.ts`, `scripts/restore-check.ts` — SQLite backup and restore verification.
- `src/context/AccountContext.tsx` — shared account state and guest merge.
- `src/pages/AccountPage.tsx` and `src/components/account/*` — account sections and forms.
- `src/components/BookmarkButton.tsx` — saved toggle.
- `src/components/SubmissionModal.tsx` — project/resource suggestion form.
- `src/components/ErrorBoundary.tsx`, `src/pages/NotFoundPage.tsx` — app resilience and real 404 page.
- `public/robots.txt`, `public/sitemap.xml`, `public/og-image.png` — discovery assets.
- `src/pages/LegalPage.tsx`, `src/data/legal.ts` — Privacy and Terms pages at `/privacy` and `/terms`.

Modify:
- `package.json`, `package-lock.json` — engines, scripts, test/lint tools.
- `server/config.ts` — `ADMIN_EMAILS`, strict env and origin validation.
- `server/db.ts` — schema, migrations, new tables, hidden flag.
- `server/app.ts` — remove DNS/claims, add account/admin routes, health/static/logging fixes.
- `server/validation.ts` — submission, listing edit, password/account schemas, tag behavior.
- `server/email.ts`, new `server/outbox.ts` — durable email queue and retry.
- `server/security.ts` — any origin/IP fixes, admin helper, rate-limit keys.
- `server/api.test.ts` — update and add API tests.
- `src/types.ts`, `src/App.tsx`, `src/components/Layout.tsx`, `src/components/SubmitServerModal.tsx`, `src/components/ProjectCard.tsx`, `src/components/ProjectModal.tsx`, `src/components/Modal.tsx`.
- `src/pages/ProjectsPage.tsx`, `src/pages/ResourcesPage.tsx`, `src/pages/TopListPage.tsx`, `src/data/servers.ts`, `src/data/resources.ts` (launch link to `/account`).
- `src/lib/api.ts`, `src/lib/format.ts`, `src/styles.css`, `src/styles/owners.css`, `src/styles/responsive.css`, `src/styles/dark.css`.
- `index.html`, `README.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/API.md`, `docs/HANDOFF.md`, `.env.example`.

Delete:
- `server/verify.ts`.
- `src/pages/OwnersPage.tsx` after `AccountPage` replaces it.

## Phase 1 — Account and listing model

### Task 1: Protect the baseline
- [x] Commit the current working tree as the pre-change baseline on the working branch. Do not include `data/`, `dist/` or `node_modules/`.
- [x] Add `"engines": { "node": ">=24" }` to `package.json`.
- [x] Add `.github/workflows/ci.yml` that runs on push and pull request: `npm ci`, `npm run typecheck`, `npm run build`, `npm test`, `npm audit --omit=dev`.
- [x] Check: `npm ci && npm run typecheck && npm run build && npm test` passes; `git status` is clean after the commit.

### Task 2: Remove DNS verification, claims and the public Verified badge
- **Files:** `server/verify.ts` (delete), `server/app.ts`, `server/db.ts`, `src/types.ts`, `src/data/servers.ts`, `src/components/SubmitServerModal.tsx`, `src/pages/OwnersPage.tsx`, `src/pages/TopListPage.tsx`, `src/styles/owners.css`, `src/styles/toplist.css`, `src/styles/dark.css`, `server/api.test.ts`.
- [x] Delete `server/verify.ts`, its imports, `CreateAppOptions.txtResolver`, `claimInfoFor`, claim routes, verify route, the pending cap and the analytics `verification_required` gate.
- [x] Run the `servers` table-rebuild migration and drop `claims` as defined in "Target data model and interfaces" before seeding. Remove `verified` from `ServerRow`, `rowToPublicServer`, `PublicServer`, `ServerListing`, seeds and inserts.
- [x] Remove DNS and verification UI: Verified/Unverified labels on podium and rows, OwnersPage verification/claim panels, SubmitServerModal DNS copy and related styles. Existing owners still add listings and see analytics; new listings are live at once. Change the top-list footnote to say listings are added by confirmed accounts and staff can remove abusive entries.
- [x] Update tests: remove DNS fakes and assertions. Assert a newly created listing is returned immediately, appears in `/api/toplist`, gets analytics for its owner, and cannot be deleted by another account. The non-owner edit check moves to Task 3 with the listing edit route. Assert an unconfirmed account cannot log in or create a listing. Add the old-schema migration test from the data model section.
- [x] Check: `npm test`, `npm run typecheck` and `npm run build` pass.

### Task 3: Listing management, staff moderation and account API rename
- **Files:** `server/config.ts`, `server/app.ts`, `server/validation.ts`, `server/security.ts`, `server/db.ts`, `server/api.test.ts`, `src/types.ts`, `src/lib/api.ts`, `src/pages/OwnersPage.tsx`.
- [x] Add `ADMIN_EMAILS` to config with trimming, lowercase normalization and email checks. Add `isAdminEmail(email, config)` and `requireAdmin` middleware.
- [x] Add `PATCH /api/account/servers/:id` (same validation as create, duplicate website check, owner only) and keep `DELETE` for owner-added listings only. Seed listings return `400` on owner delete. Add `GET /api/account/servers/:id/analytics` with ownership as the only gate.
- [x] Add `PATCH /api/admin/servers/:id/visibility` and `DELETE /api/admin/servers/:id`. Staff can hide or restore any listing and delete owner-added listings. Seed listings can be hidden but not deleted. Test `403` for normal accounts and `400` for deleting a seed.
- [x] Move the existing `/api/owner/*` routes to `/api/account/*`. `GET /api/account/state` returns `{ user, servers, isAdmin }` in this task; later tasks extend it. Keep the old `/owners` UI working by updating `src/lib/api.ts` and the owned-listing field names in `OwnersPage` until Task 5 replaces it.
- [x] Filter hidden listings from `/api/toplist`, view tracking and `/api/go/:id`. Return `404` text for hidden redirect targets. Make tag validation trim, dedupe and keep the first 4.
- [x] Add tests for owner edit, duplicate website on edit, non-owner edit/delete `403`, hidden listing absent from toplist/view/redirect, staff hide/restore/delete, non-staff `403`, and seed delete `400`.
- [x] Check: `npm test`, `npm run typecheck` and `npm run build` pass.

### Task 4: Account state, saved items, launch progress and shared context
- **Files:** `server/db.ts`, `server/app.ts`, `server/validation.ts`, `server/api.test.ts`, `src/types.ts`, `src/lib/api.ts`, `src/context/AccountContext.tsx`, `src/App.tsx`, `src/lib/storage.ts`.
- [x] Create `saved_items`, `launch_progress` and `submissions` tables.
- [x] Extend `GET /api/account/state` to return `{ user, servers, isAdmin, saved: { projects, resources }, progress, submissions }`. `submissions` is an empty list until Task 7 adds submission routes.
- [x] Add `POST /api/account/merge`, `PUT/DELETE /api/account/saved/:kind/:id`, and `PUT/DELETE /api/account/progress/:stepId`. Validate project keys against `PROJECTS`, resource keys against `RESOURCES`, and step ids against `LAUNCH_STEPS`. Reject unknown values in direct writes with `400`; merge ignores unknown values so old guest data cannot block sign-in.
- [x] Add `AccountProvider` around the app routes. It fetches `/api/account/state`, treats `401` as guest, exposes account state and actions, and stores guest saved items in `maplestack.saved.v1` and guest progress in `maplestack.launchPath.v1`. It exposes a merge action that unions guest data into the account and clears guest keys only after success.
- [x] Test user isolation, add/remove, merge idempotence, unknown keys, unauth `401`, and cascade delete of saved items and progress when the user row is deleted.
- [x] Check: `npm test` and `npm run typecheck` pass. The Account page consumes this context in Task 5; the full guest-merge browser check runs in Task 6.

### Task 5: Replace Owners with Account
- **Files:** `src/App.tsx`, `src/components/Layout.tsx`, `src/pages/OwnersPage.tsx` (replace with `AccountPage.tsx`), `src/components/SubmitServerModal.tsx`, `src/lib/api.ts`, `server/app.ts`, `server/api.test.ts`, `src/data/resources.ts`, `docs/API.md`.
- [x] Rename routes and email links to `/account`, `/account/confirm`, `/account/reset`. Add redirects from `/owners`, `/owners/confirm`, `/owners/reset` that keep `location.search`.
- [x] Update Layout nav, header CTA and footer. Use `AccountProvider` to show “Sign in” for guests and “My account” for signed-in users. Update Projects, Top list and Resources links from `/owners` to `/account`.
- [x] Replace “Server owners” / “Owner account” copy with “Account”. Keep sign-in, register, forgot, confirm and reset behavior. After sign-in or confirmation, refresh the account state and merge any guest saved data or progress.
- [x] Build `AccountPage` with My servers: list owned listings including hidden status, add a listing, edit a listing by reusing `SubmitServerModal` in edit mode, delete with confirmation, and open analytics for every owned listing. Staff moderation UI arrives with submissions in Task 7.
- [x] Update server tests that assert email links and callback paths. Add browser checks for `/account`, `/owners/confirm?token=bad` keeping its token, and adding, editing and deleting a listing.
- [x] Check: API tests, typecheck, build and browser checks pass.

## Phase 2 — Account value features

### Task 6: Saved filters, My Stack and launch progress UI
- **Files:** `src/components/BookmarkButton.tsx`, `src/components/ProjectCard.tsx`, `src/components/ProjectModal.tsx`, `src/pages/ProjectsPage.tsx`, `src/pages/ResourcesPage.tsx`, `src/pages/AccountPage.tsx`, `src/components/account/AccountStack.tsx`, styles.
- [x] Add a bookmark button to project cards, project modal and resource cards. It must have an accessible label, `aria-pressed`, and must not trigger card/modal open.
- [x] Add a Saved filter to Projects (alongside category filters or toolbar) and to Resources, showing an empty state with a link back to browsing.
- [x] On `/account`, My Stack lists saved projects and resources with remove buttons and links to open them. Show launch progress with completed count and step checkboxes linked to `/resources`.
- [x] Check: browser checks at 390 px and 1440 px for empty, partial and full saved lists; no horizontal overflow.

### Task 7: Project and resource submissions
- **Files:** `server/db.ts`, `server/validation.ts`, `server/app.ts`, `server/api.test.ts`, `src/types.ts`, `src/lib/api.ts`, `src/components/SubmissionModal.tsx`, `src/pages/ProjectsPage.tsx`, `src/pages/ResourcesPage.tsx`, `src/pages/AccountPage.tsx`, `src/components/account/AccountSubmissions.tsx`, `src/components/account/AccountModeration.tsx`.
- [x] Add `submissions` table and schemas. Project suggestion fields: `name`, `repo` (accepted as `owner/name` or GitHub URL, normalized to `owner/name`), `category` (existing project categories), `summary` (20–240 chars), optional `notes` (max 500). Resource suggestion fields: `title`, `url` (http/https via `toHttpUrl`), `category` (existing resource categories), `description` (20–240 chars), optional `notes` (max 500).
- [x] Add `POST /api/account/submissions` with pending cap 10, duplicate open-target check, existing catalog target check, and rate limit 10/hour/account. Add `GET /api/admin/submissions` and `PATCH /api/admin/submissions/:id`; staff can set approved/rejected and an optional note.
- [x] Add “Suggest a project” and “Suggest a resource” buttons that open `SubmissionModal` for signed-in users; guests get a sign-in link. Add Submissions section in Account showing status, note and date. Add staff Moderation section listing pending suggestions with Approve/Reject/note controls and active listings with Hide/Restore/Delete controls.
- [x] Approved submissions stay in the moderation record; staff add accepted entries to `src/data/` in the next build. The UI text must say approved entries are added in the next site update.
- [x] Check: API tests for validation, duplicate/existing target rejection, pending limit, normal-user `403` on admin routes, staff approve/reject, status visible only to owner and staff.

### Task 8: Account settings and deletion
- **Files:** `server/app.ts`, `server/validation.ts`, `server/api.test.ts`, `src/pages/AccountPage.tsx`, `src/components/account/AccountSettings.tsx`, `src/lib/api.ts`.
- [x] Add password change and account deletion endpoints with current-password checks, rate limits and password rules. Password change revokes all old sessions and sets a new session cookie. Deletion removes owner-added server listings, cascades account data, leaves seed servers intact and clears the cookie.
- [x] Add Settings UI: change password form with inline errors and focus management; sign out; delete account confirmation that requires the password and typed confirmation text. Explain what data is deleted.
- [x] Check: API tests for wrong password, weak password, old session revoked, deletion effects on owned listings, seed rows, saved items, progress and submissions; browser check for confirmation flow and error states.

## Phase 3 — Production hardening

### Task 9: Operations baseline
- [x] Add `scripts/backup-db.ts` using a WAL-safe SQLite backup (`VACUUM INTO` or the Node SQLite backup API) and `scripts/restore-check.ts` that restores to a temporary path and checks core table counts. Add scripts `backup` and `backup:check`; document schedule, retention, off-site copy and restore drill in README and HANDOFF.
- [x] Add a reverse-proxy and process-manager example (TLS, HTTP/2, gzip/brotli, timeouts, `TRUST_PROXY=1`, `APP_ORIGINS` when `Host` is rewritten). State that in-memory rate limits require one app process or shared storage.
- [x] Update `.env.example` with `ADMIN_EMAILS` and notes for the new production setup.

### Task 10: Server hardening
- [x] `/api/health` runs a cheap SQLite query, returns `200 { ok: true }` or `503 { ok: false }` without leaking paths; add a failing-database test.
- [x] In production static serving, set immutable caching for hashed `/assets/*`, `Cache-Control: no-cache` for `index.html`, return `404` for missing `/assets/*` and file-like paths, and keep SPA fallback only for app routes. Document proxy compression. Add tests.
- [x] Normalize `APP_ORIGINS` in config, require `https` origins in production, validate `PORT` strictly, and compare origins with default ports handled. Add tests.
- [x] Fail startup on invalid config values in production. Keep dev defaults working.
- [x] Add structured request logs (method, path, status, duration, request id) and include stack traces in server error logs. Do not log tokens, passwords or email bodies.
- [x] Add a SQLite email outbox with retry for confirmation and reset emails so restart does not lose fire-and-forget sends. On failure keep retrying with backoff and log without exposing tokens. Add tests with a failing mailer.

### Task 11: Frontend resilience, accessibility and discovery
- [x] Add lazy-loaded route pages with `Suspense` fallback and a root error boundary with reload/recover actions.
- [x] Add `AbortSignal.timeout` to API requests and abort on unmount for page loads and GitHub sync. Sanitize GitHub `homepage` values and cached stats with `toHttpUrl` before rendering links. Store per-repo sync time or keep old sync time when the sync is partial.
- [x] Make modal background content inert (`inert` on the app root while open) and add `overscroll-behavior: contain`.
- [x] Add a skip link to `<main id="main">`; fix footer headings; replace `role="button"` project cards with real links/buttons and deep-link project modal through `?project=<repo>`; focus the first invalid auth field; add screen-reader labels to top-list rows or use a semantic table; increase small touch targets on coarse pointers.
- [x] Add route-specific titles and descriptions, Open Graph/Twitter tags, canonical URLs using `APP_BASE_URL` where possible, `robots.txt` (keep `/account*` out of search), `sitemap.xml`, and a real not-found page instead of redirecting unknown paths to `/`.
- [x] Add `public/og-image.png` and verify all image `width`/`height`, `loading`, `fetchpriority` and font settings.

### Task 12: Legal and trust pages
- [x] Add `/privacy` and `/terms` routes using `LegalPage.tsx` and `src/data/legal.ts`. The privacy policy covers email addresses, session/voter cookies, saved items, progress, submissions and account deletion.
- [x] Add terms/acceptable-use rules for server listings, submissions and account moderation; publish an abuse or contact address and link it in the footer and Account area. Link both legal pages from the footer.
- [x] Add a repository LICENSE and update README footer/legal copy.

### Task 13: Automated checks and documentation
- [x] Add ESLint and Prettier dev dependencies, configs, and `lint` / `format:check` scripts; run them in CI.
- [x] Add Playwright smoke tests: public routes at 390 px and 1440 px, theme toggle, project modal deep link, guest saves/progress, sign-up/confirm flow with a deterministic test mail sink, sign-in, add/edit/delete listing, staff hide/restore, submission review and account deletion. Use temporary databases and a fake mailer; never call real Resend or GitHub.
- [x] Add API tests for all new routes and failure cases in the Review focus list.
- [x] Update all docs: README (routes, features, env, scripts, project structure, testing), AGENTS (architecture, invariants, account features, no-DNS rule, admin env, known issues), CHANGELOG, docs/API.md (all new routes/payloads, removed claim/verify routes, tag behavior), docs/HANDOFF.md (status, export/deploy, smoke checklist, remove DNS launch gate), .env.example.
- [x] Check: all docs links and anchors resolve; CI passes. (Local checks match the workflow; GitHub Actions run `50556372432` passed for the pushed Phase 3 commit `c9c8415`.)

## Phase 4 — Launch gate

**Status (2026-12-21):** Partial. The site is published on Freebuff Sites at `https://maplestack.freebuff.site` (the old `maplestack-k7mqnq.freebuff.site` redirects there; preview: `https://maplestack-k7mqnq-preview.freebuff.site`) on Cloudflare Workers + D1. The port passed local checks (`typecheck`, `lint`, `format:check`, `build`, `build:worker`, 21 API tests, 12 E2E tests), a full local Wrangler + D1 API flow with the dev mailer, live public HTTP/browser checks on preview and production, and live production flows with disposable accounts: real Resend confirmation/reset email, confirm, logout/login, saved/progress sync, listing create/edit/analytics/vote/cooldown/redirect, submissions, staff hide/restore and approve/reject, password change/reset, account deletion, cookies, origin checks and health. PBKDF2 was lowered to the Workers limit of 100,000 iterations. The contact address `maplestack@opalms.org` is deployed. All leftover test accounts and listings were removed. All 9 seed listings are now hidden, so the production toplist is empty, and a confirmed staff account exists for `maplestack@opalms.org` with a password reset link sent to that mailbox. Preview still has no secrets. The work through branding is merged into `main` at merge commit `66114db`; README/docs commit `712bbdc` and CI-record docs commit `b8f1273` follow on `main`, then README edits made on GitHub (`451647a`, `146a90f`) removed the Email, Hosting and Checks tech-stack bullets and the Freebuff Sites (live) deployment section. The old working branch was deleted; `main` is the only GitHub branch. CI runs `50719700317`, `50720233375`, `50722882150` and `50723331235` passed. Operations (2026-12-21; remote checks 2026-12-31): D1 backup/restore/encryption scripts and a daily workflow, an uptime monitor workflow, deploy verification and the Sites rollback runbook are added. Local D1 backup checks, live uptime checks, deploy checks on production/preview and a clean known-good rebuild of `3668715` passed. On 2026-12-31, commit `4563174` was pushed to `main` (CI run `53018632645` passed), the Uptime workflow's first manual run (`53018692035`) passed, and the preview rollback drill passed: the new build deployed and passed 6/6 checks, then preview rolled back to the `3668715` build and passed 6/6 checks; production stayed on `3668715`. Live D1 export is blocked because the repository `CLOUDFLARE_API_TOKEN` belongs to a different Cloudflare account than the Sites account; D1 backup workflow run `53018694261` failed at export and produced no artifact. Checkboxes stay open for expired-link live check, preview secrets/account flows, live D1 backup/restore, full manual checklist and a production rollback drill. See `docs/HANDOFF.md` for details.

- [ ] Deploy to staging with a real HTTPS domain, reverse proxy, real `APP_SECRET`, `APP_ORIGINS` if needed, `ADMIN_EMAILS`, real `RESEND_API_KEY`, verified `EMAIL_FROM` and persistent `DATABASE_PATH`.
- [ ] Verify real confirmation and reset emails arrive, links open `/account/confirm` and `/account/reset`, and expired/reused links fail safely. (Partially verified on production: real Resend emails arrive, links use the production origin, confirm and reset succeed, reused links return `400`; real-time expiry is covered by unit tests only.)
- [x] Verify login, add listing, listing appears on `/toplist`, edit, analytics, vote, visit redirect, hide/restore as staff, submission review, saved items/progress sync, password change and account deletion. (Verified on live production with disposable accounts; all test data was removed afterward. All 9 seed listings were later hidden, so the live toplist is empty.)
- [ ] Verify production cookies (`__Host-`), CSP/HSTS, origin checks on POST/PATCH/DELETE, cache headers, missing asset `404`, `/api/health`, and backup/restore on the staging database. (Operations 2026-12-31: local and live deploy checks passed for health, cached assets, missing-asset `404` and foreign-origin `403`; the preview rollback drill passed; live D1 backup/restore is blocked because the Cloudflare token cannot access the Sites account.)
- [ ] Run the full manual smoke checklist on desktop and 390 px mobile widths; record results in docs/HANDOFF.md and CHANGELOG.md.
- [ ] Go live only when CI is green, P0/P1 checks pass, monitoring/uptime checks are active, and the rollback commit and backup are recorded.

## Phase 5 — Paid Featured Servers (later, separate approval)

- [ ] Choose a payment provider that supports hosted checkout, monthly subscriptions, webhooks and tax handling. Do not start this phase until the owner approves the provider and pricing.
- [ ] Add `featured_placements` and staff comp/override tools. Extend `/api/toplist` with a separate `featured` array and render a clearly labeled Featured Servers area above the organic list.
- [ ] Add checkout, webhook activation/cancellation/expiry, idempotency, owner management and billing history. Never store card data.
- [ ] Add paid placement terms, refund/cancellation policy, clear sponsorship labels and tests for expiry, failed renewal, webhook replay and hidden-server exclusion.
- [ ] Check: no paid placement affects organic vote ranking; every active placement has a valid term and visible label.

## Production launch acceptance

- [ ] No DNS verification, claim flow, `verified` badge or “Unverified” tag remains in code, API or docs.
- [ ] `/account` works for guests and confirmed accounts; old `/owners*` links redirect correctly.
- [ ] Email-verified accounts can publish, edit and delete their own listings; staff can hide/restore any listing; seeds stay staff-managed.
- [ ] Saved projects/resources and launch progress sync for accounts and work for guests; submissions have a working staff review flow; account settings and deletion work.
- [ ] CI, backup/restore, health check, static caching, security headers, logging, email retry, legal pages, accessibility fixes and docs are complete.
- [ ] Real Resend delivery, reverse-proxy behavior, browser smoke checks and restore drill pass on staging before launch.
