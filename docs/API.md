# API Reference

The API is served by Hono from the same origin as the frontend under `/api`. In development, Vite proxies `/api` to `http://127.0.0.1:8787`. In production, `npm start` serves both the built frontend and the API.

## Common rules

- **Request bodies:** must be JSON with `Content-Type: application/json`. Parameters such as `charset=utf-8` are allowed. Other content types return `415`. Invalid JSON returns `400`. Bodies over 32 KiB return `413`.
- **Response type:** JSON, except `GET /api/go/:id` returns a `302` redirect (or plain text `404`) and the dev-only frontend fallback returns plain text `404`.
- **Caching:** every `/api/*` response has `Cache-Control: no-store`.
- **Origin check:** `POST`, `PUT`, `PATCH` and `DELETE` requests must include an `Origin` header that matches the request `Host` (HTTPS only in production) or is listed in `APP_ORIGINS`. Missing or foreign origins return `403`.
- **Errors:** error JSON has `{ "error": string }`. Some errors add `code` and `retryAfterSeconds`. `429` responses also set the `Retry-After` header.
- **Unknown API paths:** `/api` and `/api/*` return `404 { "error": "Not found." }`.
- **Security headers:** CSP (`default-src 'self'`; `base-uri 'self'`; `connect-src 'self' https://api.github.com`; `font-src 'self'`; `form-action 'self'`; `frame-ancestors 'none'`; `img-src 'self' data:`; `object-src 'none'`; `script-src 'self'`; `style-src 'self' 'unsafe-inline'`), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`. Production adds HSTS (`max-age=31536000; includeSubDomains`). The GitHub API origin lets the Projects page sync repository stats from the browser. The production API test asserts the `connect-src` value.
- **Cookies:**
  - Session: `maplestack_session` in dev, `__Host-maplestack_session` in production. 14 days, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production.
  - Voter: `maplestack_voter` in dev, `__Host-maplestack_voter` in production. 400 days, `HttpOnly`, `SameSite=Lax`, `Secure` in production. Value is a random ID plus an HMAC signature. Created on `GET /api/toplist` or `POST /api/toplist/view` when absent or invalid.
- **Rate limits:** in memory per process, keyed by HMAC-hashed IP or email fingerprint derived from `APP_SECRET`. They reset on restart and are not shared between processes.
- **IP source:** when `trustProxy` is on, the server takes the rightmost valid IP from `X-Forwarded-For`. Otherwise it uses the socket address.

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
| `POST /api/owner/servers/:id/claim` | 30 / hour / account |
| `POST /api/owner/servers/:id/verify` | 20 / 10 min / account |

The `429` error message includes a wait such as `Try again in 24h.` or `Try again in 15m.`.

## Public routes

### `GET /api/health`

Returns `{ "ok": true }`.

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
      "verified": true,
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

- `servers` includes all seed and custom listings. `votes` is the cumulative server counter.
- `votedAt` contains only this voter's votes inside the current 24-hour cooldown window, keyed by server id.
- `myVotes` is this voter's cumulative accepted vote total.
- `cooldownMs` is 24 hours.

### `POST /api/toplist/view`

Tracks one view per visitor, per listing, per UTC day. Ensures a voter cookie.

- Rate limit: 120 / hour / IP.
- Inserts a `view_seen` row for every server where this visitor has not been seen today, increments `daily_stats.views` for those servers, and prunes old tracking rows.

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

Other errors: `404` if the listing does not exist; generic `429` for more than 60 vote attempts in 10 minutes from one IP.

An accepted vote inserts a `votes` row, increments `servers.votes`, `voter_totals.votes`, and today's `daily_stats.votes`, then prunes old tracking rows.

### `GET /api/go/:id`

Redirects to the listing website with `302`.

- Only stored `http://` or `https://` URLs are redirected; other stored schemes return `404` with plain text `Listing link is not valid.`.
- Unknown listings return `404` with plain text `Listing not found.`.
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
- Sends a confirmation email with `{APP_BASE_URL}/owners/confirm?token=...`.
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
- If an unverified account exists, issues a new confirmation token (replaces any older confirmation token) and sends a new email asynchronously.
- Always returns `202` with a generic success message, whether or not the account exists or is already verified.

### `POST /api/auth/confirm`

Body: `{ "token": "<43-char base64url token>" }`.

- Invalid or expired tokens return `400 { "error": "This link is invalid or has expired." }`.
- On success: consumes confirmation tokens for the user, sets `email_verified_at` if not already set, creates a session, sets the session cookie, and returns `{ "user": { "email", "createdAt" } }`.

### `POST /api/auth/password/forgot`

Body: `{ "email": "owner@example.com" }`.

- Rate limited by IP and email fingerprint.
- If an account exists, issues a new reset token (replaces any older reset token) and sends a reset email asynchronously with a link valid for 1 hour.
- Always returns `202` with `{ "ok": true, "message": "If an account exists for that email, a reset link is on the way." }`.

### `POST /api/auth/password/reset`

Body:

```json
{ "token": "<43-char base64url token>", "password": "new-password-12-plus" }
```

- Invalid or expired tokens return `400` with `This link is invalid or has expired. Request a new reset link.`.
- Password follows the same 12–128 character and email-local-part rules.
- On success: consumes all auth tokens for the user, updates the password hash, sets `email_verified_at` if it was null, deletes all sessions for the user, creates a new session, sets the session cookie, and returns `{ "user": { "email", "createdAt" } }`.

## Authenticated owner routes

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
- `tags`: optional, up to 4; each 1–24 characters; backend trims, removes duplicates case-insensitively, and keeps the first 4.
- Rate limits: 10 / hour / IP and 10 / hour / account.
- An owner can have at most 5 unverified listings. A 6th returns `409 { "error": "Verify or remove your pending listings before adding more." }`.
- A duplicate website (case-insensitive) returns `409`.
- New listing fields: random ID from a slug of the name plus 6 hex characters, `votes: 0`, `verified: false`, `online: null`, `listedYear: current UTC year`, deterministic `cover` from `coverForName()`, `sort_order = max + 1`, `isCustom: true`, and a claim token.

Success `201`:

```json
{
  "server": {
    "id": "maple-test-a1b2c3",
    "name": "Maple Test",
    "verified": false,
    "isCustom": true,
    "claim": {
      "hostname": "maple-test.example",
      "recordName": "_maplestack.maple-test.example",
      "recordValue": "maplestack-verify=<32 hex chars>"
    }
  }
}
```

The `server` object also includes all public fields from `GET /api/toplist`.

### `GET /api/owner/state`

Returns the signed-in user's dashboard state:

```json
{
  "user": { "email": "owner@example.com", "createdAt": "..." },
  "owned": [
    {
      "id": "maplelegends",
      "name": "MapleLegends",
      "verified": true,
      "isCustom": false,
      "claim": null
    }
  ],
  "available": [
    {
      "id": "yuna-ms",
      "name": "YunaMS",
      "website": "https://yuna.ms/",
      "verified": true,
      "claim": null
    }
  ]
}
```

- `owned`: listings where `owner_user_id` is the current user, sorted by `sort_order` then newest first. Unverified owned listings include their `claim` TXT details; verified listings have `claim: null`.
- `available`: all listings with `owner_user_id IS NULL`, sorted by `sort_order` then oldest first. Includes `claim` details if this user already started a claim. Does not include listings owned by someone else.

### `POST /api/owner/servers/:id/claim`

Starts or resumes a claim for a listing.

- Rate limit: 30 / hour / account.
- `404` if the listing does not exist.
- `409` if another owner owns the listing.
- If the listing is already owned and verified by this user, returns `200 { "claim": null }`.
- Otherwise creates a claim token if one does not exist for this user and listing, and returns `{ "claim": { "hostname", "recordName", "recordValue" } }`.

### `POST /api/owner/servers/:id/verify`

Checks the DNS TXT record for the listing's claim.

- Rate limit: 20 / 10 min / account.
- `404` if the listing does not exist.
- `403` if another owner owns the listing.
- `400` if no claim exists, or if the TXT record is missing or wrong. The error includes the expected record name and value.
- The check queries `_maplestack.<hostname>` for `maplestack-verify=<token>` with a 5-second timeout.
- On success, re-checks ownership inside a transaction. If the listing was taken during the DNS lookup, returns `409`; if deleted, returns `404`. Otherwise sets `owner_user_id`, sets `verified = 1`, deletes all claims for the server, and returns `{ "verified": true, "serverId": "<id>" }`.

### `GET /api/owner/servers/:id/analytics?days=7|30|90`

- `days` must be `7`, `30` or `90`; otherwise `400`.
- `404` if the listing does not exist.
- `403` if the signed-in user does not own the listing.
- `403` with `code: "verification_required"` if the listing is not verified.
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

### `DELETE /api/owner/servers/:id`

- `404` if the listing does not exist.
- `403` if the signed-in user does not own the listing.
- `400 { "error": "Seed listings cannot be deleted." }` for seed listings (`is_seed = 1`).
- `200 { "ok": true }` on success. Foreign key cascades delete related votes, daily stats, view_seen rows and claims.

## Production static hosting

When `NODE_ENV=production`:

- Non-API `GET` requests serve files from `./dist`.
- Unknown non-API `GET` paths fall back to `./dist/index.html` so React Router can handle them.
- Unknown API paths still return JSON `404`.
- The server must be started from the repository root (the static root is relative).

In development, non-API `GET` requests to the API port return plain text `MapleStack API. Run the Vite dev server for the app.` with status `404`.

## Email behavior

- With `RESEND_API_KEY` set, the server sends `POST https://api.resend.com/emails` with an 8-second timeout.
- Without a key in development, emails print to the API log as `[email:dev]` blocks with full text links.
- In production, `RESEND_API_KEY` and `EMAIL_FROM` are required at startup.
- Email failures are logged as `[api] Could not send ... email:` and do not change the HTTP response for registration, resend or forgot requests. Check the server log if a user does not receive an email.
