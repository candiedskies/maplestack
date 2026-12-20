# API Reference

The API is served by Hono from the same origin as the frontend under `/api`. In development, Vite proxies `/api` to `http://127.0.0.1:8787`. In production, Node `npm start` serves both the built frontend and the API, and the Freebuff Sites Worker serves the same routes with a D1 database.

## Common rules

- **Request bodies:** must be JSON with `Content-Type: application/json`. Parameters such as `charset=utf-8` are allowed. Other content types return `415`. Invalid JSON returns `400`. Bodies over 32 KiB return `413`.
- **Response type:** JSON, except `GET /api/go/:id` returns a `302` redirect (or plain text `404`) and the dev-only frontend fallback returns plain text `404`.
- **Caching:** every `/api/*` response has `Cache-Control: no-store`.
- **Origin check:** `POST`, `PUT`, `PATCH` and `DELETE` requests must include an `Origin` header that matches the request `Host` (HTTPS only in production) or is listed in `APP_ORIGINS`. Hosts are compared lowercase with default ports removed (`:443` for HTTPS, `:80` for HTTP). `APP_ORIGINS` entries are normalized the same way, must be origins with no path, query or hash, and must use `https://` in production. Missing or foreign origins return `403`.
- **Request id and logs:** every response has an `X-Request-Id` header. The server writes one JSON log line per request with `time`, `level`, `msg: "request"`, `requestId`, `method`, `path` (no query string), `status` and `durationMs`. Unhandled errors log `msg: "Request failed"` with `requestId`, `method`, `path`, `status`, `error` and `stack`. Tokens, passwords, request bodies and email bodies are not logged.
- **Errors:** error JSON has `{ "error": string }`. Some errors add `code` and `retryAfterSeconds`. `429` responses also set the `Retry-After` header.
- **Unknown API paths:** `/api` and `/api/*` return `404 { "error": "Not found." }`.
- **Security headers:** CSP (`default-src 'self'`; `base-uri 'self'`; `connect-src 'self' https://api.github.com`; `font-src 'self' data:`; `form-action 'self'`; `frame-ancestors 'none'`; `img-src 'self' data:`; `object-src 'none'`; `script-src 'self'`; `style-src 'self' 'unsafe-inline'`), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`. Production adds HSTS (`max-age=31536000; includeSubDomains`). The GitHub API origin lets the Projects page sync repository stats from the browser. `font-src` allows inline `data:` fonts from Fontsource. The policy does not allow third-party analytics scripts; on Freebuff Sites this blocks the host-injected Cloudflare beacon. The production API test asserts the `connect-src` value.
- **Cookies:**
  - Session: `maplestack_session` in dev, `__Host-maplestack_session` in production. 14 days, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production.
  - Voter: `maplestack_voter` in dev, `__Host-maplestack_voter` in production. 400 days, `HttpOnly`, `SameSite=Lax`, `Secure` in production. Value is a random ID plus an HMAC signature. Created on `GET /api/toplist` or `POST /api/toplist/view` when absent or invalid.
- **Rate limits:** stored in the `rate_limits` table, keyed by HMAC-hashed IP or email fingerprint derived from `APP_SECRET`. Counters expire after their time window and are shared by all processes or Worker isolates that use the same database.
- **IP source:** Workers use Cloudflare's `CF-Connecting-IP` header when present. On Node, when `trustProxy` is on, the server takes the rightmost valid IP from `X-Forwarded-For`; otherwise it uses the socket address.

## Removed routes

The DNS verification and claim flow was removed in Phase 1 Task 2. There is no `verified` field, pending-listing cap or DNS lookup. Confirmed accounts publish custom listings immediately, and seed listings are staff-managed. These old paths return the normal unknown-API `404 { "error": "Not found." }`:

- `/api/owner/*` (renamed to `/api/account/*`)
- `POST /api/account/servers/:id/claim`
- `POST /api/account/servers/:id/verify`

Tag behavior: `POST /api/servers` and `PATCH /api/account/servers/:id` trim tags, remove case-insensitive duplicates, keep only the first 4 non-empty tags and drop extra or empty entries without an error. Only kept tags are checked against the 24-character limit.

## Rate limits

| Route | Limit |
| --- | --- |
| `POST /api/toplist/view` | 120 / hour / IP |
| `POST /api/servers/:id/vote` (all attempts) | 60 / 10 min / IP |
| Voting (accepted votes) | 24 h cooldown per voter + server; 8 / UTC day / IP + server; 30 / hour / IP |
| `GET /api/go/:id` (click tracking) | 240 / hour / IP; over the limit the redirect still works but the click is not counted |
| `POST /api/auth/register` | 5 / hour / IP; 3 / hour / email fingerprint |
| `POST /api/auth/login` | 20 / 15 min / IP; 10 / 15 min / email fingerprint |
| `POST /api/auth/confirm/resend` | 5 / hour / IP; 3 / 15 min / email fingerprint |
| `POST /api/auth/confirm` | 20 / 15 min / IP |
| `POST /api/auth/password/forgot` | 5 / hour / IP; 3 / 15 min / email fingerprint |
| `POST /api/auth/password/reset` | 20 / 15 min / IP |
| `POST /api/servers` | 10 / hour / IP; 10 / hour / account |
| `POST /api/account/submissions` | 10 / hour / IP; 10 / hour / account |
| `POST /api/account/password` | 20 / 15 min / IP; 5 / 15 min / account |
| `DELETE /api/account` | 20 / 15 min / IP; 5 / 15 min / account |
| `POST /api/admin/project-candidates/scan` | 6 / hour / account |

The `429` error message includes a wait such as `Try again in 24h.` or `Try again in 15m.`.

## Public routes

### `GET /api/health`

Runs a cheap database query (`SELECT 1` on SQLite or D1).

- Healthy: `200 { "ok": true }`.
- Database query fails: `503 { "ok": false }`. The reply has no error detail or file path; the server log records the error.

### `GET /api/projects`

Public, no auth. Returns `{ "projects": Project[], "statsUpdatedAt": string | null }`. The list has all 32 curated projects in `src/data/projects.ts` order, then GitHub discoveries staff approved, newest review first. Each project has `repo`, `name`, `category`, `version`, `summary`, `why`, `goodFor`, `tags`, `id`, `owner` and `stats` (`stars`, `forks`, `issues`, `language`, `license`, `createdAt`, `pushedAt`, `archived`, `homepage`). Stats come from the `project_stats` cache when a row exists; otherwise curated projects use the bundled `src/data/repoStats.json` snapshot and discoveries use the scan values. `statsUpdatedAt` is the newest cached `fetched_at` value, or `null` before the first refresh. Rejected or pending discoveries are not included. The Projects page also keeps a manual **Sync GitHub** browser refresh.

### `GET /api/toplist`

Public, no auth. Ensures a voter cookie exists.

Response:

```json
{
  "servers": [
    {
      "id": "maplelegends",
      "name": "MapleLegends",
      "website": "https://legends.ml/",
      "version": "v62",
      "era": "classic",
      "rates": "2x EXP · 1x meso · 3x quest",
      "description": "...",
      "tags": ["Old school", "Long-running", "No P2W"],
      "online": 520,
      "onlineNote": "legends.ml snapshot, Dec 18 2026 (3,815 daily players)",
      "votes": 186,
      "since": "2015",
      "listedYear": 2015,
      "cover": "gold",
      "order": 1,
      "isCustom": false
    }
  ],
  "votedAt": { "maplelegends": "2026-12-18T12:00:00.000Z" },
  "myVotes": 1,
  "cooldownMs": 86400000
}
```

- `servers` includes visible seed and custom listings. Hidden listings (`hidden_at IS NOT NULL`) are left out. `votes` is the cumulative server counter.
- `votedAt` contains only this voter's votes inside the current 24-hour cooldown window, keyed by visible server id. Hidden listing ids are not included.
- `myVotes` is this voter's cumulative accepted vote total.
- `cooldownMs` is 24 hours.

### `POST /api/toplist/view`

Tracks one view per visitor, per listing, per UTC day. Ensures a voter cookie.

- Rate limit: 120 / hour / IP.
- Inserts a `view_seen` row for every visible server where this visitor has not been seen today, increments `daily_stats.views` for those servers, and prunes old tracking rows. Hidden listings are skipped.

Response: `{ "ok": true }`.

### `POST /api/servers/:id/vote`

Casts one vote for a listing. Ensures a voter cookie.

Success `200`:

```json
{
  "votes": 187,
  "votedAt": "2026-12-18T12:00:00.000Z",
  "myVotes": 1
}
```

Blocked votes return `429` with a `Retry-After` header and one of these codes:

- `cooldown` — this voter already voted for this server in the last 24 hours.
- `ip_limit` — this IP has 8 accepted votes for this server in the last 24 hours.
- `ip_rate` — this IP has 30 accepted votes across all servers in the last hour.

Other errors: `404` if the listing does not exist or is hidden; generic `429` for more than 60 vote attempts in 10 minutes from one IP.

An accepted vote inserts a `votes` row, increments `servers.votes`, `voter_totals.votes`, and today's `daily_stats.votes`, then prunes old tracking rows.

### `GET /api/go/:id`

Redirects to the listing website with `302`.

- Only stored `http://` or `https://` URLs are redirected; other stored schemes return `404` with plain text `Listing link is not valid.`.
- Unknown and hidden listings return `404` with plain text `Listing not found.`.
- Counts a click in today's `daily_stats.clicks` when under the click rate limit (240 / hour / IP).

## Owner authentication

### `POST /api/auth/register`

Body:

```json
{ "email": "owner@example.com", "password": "at-least-12-chars" }
```

Validation:

- Email: trimmed, lowercased, valid-looking address, max 254 characters.
- Password: 12–128 characters. Must not contain the email local part (case-insensitive) when the local part is 4 or more characters.

Behavior:

- Checks IP and email rate limits.
- Creates an unverified user and a confirmation token valid for 24 hours. Does not sign the user in.
- Queues a confirmation email with `{APP_BASE_URL}/account/confirm?token=...` in the SQLite email outbox. The outbox sends it in the background.
- If the email already exists, returns `409` with `An account with this email already exists. Try signing in.` and sends no email.

Success `201`:

```json
{ "user": { "email": "owner@example.com", "createdAt": "2026-12-18T12:00:00.000Z" } }
```

### `POST /api/auth/login`

Body:

```json
{ "email": "owner@example.com", "password": "at-least-12-chars" }
```

- Success `200`: sets the session cookie and returns `{ "user": { "email", "createdAt" } }`.
- Wrong email or password `401`: `{ "error": "Email or password is incorrect." }`.
- Unconfirmed email `403`: `{ "error": "...", "code": "email_unconfirmed" }`. The frontend uses this code to show the check-email screen with a resend button.

### `POST /api/auth/logout`

Deletes the current session row if a session cookie exists and clears the session cookie. Always returns `200 { "ok": true }`. Requires an allowed `Origin` header.

### `POST /api/auth/confirm/resend`

Body: `{ "email": "owner@example.com" }`.

- Rate limited by IP and email fingerprint.
- If an unverified account exists, issues a new confirmation token (replaces any older confirmation token and its unsent outbox mail) and queues a new email in the outbox.
- Always returns `202` with a generic success message, whether or not the account exists or is already verified.

### `POST /api/auth/confirm`

Body: `{ "token": "<43-char base64url token>" }`.

- Invalid or expired tokens return `400 { "error": "This link is invalid or has expired." }`.
- On success: consumes confirmation tokens for the user, sets `email_verified_at` if not already set, creates a session, sets the session cookie, and returns `{ "user": { "email", "createdAt" } }`.

### `POST /api/auth/password/forgot`

Body: `{ "email": "owner@example.com" }`.

- Rate limited by IP and email fingerprint.
- If an account exists, issues a new reset token (replaces any older reset token and its unsent outbox mail) and queues a reset email in the outbox with a link valid for 1 hour.
- Always returns `202` with `{ "ok": true, "message": "If an account exists for that email, a reset link is on the way." }`.

### `POST /api/auth/password/reset`

Body:

```json
{ "token": "<43-char base64url token>", "password": "new-password-12-plus" }
```

- Invalid or expired tokens return `400` with `This link is invalid or has expired. Request a new reset link.`.
- Password follows the same 12–128 character and email-local-part rules.
- On success: consumes all auth tokens for the user, updates the password hash, sets `email_verified_at` if it was null, deletes all sessions for the user, creates a new session, sets the session cookie, and returns `{ "user": { "email", "createdAt" } }`.

## Authenticated account routes

All routes below require a valid session cookie. Missing, invalid or expired sessions return `401 { "error": "Sign in to continue." }`.

### `POST /api/servers`

Creates a custom listing owned by the signed-in user. Body:

```json
{
  "name": "Maple Test",
  "website": "https://maple-test.example",
  "version": "v83",
  "era": "classic",
  "rates": "1x EXP",
  "description": "A calm classic test server with friendly players.",
  "tags": ["Classic", "1x", "Social"]
}
```

Validation and rules:

- `name`: 2–40 characters after trim.
- `website`: 1–300 characters, normalized with `toHttpUrl()` (only `http`/`https`; bare hosts get `https://`).
- `version`: 1–20 characters.
- `era`: `classic`, `postbb` or `modern`.
- `rates`: optional, max 80 characters; empty string stores `null`.
- `description`: 20–240 characters.
- `tags`: optional. The backend trims entries, removes case-insensitive duplicates, keeps the first 4 unique non-empty tags, and drops extra or empty entries without an error. Each kept tag must be 1–24 characters.
- Rate limits: 10 / hour / IP and 10 / hour / account. There is no pending-listing cap.
- A duplicate website (case-insensitive) returns `409 { "error": "A listing for this website already exists." }`.
- New listing fields: random ID from a slug of the name plus 6 hex characters, `votes: 0`, `online: null`, `listedYear: current UTC year`, deterministic `cover` from `coverForName()`, `sort_order = max + 1`, `isCustom: true`, and `owner_user_id` set to the current user. It is live at once.

Success `201`: returns the public server object directly:

```json
{
  "id": "maple-test-a1b2c3",
  "name": "Maple Test",
  "website": "https://maple-test.example",
  "votes": 0,
  "isCustom": true
}
```

The object includes all public fields from `GET /api/toplist`.

### `GET /api/account/state`

Returns the signed-in user's account state:

```json
{
  "user": { "email": "owner@example.com", "createdAt": "..." },
  "servers": [
    {
      "id": "maple-test-a1b2c3",
      "name": "Maple Test",
      "hidden": false,
      "isCustom": true
    }
  ],
  "saved": {
    "projects": ["P0nk/Cosmic"],
    "resources": ["cosmic-handbook"]
  },
  "progress": ["pick-base", "own-data"],
  "submissions": [],
  "isAdmin": false
}
```

- `servers`: listings where `owner_user_id` is the current user, including hidden listings, sorted by `sort_order` then newest first. Each server has all public fields plus `hidden: boolean`. Hidden listings have `hidden: true`.
- `saved.projects`: saved project keys (`project.repo`, for example `P0nk/Cosmic`) that exist in `PROJECTS` or are approved GitHub discoveries, in save order. Keys that are no longer in the catalog are left out.
- `saved.resources`: saved resource ids that exist in `RESOURCES`, in save order.
- `progress`: completed launch step ids from `LAUNCH_STEPS`, in launch-step order.
- `submissions`: the current user's own project and resource suggestions in every status, newest first. Each item has `id`, `kind`, `targetKey`, `payload`, `status`, `staffNote`, `createdAt` and `reviewedAt`. For projects, `targetKey` is the lowercase `owner/name`; for resources, it is the normalized lowercase URL. `payload` holds the normalized fields and optional notes. `staffNote` and `reviewedAt` stay `null` until staff review the suggestion.
- `isAdmin`: true when the current user's email is in `ADMIN_EMAILS`. This flag does not grant access by itself; the admin routes also check the database confirmation state and the allowlist.
- Every account route requires a valid session. Missing or expired sessions return `401 { "error": "Sign in to continue." }`.

### `POST /api/account/merge`

Merges guest saved items and launch progress into the signed-in account and returns the updated account state.

Body (all fields optional; missing fields default to `[]`):

```json
{
  "projects": ["P0nk/Cosmic", "Unknown/Project"],
  "resources": ["cosmic-handbook"],
  "progress": ["pick-base", "not-a-step"]
}
```

- String values are deduplicated. Non-string entries and unknown project keys, resource ids and step ids are ignored, so old guest data does not block sign-in.
- Valid values are unioned with existing account data with no duplicates. Repeated calls are idempotent.
- Returns `200` with the full account state object. Missing fields default to `[]`; a non-array field returns `400`.

### `POST /api/account/submissions`

Creates a pending suggestion for the signed-in user. The body must include `kind`.

Project body:

```json
{
  "kind": "project",
  "name": "Maple Tool",
  "repo": "owner/name or https://github.com/owner/name",
  "category": "Developer tool",
  "summary": "20–240 characters describing the project.",
  "notes": "Optional notes for staff."
}
```

- `repo` accepts `owner/name` or an `http(s)` GitHub URL. It is normalized to `owner/name` in `payload.repo`; `targetKey` is the lowercase `owner/name`.
- `category` must be one of the existing project categories.
- `summary` is 20–240 characters. `notes` is optional and limited to 500 characters.

Resource body:

```json
{
  "kind": "resource",
  "title": "Maple setup guide",
  "url": "https://example.com/guide",
  "category": "Start here",
  "description": "20–240 characters describing the resource.",
  "notes": "Optional notes for staff."
}
```

- `url` must pass `toHttpUrl()` and use `http` or `https`. The normalized URL (hash removed, trailing slash removed on non-root paths) is stored in `payload.url`; `targetKey` is that URL in lowercase.
- `category` must be one of the existing resource categories.
- `description` is 20–240 characters. `notes` is optional and limited to 500 characters.

Behavior and errors:

- Rate limit: 10 / hour / IP and 10 / hour / account.
- Returns `201` with the created suggestion object (`id`, `kind`, `targetKey`, `payload`, `status`, `staffNote`, `createdAt`, `reviewedAt`). New suggestions start as `pending` with `staffNote` and `reviewedAt` set to `null`.
- `400` for invalid fields, categories, GitHub repositories or resource URLs.
- `409 { "error": "This project is already in the catalog." }` or `This resource is already in the catalog.` when the target already exists in `PROJECTS`, among approved GitHub discoveries, or in `RESOURCES`.
- `409` when an open `pending` suggestion for the same kind and target already exists. Rejected or approved suggestions do not block a later suggestion.
- `409` when the account already has 10 pending suggestions: `You already have 10 suggestions waiting for review.`
- Anonymous requests return `401`. Suggestions from other accounts are never included in `GET /api/account/state`.

### `POST /api/account/password`

Changes the signed-in user's password and returns `{ "ok": true }`.

Body: `{ "currentPassword": "...", "newPassword": "..." }`.

- Rate limit: 20 / 15 min / IP and 5 / 15 min / account for all attempts.
- `400` for a missing current password, a new password outside 12–128 characters, a new password that includes the email local part (4 or more characters), or `Current password is incorrect.` when the current password is wrong. A wrong current password does not end the session.
- On success, all sessions and auth tokens for the user are deleted and a fresh session cookie is set. Other devices are signed out and the current browser stays signed in.

### `DELETE /api/account`

Deletes the signed-in user's account and returns `{ "ok": true }`.

Body: `{ "password": "..." }`.

- Rate limit: 20 / 15 min / IP and 5 / 15 min / account for all attempts.
- `400` for a missing password or `Password is incorrect.` when the password is wrong. A wrong password does not change the account.
- On success, owner-added server listings (`is_seed = 0`) are deleted with their votes and stats, then the user row is deleted. Cascades remove saved items, launch progress, submissions, sessions and auth tokens. Seed servers stay, and any seed owner link (`owner_user_id`) or review reference (`reviewed_by`) becomes `NULL`. The session cookie is cleared.

### `PUT /api/account/saved/:kind/:id`

- `kind` must be `project` or `resource`; otherwise `400 { "error": "Choose project or resource." }`.
- `id` is a `project.repo` key (URL-encode the slash, for example `P0nk%2FCosmic`) or a resource id. Unknown keys return `400 { "error": "Unknown saved item." }`.
- Adds the item if it is not saved. Repeated calls are idempotent. Returns `200` with the full account state.

### `DELETE /api/account/saved/:kind/:id`

- Uses the same `kind` and `id` validation as `PUT`; unknown values return `400`.
- Returns `404 { "error": "That item is not saved." }` when the item is not saved for this user.
- Removes the item and returns `200` with the full account state.

### `PUT /api/account/progress/:stepId`

- `stepId` must exist in `LAUNCH_STEPS`; otherwise `400 { "error": "Unknown launch step." }`.
- Marks the step complete if it is not already complete. Repeated calls are idempotent. Returns `200` with the full account state.

### `DELETE /api/account/progress/:stepId`

- `stepId` must exist in `LAUNCH_STEPS`; otherwise `400 { "error": "Unknown launch step." }`.
- Clears the step if it is set; clearing an already clear step also returns `200` with the full account state.

### `PATCH /api/account/servers/:id`

Edits an owner-added listing. The signed-in user must own the listing. Body fields and rules are the same as `POST /api/servers` (name, website, version, era, optional rates, description, tags).

- `404` if the listing does not exist.
- `400` if the listing is a seed (`Seed listings are managed by staff.`). The seed check runs before ownership.
- `403` if the signed-in user does not own a custom listing.
- `400` if the body is invalid.
- `409` if another listing already uses the same website (case-insensitive). The listing's own current website is allowed.
- On success, updates `name`, `website`, `version`, `era`, `rates`, `description`, `tags`, `cover` and `updated_at`, and returns the public server object.

### `GET /api/account/servers/:id/analytics?days=7|30|90`

- `days` must be `7`, `30` or `90`; otherwise `400`.
- `404` if the listing does not exist.
- `403` if the signed-in user does not own the listing.
- Ownership is the only gate. Hidden listings still return analytics to their owner.
- Days use UTC and missing days are filled with zeros. The series is oldest to newest.

Success `200`:

```json
{
  "server": { "id": "maplelegends", "name": "MapleLegends" },
  "days": 7,
  "totals": { "views": 12, "clicks": 3, "votes": 1, "clickRate": 0.25 },
  "series": [
    { "day": "2026-12-12", "views": 0, "clicks": 0, "votes": 0 }
  ]
}
```

- `views` count unique visitors who loaded the top list on each UTC day.
- `clicks` count visits through `/api/go/:id`.
- `votes` count accepted votes.
- `clickRate` is `clicks / views`, or `0` when `views` is `0`.

### `DELETE /api/account/servers/:id`

- `404` if the listing does not exist.
- `400 { "error": "Seed listings cannot be deleted." }` for seed listings (`is_seed = 1`). The seed check runs before ownership.
- `403` if the signed-in user does not own a custom listing.
- `200 { "ok": true }` on success. Foreign key cascades delete related votes, daily stats and view_seen rows.

### Account data tables and deletion

- `saved_items` stores one row per `(user_id, kind, item_key)` and cascades when the user row is deleted.
- `launch_progress` stores one row per `(user_id, step_id)` and cascades when the user row is deleted.
- `submissions` belongs to `user_id` and cascades when the user row is deleted. The `reviewed_by` reference is set to `NULL` if a reviewer is deleted.
- `DELETE /api/account` deletes the user's owner-added `servers` rows and the user row in one transaction. Seed rows stay, and their `owner_user_id` reference is set to `NULL` when the owner row is deleted.

## Staff routes

Staff routes require a valid session for a confirmed account whose email is in `ADMIN_EMAILS`. Missing, invalid or expired sessions return `401 { "error": "Sign in to continue." }`. Non-staff accounts and unconfirmed accounts return `403`.

`ADMIN_EMAILS` is a comma-separated list. The server trims each entry, lowercases it, removes duplicates and validates each address at startup in development and production. An invalid entry stops startup with a clear error.

### `GET /api/admin/submissions?status=pending|approved|rejected`

Lists suggestions across all accounts, newest first. The `status` query is optional; omit it to list all statuses. An invalid status returns `400 { "error": "Choose pending, approved or rejected." }`.

Success `200`:

```json
{
  "submissions": [
    {
      "id": "a1b2c3d4e5f60718293a4b5c",
      "kind": "project",
      "targetKey": "acme/maple-tool",
      "payload": { "name": "Maple Tool", "repo": "Acme/Maple-Tool", "category": "Developer tool", "summary": "..." },
      "status": "pending",
      "staffNote": null,
      "createdAt": "...",
      "reviewedAt": null,
      "userEmail": "owner@example.com"
    }
  ]
}
```

### `PATCH /api/admin/submissions/:id`

Body: `{ "status": "approved" | "rejected", "staffNote": "Optional note." }`.

- `404` if the suggestion does not exist.
- `400` if `status` is not `approved` or `rejected`, or if `staffNote` is over 500 characters.
- `200`: sets `status`, `staff_note` (or `NULL` when omitted or empty), `reviewed_at` and `reviewed_by`, and returns the updated suggestion with `userEmail`. Approved and rejected suggestions stay in the moderation record; they are not added to `src/data/` automatically.
- The owner sees the updated `status`, `staffNote` and `reviewedAt` in `GET /api/account/state`. Other non-staff accounts cannot read the suggestion.

### `GET /api/admin/project-candidates?status=pending|approved|rejected`

Lists GitHub discovery candidates for staff review. The `status` query is optional; omit it to list all statuses. An invalid status returns `400 { "error": "Choose pending, approved or rejected." }`.

Success `200`:

```json
{
  "candidates": [
    {
      "id": "a1b2c3d4e5f60718293a4b5c",
      "repo": "acme/maple-wz-tool",
      "name": "Maple Wz Tool",
      "category": "Developer tool",
      "version": "WZ toolkit",
      "summary": "A MapleStory WZ archive editor for custom client data.",
      "why": "Found on GitHub on 2026-12-20. Main language: C#. 42 stars at discovery. Check the repository and its license before using its code.",
      "goodFor": ["Exploring a developer tool from the MapleStory community"],
      "tags": ["GitHub find", "C#"],
      "topics": ["maplestory", "wz-editor"],
      "stats": { "stars": 42, "forks": 1, "issues": 0, "language": "C#", "license": "MIT", "createdAt": "...", "pushedAt": "...", "archived": false, "homepage": "https://example.com/" },
      "status": "pending",
      "discoveredAt": "2026-12-20T12:00:00.000Z",
      "reviewedAt": null
    }
  ],
  "counts": { "pending": 1, "approved": 0, "rejected": 0 },
  "scan": { "at": "2026-12-20T12:00:00.000Z", "status": "ok", "fetched": 7, "matched": 3, "added": 3, "existing": 1 },
  "statsRefresh": { "at": "2026-12-20T12:00:00.000Z", "status": "ok", "considered": 20, "refreshed": 20, "failed": 0 },
  "intervalHours": 12,
  "hasToken": false
}
```

- `scan` is the last finished scan summary, or `null` before the first scan. `status` is `ok` or `error`; an error summary has an `error` message.
- `statsRefresh` is the last finished GitHub stats refresh summary, or `null` before the first refresh. `status` is `ok`, `partial` or `error`; an error summary has an `error` message, and a rate-limited run also sets `rateLimited: true`. Old saved summaries without the flag are treated as rate-limited when the error names the rate limit. Account → Moderation shows this result and error to staff.
- `hasToken` reports whether `GITHUB_TOKEN` is configured (the value is never returned).
- `intervalHours` is the automatic scan interval (default 12 hours).
- Rows are ordered newest discovery first.

### `POST /api/admin/project-candidates/scan`

Starts a GitHub discovery scan immediately and waits for it to finish.

- Rate limit: 6 / hour / account.
- `409 { "error": "A GitHub scan is already running. Try again in a minute." }` when another scan holds the lease.
- `502` with `{ "error": "...", "scan": {...} }` when every GitHub query failed, for example a rate limit or network error. The failed summary is stored as the last scan.
- Success `200 { "scan": {...} }`. The scan searches GitHub repository topics and names/descriptions, skips forks, curated projects, known candidates, blocked list-style repositories, gameplay-automation/cheat repositories and irrelevant results, and stores up to 24 new candidates as `pending`. Existing candidates are counted in `existing` and never re-queued.
- Without `GITHUB_TOKEN`, GitHub allows 10 search requests per minute; a scan uses 4 queries. A token raises the limit. The token is sent only to `https://api.github.com` and is never logged.

### `PATCH /api/admin/project-candidates/:id`

Body: `{ "status": "approved" | "rejected", "category": "Optional project category" }`.

- `404` if the candidate does not exist.
- `400` if `status` is not `approved` or `rejected`, or `category` is not one of the existing project categories.
- `409` if the repository is already in the curated `PROJECTS` catalog.
- `200` with the updated candidate. Approving makes it public through `GET /api/projects` at once. Rejecting a pending candidate ignores it; rejecting an approved candidate removes it from the public list. Candidates stay in the queue record and are never queued again by later scans.
- Optional `category` overrides the category guessed by the scanner. Names, summaries, tags and stats come from GitHub and the scan heuristics.

### `GET /api/admin/servers`

Returns `{ "servers": [...] }` with every listing, including hidden ones, ordered like the public list. Each item is an account server object with `hidden: boolean`, so staff can restore a hidden listing. Seed listings can be hidden but not deleted.

### `PATCH /api/admin/servers/:id/visibility`

Body: `{ "hidden": true }` or `{ "hidden": false }`.

- `404` if the listing does not exist.
- `400` if `hidden` is missing or not a boolean.
- `200`: sets or clears `hidden_at` and `updated_at` and returns the updated account server object, including `hidden`. Staff can hide or restore any listing, including seeds.

### `DELETE /api/admin/servers/:id`

- `404` if the listing does not exist.
- `400 { "error": "Seed listings cannot be deleted. Hide them instead." }` for seed listings (`is_seed = 1`). Seed listings can be hidden but not deleted.
- `200 { "ok": true }` for owner-added listings. Foreign key cascades delete related votes, daily stats and view_seen rows.

## GitHub discovery background behavior

- Scans are due every 12 hours. In production, an API request (other than `/api/health`) starts a due scan in the background through `ctx.waitUntil` on Workers or a detached promise on Node; tests and `APP_ENV=development` Workers leave automatic scans off. The first request after the interval starts the scan; a site with no API traffic does not scan. Staff can always use `POST /api/admin/project-candidates/scan`.
- A lease stored in `site_settings` (`discovery_lock`, 10-minute expiry) prevents overlapping scans across isolates. Last attempt and last summary are stored in `site_settings` (`discovery_last_attempt_at`, `discovery_last_scan`).
- Queries search GitHub for `topic:maplestory`, `topic:maple-story`, `maplestory in:name,description` and `"maple story" in:name,description` with 30 results each and an 8-second timeout per request. Results are deduplicated by lowercase `owner/name`, filtered for relevance, marked new candidates as `pending` and capped at 24 new candidates per scan. The scanner guesses a category, version, summary, tags and "good for" list; staff can change the category before adding.
- Partial query failures keep successful results; if every query fails the scan is recorded as `error` with a short message (no tokens or remote response bodies).

## Project stats cache and refresh

- `GET /api/projects` merges cached stats from the `project_stats` table (keyed by lowercase `repo_key`) over curated snapshot values and discovery scan stats. Each refresh stores stars, forks, open issues, language, license, homepage, creation time, last push, archived state and `fetched_at`.
- In production, a due refresh runs every 12 hours in the background of API requests other than `/api/health` through `ctx.waitUntil` on Workers or a detached promise on Node. It refreshes up to 20 stale repositories per run, oldest `fetched_at` first, in waves of 4 concurrent GitHub `GET /repos/{owner}/{repo}` requests with a 5-second timeout each. The first request after the interval starts the run; a site with no API traffic does not refresh. Automatic refresh is off in tests and development.
- A lease in `site_settings` (`stats_lock`, 10-minute expiry) prevents overlapping runs across isolates. Last attempt and last summary (`ok`, `partial` or `error`, plus `rateLimited: true` on a rate-limit stop) are stored in `site_settings` (`stats_last_attempt_at`, `stats_last_scan`).
- Successful repositories are saved as each wave finishes. A failed repository keeps its old cached row (or the snapshot/candidate fallback stats) and is retried on a later run. A `403` or `429` response stops the run early and records the error summary.
- After a rate-limited run, the next attempt is due after 15 minutes instead of 12 hours. Old saved summaries with the rate-limit error use the same window. Other failures and successful runs use the normal 12-hour interval. Tokens and remote response bodies are never logged.
- Without `GITHUB_TOKEN`, GitHub allows 60 core API requests per hour; a run uses at most 20 requests plus any discovery search requests. A token raises the limit. The token is sent only to `https://api.github.com`.
- `statsUpdatedAt` lets the Projects page show when server stats last changed. If a visitor's browser cache (from manual **Sync GitHub**) is newer, the page keeps those local values until the next server refresh is newer.

## Production static hosting

When `NODE_ENV=production` on Node, or on a deployed Worker:

- Non-API `GET` requests serve files from `./dist` on Node, or from the `env.ASSETS` binding on Workers. Behavior and cache headers are the same in both runtimes.
- Hashed files under `/assets/*` that exist get `Cache-Control: public, max-age=31536000, immutable`.
- `index.html`, root static files and the SPA fallback get `Cache-Control: no-cache`. The server replaces the `__APP_BASE_URL__` placeholder in `index.html` with `APP_BASE_URL`, so the initial canonical, Open Graph and Twitter tags use the public origin. Client pages update the title, description, canonical link, Open Graph/Twitter tags and `robots` meta (`noindex` for `/account*`).
- `/robots.txt` and `/sitemap.xml` are served from the `dist` templates with `__APP_BASE_URL__` replaced by `APP_BASE_URL` and `Cache-Control: no-cache`. They return `404` with `no-store` if the files are missing from `dist`. Robots disallows `/account`, `/owners` and `/api/`.
- Missing `/assets/*` paths (including `/assets` and `/assets/`) return plain text `404 Not found.` with `Cache-Control: no-store`. Missing file-like paths (the last path segment contains a dot, for example `/missing.png`) also return `404`; they never fall back to `index.html`.
- Only extensionless non-API `GET` paths fall back to `./dist/index.html` so React Router can handle app routes. Unknown client routes render the not-found page (no redirect).
- Unknown API paths still return JSON `404`.
- On Node the server must be started from the repository root (the static root is relative). On Workers, the Sites manifest uploads `dist/` as assets and sets `spa: false`; the Worker handles the HTML shell fallback itself so missing assets still return `404`.

Compression belongs at the reverse proxy. The nginx example sets `gzip on;`, `gzip_proxied any;` and `gzip_types` with `text/javascript`; brotli needs the `ngx_brotli` module. See [DEPLOYMENT.md](DEPLOYMENT.md).

In development, non-API `GET` requests to the API port return plain text `MapleStack API. Run the Vite dev server for the app.` with status `404`.

## Email behavior

- With `RESEND_API_KEY` set, the server sends `POST https://api.resend.com/emails` with an 8-second timeout.
- Without a key in Node development, emails print to the API log as `[email:dev]` blocks with full text links when they are sent.
- Node production requires `RESEND_API_KEY` and `EMAIL_FROM` at startup. Workers allow them to be missing at boot so public pages work, but delivery fails and queued rows retry until the secrets are set in Sites.
- Confirmation and reset emails are stored in the `email_outbox` table in the same transaction as the auth token. The outbox sends due rows in the background, including pending rows after a restart. A row is deleted after a successful send. On failure the row stays with `attempts + 1`, `last_error` (up to 300 characters) and a retry time using backoff: 30 seconds first, doubling each attempt, capped at 15 minutes. Retries continue until the link expires; expired rows are deleted without sending.
- On Workers there are no long-lived timers. Due rows are processed with `ctx.waitUntil` on API requests other than `/api/health`; the first API request after a cold start resumes pending rows. A pending email may wait for the next API request before it is retried.
- A new token for the same user and purpose replaces older queued mail, and using a token or changing the password removes queued mail. Account deletion cascades outbox rows.
- Failures log a JSON error line with `msg: "Email delivery failed; retry scheduled"`, outbox id, kind, attempts, retry delay, error message and stack. Email addresses in the error text and stack are replaced with `[email]`, and `last_error` stores the redacted message (up to 300 characters). Tokens, recipients and email bodies are not logged. Registration returns `201` and resend/forgot return generic `202` even when delivery fails.
- Delivery is at least once: a crash between a provider accepting a message and the outbox deleting the row can send the same email twice. Each link still works once.
