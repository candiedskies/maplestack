import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import type { ZodType } from 'zod';
import { PROJECTS } from '../src/data/projects.ts';
import { LAUNCH_STEPS, RESOURCES } from '../src/data/resources.ts';
import { VOTE_COOLDOWN_MS, coverForName } from '../src/data/servers.ts';
import { toHttpUrl } from '../src/lib/format.ts';
import {
  normalizeGitHubRepo,
  normalizeResourceUrl,
} from '../src/lib/submissions.ts';
import type {
  AccountState,
  AccountSubmission,
  AnalyticsDay,
  AnalyticsResponse,
  ModerationSubmission,
} from '../src/types.ts';
import { isAdminEmail, type AppConfig } from './config.ts';
import {
  openDatabase,
  pruneExpiredAuthTokens,
  pruneExpiredSessions,
  pruneTracking,
  rowToAccountServer,
  rowToPublicServer,
  utcDay,
  withTransaction,
  type ServerRow,
  type UserRow,
} from './db.ts';
import { createSecurity, type RateLimitResult } from './security.ts';
import {
  changePasswordSchema,
  confirmEmailSchema,
  deleteAccountSchema,
  emailOnlySchema,
  listingSchema,
  loginSchema,
  mergeAccountSchema,
  registerSchema,
  resetPasswordSchema,
  reviewSubmissionSchema,
  submissionSchema,
  visibilitySchema,
} from './validation.ts';
import { createMailer, type EmailMessage, type Mailer } from './email.ts';
import { logError, logInfo } from './log.ts';
import {
  createOutbox,
  deleteOutboxForUser,
  enqueueOutbox,
  type Outbox,
  type OutboxOptions,
} from './outbox.ts';

type SessionUser = Pick<UserRow, 'id' | 'email' | 'created_at'>;
type AppEnv = { Variables: { user: SessionUser; requestId: string } };
type VoteOutcome =
  | { ok: true; votes: number; myVotes: number; votedAt: string }
  | {
      ok: false;
      code: 'cooldown' | 'ip_limit' | 'ip_rate';
      retryAfterSeconds: number;
      message: string;
    };

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const VOTE_IP_PER_SERVER_DAILY = 8;
const VOTE_IP_HOURLY = 30;
const MAX_JSON_BYTES = 32 * 1024;
const CONFIRM_TOKEN_TTL_MS = 24 * HOUR_MS;
const RESET_TOKEN_TTL_MS = HOUR_MS;

export interface CreateAppOptions {
  mailer?: Mailer;
  staticRoot?: string;
  outbox?: OutboxOptions;
}

type AuthTokenPurpose = 'confirm' | 'reset';

interface AuthTokenRow {
  user_id: string;
  expires_at: number;
  email: string;
  created_at: number;
}

interface SavedItemRow {
  kind: 'project' | 'resource';
  item_key: string;
}

interface ProgressRow {
  step_id: string;
}

interface SubmissionRow {
  id: string;
  kind: 'project' | 'resource';
  target_key: string;
  payload: string;
  status: 'pending' | 'approved' | 'rejected';
  staff_note: string | null;
  created_at: number;
  reviewed_at: number | null;
}

interface ModerationSubmissionRow extends SubmissionRow {
  user_email: string;
}

const PROJECT_KEYS = new Set(PROJECTS.map((project) => project.repo));
const PROJECT_KEYS_LOWER = new Set(
  PROJECTS.map((project) => project.repo.toLowerCase()),
);
const RESOURCE_KEYS = new Set(RESOURCES.map((resource) => resource.id));
const RESOURCE_URL_KEYS = new Set(
  RESOURCES.map((resource) => normalizeResourceUrl(resource.url)?.key).filter(
    (key): key is string => Boolean(key),
  ),
);
const STEP_KEYS = new Set(LAUNCH_STEPS.map((step) => step.id));
const SUBMISSION_PENDING_CAP = 10;
const MODERATION_SUBMISSION_SELECT = `
  SELECT s.id, s.kind, s.target_key, s.payload, s.status, s.staff_note,
    s.created_at, s.reviewed_at, u.email AS user_email
  FROM submissions s
  JOIN users u ON u.id = s.user_id`;

function newAuthToken(): string {
  return randomBytes(32).toString('base64url');
}

function hashAuthToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

export function formatWait(seconds: number): string {
  const totalMinutes = Math.max(1, Math.ceil(seconds / 60));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

function parseSubmissionPayload(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function rowToAccountSubmission(row: SubmissionRow): AccountSubmission {
  return {
    id: row.id,
    kind: row.kind,
    targetKey: row.target_key,
    payload: parseSubmissionPayload(row.payload),
    status: row.status,
    staffNote: row.staff_note,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    reviewedAt:
      row.reviewed_at === null
        ? null
        : new Date(Number(row.reviewed_at)).toISOString(),
  };
}

function rowToModerationSubmission(
  row: ModerationSubmissionRow,
): ModerationSubmission {
  return { ...rowToAccountSubmission(row), userEmail: row.user_email };
}

function decodeRouteParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function slugifyServer(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return slug || 'server';
}

function buildDayList(days: number, now: number): string[] {
  const date = new Date(now);
  const todayUtc = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  const result: string[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    result.push(
      new Date(todayUtc - offset * DAY_MS).toISOString().slice(0, 10),
    );
  }
  return result;
}

export function createApp(
  config: AppConfig,
  options: CreateAppOptions = {},
): {
  app: Hono<AppEnv>;
  db: ReturnType<typeof openDatabase>;
  outbox: Outbox;
} {
  const db = openDatabase(config.databasePath);
  const security = createSecurity(config);
  const sendEmail = options.mailer ?? createMailer(config);
  pruneExpiredSessions(db, Date.now());
  pruneExpiredAuthTokens(db, Date.now());

  const app = new Hono<AppEnv>();

  // One structured log line per request. The path has no query string or body,
  // so tokens, passwords and email bodies never appear here.
  app.use('*', async (c, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    let status = 500;
    try {
      await next();
      status = c.res?.status ?? 404;
    } finally {
      const durationMs = Math.round((performance.now() - startedAt) * 10) / 10;
      logInfo({
        msg: 'request',
        requestId,
        method: c.req.method,
        path: c.req.path,
        status,
        durationMs,
      });
    }
  });

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'", 'https://api.github.com'],
        fontSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
      },
      strictTransportSecurity: config.isProduction
        ? 'max-age=31536000; includeSubDomains'
        : false,
      referrerPolicy: 'strict-origin-when-cross-origin',
      xFrameOptions: 'DENY',
      crossOriginOpenerPolicy: 'same-origin',
      crossOriginResourcePolicy: 'same-origin',
    }),
  );

  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_JSON_BYTES,
      onError: (c) => c.json({ error: 'Request body is too large.' }, 413),
    }),
  );

  // Every state-changing API call must come from this site. Cookies are also
  // SameSite=Lax, so a cross-site page cannot vote, sign in or edit listings.
  app.use('/api/*', async (c, next) => {
    if (UNSAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header('origin');
      const host = c.req.header('host') ?? '';
      if (!origin || !security.isAllowedOrigin(origin, host)) {
        return c.json({ error: 'Request blocked: origin not allowed.' }, 403);
      }
    }
    await next();
    c.header('Cache-Control', 'no-store');
  });

  async function readJson<T>(
    c: Context,
    schema: ZodType<T>,
  ): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
    const contentType = (c.req.header('content-type') ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (contentType !== 'application/json') {
      return {
        ok: false,
        response: c.json({ error: 'Send a JSON request body.' }, 415),
      };
    }
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return {
        ok: false,
        response: c.json({ error: 'Request body must be valid JSON.' }, 400),
      };
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        response: c.json(
          {
            error:
              parsed.error.issues[0]?.message ??
              'Check the form and try again.',
          },
          400,
        ),
      };
    }
    return { ok: true, data: parsed.data };
  }

  function rateLimited(
    c: Context,
    result: RateLimitResult,
    message: string,
  ): Response {
    c.header('Retry-After', String(result.retryAfterSeconds));
    return c.json(
      {
        error: `${message} Try again in ${formatWait(result.retryAfterSeconds)}.`,
        retryAfterSeconds: result.retryAfterSeconds,
      },
      429,
    );
  }

  function issueSession(c: Context, userId: string, ipHash: string): void {
    const token = security.createSessionToken();
    const now = Date.now();
    pruneExpiredSessions(db, now);
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip_hash) VALUES (?, ?, ?, ?, ?)',
    ).run(
      security.hashSessionToken(token),
      userId,
      now,
      now + config.sessionTtlMs,
      ipHash,
    );
    security.setSessionCookie(c, token);
  }

  function authTokenTtl(purpose: AuthTokenPurpose): number {
    return purpose === 'confirm' ? CONFIRM_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
  }

  function storeAuthToken(
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
    token: string,
    now: number,
  ): void {
    db.prepare('DELETE FROM auth_tokens WHERE expires_at <= ?').run(now);
    // Only the newest link for a purpose stays valid, and older queued mail
    // for that purpose must not send an outdated link.
    db.prepare('DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?').run(
      userId,
      purpose,
    );
    deleteOutboxForUser(db, userId, purpose);
    const expiresAt = now + authTokenTtl(purpose);
    db.prepare(
      'INSERT INTO auth_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    ).run(hashAuthToken(token), userId, purpose, now, expiresAt);
    enqueueOutbox(db, {
      userId,
      kind: purpose,
      recipient: email,
      token,
      now,
      expiresAt,
    });
  }

  function issueAuthToken(
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
  ): void {
    const token = newAuthToken();
    const now = Date.now();
    withTransaction(db, () => {
      storeAuthToken(userId, email, purpose, token, now);
    });
    outbox.kick();
  }

  function readAuthToken(
    tokenHash: string,
    purpose: AuthTokenPurpose,
  ): AuthTokenRow | undefined {
    return db
      .prepare(
        'SELECT t.user_id, t.expires_at, u.email, u.created_at FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.purpose = ?',
      )
      .get(tokenHash, purpose) as unknown as AuthTokenRow | undefined;
  }

  function confirmationEmail(email: string, token: string): EmailMessage {
    const link = `${config.appBaseUrl}/account/confirm?token=${encodeURIComponent(token)}`;
    return {
      to: email,
      subject: 'Confirm your MapleStack account',
      text: `Confirm your email address for your MapleStack account:\n\n${link}\n\nThis link works once and expires in 24 hours.\nIf you did not create this account, ignore this email.\n\nMapleStack`,
      html: `<p>Confirm your email address for your MapleStack account:</p><p><a href="${escapeHtml(link)}">Confirm your email</a></p><p>Or copy this link into your browser:<br>${escapeHtml(link)}</p><p>This link works once and expires in 24 hours. If you did not create this account, ignore this email.</p><p>MapleStack</p>`,
    };
  }

  function passwordResetEmail(email: string, token: string): EmailMessage {
    const link = `${config.appBaseUrl}/account/reset?token=${encodeURIComponent(token)}`;
    return {
      to: email,
      subject: 'Reset your MapleStack password',
      text: `We received a request to reset your MapleStack password:\n\n${link}\n\nThis link works once and expires in 1 hour.\nIf you did not ask for this, ignore this email. Your password will stay the same.\n\nMapleStack`,
      html: `<p>We received a request to reset your MapleStack password:</p><p><a href="${escapeHtml(link)}">Reset your password</a></p><p>Or copy this link into your browser:<br>${escapeHtml(link)}</p><p>This link works once and expires in 1 hour. If you did not ask for this, ignore this email. Your password will stay the same.</p><p>MapleStack</p>`,
    };
  }

  const outbox = createOutbox({
    db,
    sendEmail,
    buildMessage: (kind, recipient, token) =>
      kind === 'confirm'
        ? confirmationEmail(recipient, token)
        : passwordResetEmail(recipient, token),
    options: options.outbox,
  });

  function readSessionUser(c: Context): SessionUser | null {
    const token = security.getSessionToken(c);
    if (!token) return null;
    const tokenHash = security.hashSessionToken(token);
    const row = db
      .prepare(
        'SELECT u.id, u.email, u.created_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
      )
      .get(tokenHash) as
      | { id: string; email: string; created_at: number; expires_at: number }
      | undefined;
    if (!row) return null;
    if (Number(row.expires_at) <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return { id: row.id, email: row.email, created_at: Number(row.created_at) };
  }

  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const user = readSessionUser(c);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    c.set('user', user);
    await next();
  };

  const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
    const user = readSessionUser(c);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    if (!isAdminEmail(user.email, config)) {
      return c.json({ error: 'You do not have access to this action.' }, 403);
    }
    const row = db
      .prepare('SELECT email_verified_at FROM users WHERE id = ?')
      .get(user.id) as { email_verified_at: number | null } | undefined;
    if (!row) return c.json({ error: 'Sign in to continue.' }, 401);
    if (row.email_verified_at === null) {
      return c.json({ error: 'Confirm your email to continue.' }, 403);
    }
    c.set('user', user);
    await next();
  };

  function findServer(id: string): ServerRow | undefined {
    if (!id || id.length > 80) return undefined;
    return db.prepare('SELECT * FROM servers WHERE id = ?').get(id) as
      ServerRow | undefined;
  }

  /* ---------------------------------------------------------------- */
  /* Health and public top list                                       */
  /* ---------------------------------------------------------------- */

  app.get('/api/health', (c) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      return c.json({ ok: true });
    } catch (error) {
      logError({
        msg: 'Health check failed',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      return c.json({ ok: false }, 503);
    }
  });

  app.get('/api/toplist', (c) => {
    const voter = security.ensureVoter(c);
    const now = Date.now();
    const rows = db
      .prepare(
        'SELECT * FROM servers WHERE hidden_at IS NULL ORDER BY sort_order ASC, created_at ASC',
      )
      .all() as unknown as ServerRow[];
    const servers = rows.map(rowToPublicServer);

    const recentVotes = db
      .prepare(
        'SELECT v.server_id, MAX(v.created_at) AS last_vote FROM votes v JOIN servers s ON s.id = v.server_id WHERE s.hidden_at IS NULL AND v.voter_hash = ? AND v.created_at > ? GROUP BY v.server_id',
      )
      .all(voter.voterHash, now - VOTE_COOLDOWN_MS) as unknown as {
      server_id: string;
      last_vote: number;
    }[];
    const votedAt: Record<string, string> = {};
    for (const row of recentVotes) {
      votedAt[row.server_id] = new Date(Number(row.last_vote)).toISOString();
    }
    const totals = db
      .prepare('SELECT votes FROM voter_totals WHERE voter_hash = ?')
      .get(voter.voterHash) as { votes: number } | undefined;

    return c.json({
      servers,
      votedAt,
      myVotes: totals ? Number(totals.votes) : 0,
      cooldownMs: VOTE_COOLDOWN_MS,
    });
  });

  // One deduplicated view per visitor, per listing, per UTC day.
  app.post('/api/toplist/view', (c) => {
    const ipHash = security.getIpHash(c);
    const limit = security.rateLimit(`view:${ipHash}`, 120, HOUR_MS);
    if (!limit.allowed) return rateLimited(c, limit, 'Too many view events.');

    const voter = security.ensureVoter(c);
    const now = Date.now();
    const day = utcDay(now);

    withTransaction(db, () => {
      const rows = db
        .prepare(
          'SELECT id FROM servers WHERE hidden_at IS NULL ORDER BY sort_order ASC',
        )
        .all() as unknown as { id: string }[];
      const insertSeen = db.prepare(
        'INSERT OR IGNORE INTO view_seen (server_id, visitor_hash, day) VALUES (?, ?, ?)',
      );
      const bump = db.prepare(
        'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, 1, 0, 0) ON CONFLICT(server_id, day) DO UPDATE SET views = views + 1',
      );
      for (const row of rows) {
        const result = insertSeen.run(row.id, voter.voterHash, day);
        if (Number(result.changes) > 0) bump.run(row.id, day);
      }
      pruneTracking(db, now);
    });

    return c.json({ ok: true });
  });

  app.post('/api/servers/:id/vote', (c) => {
    const ipHash = security.getIpHash(c);
    const limit = security.rateLimit(`vote:${ipHash}`, 60, 10 * 60 * 1000);
    if (!limit.allowed) return rateLimited(c, limit, 'Too many vote attempts.');

    const server = findServer(c.req.param('id'));
    if (!server || server.hidden_at !== null) {
      return c.json({ error: 'Listing not found.' }, 404);
    }

    const voter = security.ensureVoter(c);
    const outcome = withTransaction(db, (): VoteOutcome => {
      const now = Date.now();

      const ownRecent = db
        .prepare(
          'SELECT created_at FROM votes WHERE server_id = ? AND voter_hash = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1',
        )
        .get(server.id, voter.voterHash, now - VOTE_COOLDOWN_MS) as
        { created_at: number } | undefined;
      if (ownRecent) {
        return {
          ok: false,
          code: 'cooldown',
          retryAfterSeconds: Math.max(
            1,
            Math.ceil(
              (Number(ownRecent.created_at) + VOTE_COOLDOWN_MS - now) / 1000,
            ),
          ),
          message: `You already voted for ${server.name}.`,
        };
      }

      const ipForServer = db
        .prepare(
          'SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM votes WHERE server_id = ? AND ip_hash = ? AND created_at > ?',
        )
        .get(server.id, ipHash, now - DAY_MS) as {
        count: number;
        oldest: number | null;
      };
      if (
        Number(ipForServer.count) >= VOTE_IP_PER_SERVER_DAILY &&
        ipForServer.oldest !== null
      ) {
        return {
          ok: false,
          code: 'ip_limit',
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((Number(ipForServer.oldest) + DAY_MS - now) / 1000),
          ),
          message: `This connection has reached the vote limit for ${server.name}.`,
        };
      }

      const ipGlobal = db
        .prepare(
          'SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM votes WHERE ip_hash = ? AND created_at > ?',
        )
        .get(ipHash, now - HOUR_MS) as {
        count: number;
        oldest: number | null;
      };
      if (
        Number(ipGlobal.count) >= VOTE_IP_HOURLY &&
        ipGlobal.oldest !== null
      ) {
        return {
          ok: false,
          code: 'ip_rate',
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((Number(ipGlobal.oldest) + HOUR_MS - now) / 1000),
          ),
          message: 'Too many votes from this connection.',
        };
      }

      db.prepare(
        'INSERT INTO votes (server_id, voter_hash, ip_hash, created_at) VALUES (?, ?, ?, ?)',
      ).run(server.id, voter.voterHash, ipHash, now);
      db.prepare(
        'UPDATE servers SET votes = votes + 1, updated_at = ? WHERE id = ?',
      ).run(now, server.id);
      db.prepare(
        'INSERT INTO voter_totals (voter_hash, votes, updated_at) VALUES (?, 1, ?) ON CONFLICT(voter_hash) DO UPDATE SET votes = votes + 1, updated_at = excluded.updated_at',
      ).run(voter.voterHash, now);
      db.prepare(
        'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, 0, 0, 1) ON CONFLICT(server_id, day) DO UPDATE SET votes = votes + 1',
      ).run(server.id, utcDay(now));
      pruneTracking(db, now);

      const updated = db
        .prepare('SELECT votes FROM servers WHERE id = ?')
        .get(server.id) as { votes: number };
      const totals = db
        .prepare('SELECT votes FROM voter_totals WHERE voter_hash = ?')
        .get(voter.voterHash) as { votes: number };
      return {
        ok: true,
        votes: Number(updated.votes),
        myVotes: Number(totals.votes),
        votedAt: new Date(now).toISOString(),
      };
    });

    if (!outcome.ok) {
      c.header('Retry-After', String(outcome.retryAfterSeconds));
      return c.json(
        {
          error: `${outcome.message} Try again in ${formatWait(outcome.retryAfterSeconds)}.`,
          code: outcome.code,
          retryAfterSeconds: outcome.retryAfterSeconds,
        },
        429,
      );
    }

    return c.json({
      votes: outcome.votes,
      votedAt: outcome.votedAt,
      myVotes: outcome.myVotes,
    });
  });

  // Outbound link tracker. Only stored http(s) URLs are ever used as targets.
  app.get('/api/go/:id', (c) => {
    const server = findServer(c.req.param('id'));
    if (!server || server.hidden_at !== null) {
      return c.text('Listing not found.', 404);
    }
    const target = toHttpUrl(server.website);
    if (!target) return c.text('Listing link is not valid.', 404);

    const ipHash = security.getIpHash(c);
    const limit = security.rateLimit(`click:${ipHash}`, 240, HOUR_MS);
    if (limit.allowed) {
      const now = Date.now();
      db.prepare(
        'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, 0, 1, 0) ON CONFLICT(server_id, day) DO UPDATE SET clicks = clicks + 1',
      ).run(server.id, utcDay(now));
    }
    return c.redirect(target, 302);
  });

  /* ---------------------------------------------------------------- */
  /* Account auth                                                     */
  /* ---------------------------------------------------------------- */

  app.post('/api/auth/register', async (c) => {
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(`register:${ipHash}`, 5, HOUR_MS);
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many sign-up attempts.');
    }

    const body = await readJson(c, registerSchema);
    if (!body.ok) return body.response;
    const { email, password } = body.data;

    const localPart = email.split('@')[0] ?? '';
    if (
      localPart.length >= 4 &&
      password.toLowerCase().includes(localPart.toLowerCase())
    ) {
      return c.json(
        {
          error: 'Choose a password that does not include your email address.',
        },
        400,
      );
    }

    const emailLimit = security.rateLimit(
      `register-email:${security.emailFingerprint(email)}`,
      3,
      HOUR_MS,
    );
    if (!emailLimit.allowed) {
      return rateLimited(
        c,
        emailLimit,
        'Too many sign-up attempts for this email.',
      );
    }

    const passwordHash = await security.hashPassword(password);
    const now = Date.now();
    const userId = randomBytes(16).toString('hex');
    const confirmToken = newAuthToken();
    let created = false;

    withTransaction(db, () => {
      const existing = db
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(email);
      if (existing) return;
      db.prepare(
        'INSERT INTO users (id, email, password_hash, created_at, email_verified_at) VALUES (?, ?, ?, ?, NULL)',
      ).run(userId, email, passwordHash, now);
      storeAuthToken(userId, email, 'confirm', confirmToken, now);
      created = true;
    });

    if (!created) {
      return c.json(
        { error: 'An account with this email already exists. Try signing in.' },
        409,
      );
    }

    outbox.kick();
    return c.json(
      { user: { email, createdAt: new Date(now).toISOString() } },
      201,
    );
  });

  app.post('/api/auth/login', async (c) => {
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(
      `login-ip:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many sign-in attempts.');
    }

    const body = await readJson(c, loginSchema);
    if (!body.ok) return body.response;
    const { email, password } = body.data;

    const emailLimit = security.rateLimit(
      `login-email:${security.emailFingerprint(email)}`,
      10,
      15 * 60 * 1000,
    );
    if (!emailLimit.allowed) {
      return rateLimited(c, emailLimit, 'Too many sign-in attempts.');
    }

    const user = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email) as UserRow | undefined;
    const ok = await security.verifyPassword(
      user ? user.password_hash : null,
      password,
    );
    if (!user || !ok) {
      return c.json({ error: 'Email or password is incorrect.' }, 401);
    }
    if (user.email_verified_at === null) {
      return c.json(
        {
          error:
            'Confirm your email address before signing in. Request a new link if you need one.',
          code: 'email_unconfirmed',
        },
        403,
      );
    }

    issueSession(c, user.id, ipHash);
    return c.json({
      user: {
        email: user.email,
        createdAt: new Date(Number(user.created_at)).toISOString(),
      },
    });
  });

  app.post('/api/auth/logout', (c) => {
    const token = security.getSessionToken(c);
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(
        security.hashSessionToken(token),
      );
    }
    security.clearSessionCookie(c);
    return c.json({ ok: true });
  });

  app.post('/api/auth/confirm/resend', async (c) => {
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(
      `confirm-resend-ip:${ipHash}`,
      5,
      HOUR_MS,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many email requests.');
    }

    const body = await readJson(c, emailOnlySchema);
    if (!body.ok) return body.response;
    const { email } = body.data;

    const emailLimit = security.rateLimit(
      `confirm-resend-email:${security.emailFingerprint(email)}`,
      3,
      15 * 60 * 1000,
    );
    if (!emailLimit.allowed) {
      return rateLimited(c, emailLimit, 'Too many email requests.');
    }

    const user = db
      .prepare('SELECT id, email_verified_at FROM users WHERE email = ?')
      .get(email) as
      { id: string; email_verified_at: number | null } | undefined;
    if (user && user.email_verified_at === null) {
      // The outbox sends the link in the background, so reply time does not
      // show whether this email has an account.
      issueAuthToken(user.id, email, 'confirm');
    }
    return c.json(
      {
        ok: true,
        message:
          'If that account needs confirmation, a new link is on the way.',
      },
      202,
    );
  });

  app.post('/api/auth/confirm', async (c) => {
    const ipHash = security.getIpHash(c);
    const limit = security.rateLimit(`confirm:${ipHash}`, 20, 15 * 60 * 1000);
    if (!limit.allowed) {
      return rateLimited(c, limit, 'Too many confirmation attempts.');
    }

    const body = await readJson(c, confirmEmailSchema);
    if (!body.ok) return body.response;
    const { token } = body.data;
    const invalidMessage = 'This link is invalid or has expired.';
    const tokenHash = hashAuthToken(token);
    const now = Date.now();
    const outcome = withTransaction(
      db,
      (): { ok: true; row: AuthTokenRow } | { ok: false } => {
        const row = readAuthToken(tokenHash, 'confirm');
        if (!row || Number(row.expires_at) <= now) return { ok: false };
        db.prepare(
          'DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?',
        ).run(row.user_id, 'confirm');
        deleteOutboxForUser(db, row.user_id, 'confirm');
        db.prepare(
          'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?',
        ).run(now, row.user_id);
        return { ok: true, row };
      },
    );
    if (!outcome.ok) return c.json({ error: invalidMessage }, 400);

    issueSession(c, outcome.row.user_id, ipHash);
    return c.json({
      user: {
        email: outcome.row.email,
        createdAt: new Date(Number(outcome.row.created_at)).toISOString(),
      },
    });
  });

  app.post('/api/auth/password/forgot', async (c) => {
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(
      `reset-request-ip:${ipHash}`,
      5,
      HOUR_MS,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many reset requests.');
    }

    const body = await readJson(c, emailOnlySchema);
    if (!body.ok) return body.response;
    const { email } = body.data;

    const emailLimit = security.rateLimit(
      `reset-request-email:${security.emailFingerprint(email)}`,
      3,
      15 * 60 * 1000,
    );
    if (!emailLimit.allowed) {
      return rateLimited(c, emailLimit, 'Too many reset requests.');
    }

    const message =
      'If an account exists for that email, a reset link is on the way.';
    const user = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(email) as { id: string } | undefined;
    if (user) {
      issueAuthToken(user.id, email, 'reset');
    }
    return c.json({ ok: true, message }, 202);
  });

  app.post('/api/auth/password/reset', async (c) => {
    const ipHash = security.getIpHash(c);
    const limit = security.rateLimit(`reset:${ipHash}`, 20, 15 * 60 * 1000);
    if (!limit.allowed) {
      return rateLimited(c, limit, 'Too many password reset attempts.');
    }

    const body = await readJson(c, resetPasswordSchema);
    if (!body.ok) return body.response;
    const { token, password } = body.data;
    const invalidMessage =
      'This link is invalid or has expired. Request a new reset link.';
    const tokenHash = hashAuthToken(token);
    const now = Date.now();
    const existing = readAuthToken(tokenHash, 'reset');
    if (!existing || Number(existing.expires_at) <= now) {
      return c.json({ error: invalidMessage }, 400);
    }

    const localPart = existing.email.split('@')[0] ?? '';
    if (
      localPart.length >= 4 &&
      password.toLowerCase().includes(localPart.toLowerCase())
    ) {
      return c.json(
        {
          error: 'Choose a password that does not include your email address.',
        },
        400,
      );
    }

    const passwordHash = await security.hashPassword(password);
    const outcome = withTransaction(
      db,
      (): { email: string; userId: string; createdAt: number } | null => {
        const fresh = readAuthToken(tokenHash, 'reset');
        const current = Date.now();
        if (
          !fresh ||
          Number(fresh.expires_at) <= current ||
          fresh.user_id !== existing.user_id
        ) {
          return null;
        }
        db.prepare('DELETE FROM auth_tokens WHERE user_id = ?').run(
          fresh.user_id,
        );
        deleteOutboxForUser(db, fresh.user_id);
        db.prepare(
          'UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?',
        ).run(passwordHash, current, fresh.user_id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(fresh.user_id);
        return {
          email: fresh.email,
          userId: fresh.user_id,
          createdAt: Number(fresh.created_at),
        };
      },
    );
    if (!outcome) return c.json({ error: invalidMessage }, 400);

    issueSession(c, outcome.userId, ipHash);
    return c.json({
      user: {
        email: outcome.email,
        createdAt: new Date(outcome.createdAt).toISOString(),
      },
    });
  });

  /* ---------------------------------------------------------------- */
  /* Authenticated owner routes                                       */
  /* ---------------------------------------------------------------- */

  app.post('/api/servers', requireAuth, async (c) => {
    const user = c.get('user');
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(`listing:${ipHash}`, 10, HOUR_MS);
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many listing changes.');
    }
    const userLimit = security.rateLimit(
      `listing-user:${user.id}`,
      10,
      HOUR_MS,
    );
    if (!userLimit.allowed) {
      return rateLimited(c, userLimit, 'Too many listing changes.');
    }

    const body = await readJson(c, listingSchema);
    if (!body.ok) return body.response;
    const data = body.data;
    const website = toHttpUrl(data.website);
    if (!website) {
      return c.json(
        { error: 'Enter a web address, like https://example.com.' },
        400,
      );
    }

    const now = Date.now();
    const year = new Date(now).getUTCFullYear();
    let newId = '';
    let duplicate = false;

    withTransaction(db, () => {
      const existing = db
        .prepare('SELECT id FROM servers WHERE lower(website) = lower(?)')
        .get(website);
      if (existing) {
        duplicate = true;
        return;
      }

      const base = slugifyServer(data.name);
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const candidate = `${base}-${randomBytes(3).toString('hex')}`;
        const found = db
          .prepare('SELECT 1 AS found FROM servers WHERE id = ?')
          .get(candidate);
        if (!found) {
          newId = candidate;
          break;
        }
      }
      if (!newId) throw new Error('Could not allocate a listing id.');

      const maxOrder = db
        .prepare('SELECT COALESCE(MAX(sort_order), 0) AS value FROM servers')
        .get() as { value: number };
      db.prepare(
        `INSERT INTO servers (
          id, name, website, version, era, rates, description, tags,
          online, online_note, votes, since,
          listed_year, cover, sort_order, owner_user_id, is_seed,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        newId,
        data.name,
        website,
        data.version,
        data.era,
        data.rates ? data.rates : null,
        data.description,
        JSON.stringify(data.tags),
        String(year),
        year,
        coverForName(data.name),
        Number(maxOrder.value) + 1,
        user.id,
        now,
        now,
      );
    });

    if (duplicate) {
      return c.json(
        { error: 'A listing for this website already exists.' },
        409,
      );
    }

    const row = findServer(newId);
    if (!row) throw new Error('Listing was not created.');
    return c.json(rowToPublicServer(row), 201);
  });

  const account = new Hono<AppEnv>();
  account.use('*', requireAuth);

  function accountState(user: SessionUser): AccountState {
    const rows = db
      .prepare(
        'SELECT * FROM servers WHERE owner_user_id = ? ORDER BY sort_order ASC, created_at DESC',
      )
      .all(user.id) as unknown as ServerRow[];

    const savedRows = db
      .prepare(
        'SELECT kind, item_key FROM saved_items WHERE user_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(user.id) as unknown as SavedItemRow[];
    const projects = savedRows
      .filter((row) => row.kind === 'project' && PROJECT_KEYS.has(row.item_key))
      .map((row) => row.item_key);
    const resources = savedRows
      .filter(
        (row) => row.kind === 'resource' && RESOURCE_KEYS.has(row.item_key),
      )
      .map((row) => row.item_key);

    const progressRows = db
      .prepare('SELECT step_id FROM launch_progress WHERE user_id = ?')
      .all(user.id) as unknown as ProgressRow[];
    const completed = new Set(progressRows.map((row) => row.step_id));
    const progress = LAUNCH_STEPS.map((step) => step.id).filter((id) =>
      completed.has(id),
    );

    const submissionRows = db
      .prepare(
        'SELECT id, kind, target_key, payload, status, staff_note, created_at, reviewed_at FROM submissions WHERE user_id = ? ORDER BY created_at DESC, id DESC',
      )
      .all(user.id) as unknown as SubmissionRow[];
    const submissions = submissionRows.map(rowToAccountSubmission);

    return {
      user: {
        email: user.email,
        createdAt: new Date(Number(user.created_at)).toISOString(),
      },
      servers: rows.map(rowToAccountServer),
      saved: { projects, resources },
      progress,
      submissions,
      isAdmin: isAdminEmail(user.email, config),
    };
  }

  account.get('/state', (c) => c.json(accountState(c.get('user'))));

  account.post('/password', async (c) => {
    const user = c.get('user');
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(
      `password-change:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many password attempts.');
    }
    const userLimit = security.rateLimit(
      `password-change-user:${user.id}`,
      5,
      15 * 60 * 1000,
    );
    if (!userLimit.allowed) {
      return rateLimited(c, userLimit, 'Too many password attempts.');
    }

    const body = await readJson(c, changePasswordSchema);
    if (!body.ok) return body.response;
    const { currentPassword, newPassword } = body.data;

    const row = db
      .prepare('SELECT email, password_hash FROM users WHERE id = ?')
      .get(user.id) as { email: string; password_hash: string } | undefined;
    if (!row) return c.json({ error: 'Sign in to continue.' }, 401);
    if (!(await security.verifyPassword(row.password_hash, currentPassword))) {
      return c.json({ error: 'Current password is incorrect.' }, 400);
    }

    const localPart = row.email.split('@')[0] ?? '';
    if (
      localPart.length >= 4 &&
      newPassword.toLowerCase().includes(localPart.toLowerCase())
    ) {
      return c.json(
        {
          error: 'Choose a password that does not include your email address.',
        },
        400,
      );
    }

    const passwordHash = await security.hashPassword(newPassword);
    withTransaction(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
        passwordHash,
        user.id,
      );
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM auth_tokens WHERE user_id = ?').run(user.id);
      deleteOutboxForUser(db, user.id);
    });
    issueSession(c, user.id, ipHash);
    return c.json({ ok: true });
  });

  account.delete('/', async (c) => {
    const user = c.get('user');
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(
      `delete-account:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many account deletion attempts.');
    }
    const userLimit = security.rateLimit(
      `delete-account-user:${user.id}`,
      5,
      15 * 60 * 1000,
    );
    if (!userLimit.allowed) {
      return rateLimited(c, userLimit, 'Too many account deletion attempts.');
    }

    const body = await readJson(c, deleteAccountSchema);
    if (!body.ok) return body.response;

    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string } | undefined;
    if (!row) return c.json({ error: 'Sign in to continue.' }, 401);
    if (
      !(await security.verifyPassword(row.password_hash, body.data.password))
    ) {
      return c.json({ error: 'Password is incorrect.' }, 400);
    }

    withTransaction(db, () => {
      db.prepare(
        'DELETE FROM servers WHERE owner_user_id = ? AND is_seed = 0',
      ).run(user.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    });
    security.clearSessionCookie(c);
    return c.json({ ok: true });
  });

  account.post('/merge', async (c) => {
    const user = c.get('user');
    const body = await readJson(c, mergeAccountSchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    const projects = body.data.projects.filter((key) => PROJECT_KEYS.has(key));
    const resources = body.data.resources.filter((key) =>
      RESOURCE_KEYS.has(key),
    );
    const progress = body.data.progress.filter((id) => STEP_KEYS.has(id));

    withTransaction(db, () => {
      const insertSaved = db.prepare(
        'INSERT OR IGNORE INTO saved_items (user_id, kind, item_key, created_at) VALUES (?, ?, ?, ?)',
      );
      for (const key of projects) {
        insertSaved.run(user.id, 'project', key, now);
      }
      for (const key of resources) {
        insertSaved.run(user.id, 'resource', key, now);
      }
      const insertProgress = db.prepare(
        'INSERT OR IGNORE INTO launch_progress (user_id, step_id, completed_at) VALUES (?, ?, ?)',
      );
      for (const stepId of progress) {
        insertProgress.run(user.id, stepId, now);
      }
    });

    return c.json(accountState(user));
  });

  account.post('/submissions', async (c) => {
    const user = c.get('user');
    const ipHash = security.getIpHash(c);
    const ipLimit = security.rateLimit(`submission:${ipHash}`, 10, HOUR_MS);
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many submission attempts.');
    }
    const userLimit = security.rateLimit(
      `submission-user:${user.id}`,
      10,
      HOUR_MS,
    );
    if (!userLimit.allowed) {
      return rateLimited(c, userLimit, 'Too many submission attempts.');
    }

    const body = await readJson(c, submissionSchema);
    if (!body.ok) return body.response;
    const data = body.data;

    let targetKey: string;
    let payload: Record<string, unknown>;
    if (data.kind === 'project') {
      const normalized = normalizeGitHubRepo(data.repo);
      if (!normalized) {
        return c.json(
          {
            error: 'Enter a GitHub repository as owner/name or a GitHub URL.',
          },
          400,
        );
      }
      if (PROJECT_KEYS_LOWER.has(normalized.key)) {
        return c.json(
          { error: 'This project is already in the catalog.' },
          409,
        );
      }
      targetKey = normalized.key;
      payload = {
        name: data.name,
        repo: normalized.repo,
        category: data.category,
        summary: data.summary,
        ...(data.notes ? { notes: data.notes } : {}),
      };
    } else {
      const normalized = normalizeResourceUrl(data.url);
      if (!normalized) {
        return c.json(
          { error: 'Enter a web address, like https://example.com.' },
          400,
        );
      }
      if (RESOURCE_URL_KEYS.has(normalized.key)) {
        return c.json(
          { error: 'This resource is already in the catalog.' },
          409,
        );
      }
      targetKey = normalized.key;
      payload = {
        title: data.title,
        url: normalized.url,
        category: data.category,
        description: data.description,
        ...(data.notes ? { notes: data.notes } : {}),
      };
    }

    const id = randomBytes(12).toString('hex');
    const now = Date.now();
    let failure: string | null = null;
    withTransaction(db, () => {
      const pending = db
        .prepare(
          "SELECT COUNT(*) AS count FROM submissions WHERE user_id = ? AND status = 'pending'",
        )
        .get(user.id) as { count: number };
      if (Number(pending.count) >= SUBMISSION_PENDING_CAP) {
        failure = `You already have ${SUBMISSION_PENDING_CAP} suggestions waiting for review.`;
        return;
      }
      const duplicate = db
        .prepare(
          "SELECT id FROM submissions WHERE kind = ? AND target_key = ? AND status = 'pending'",
        )
        .get(data.kind, targetKey);
      if (duplicate) {
        failure = `A suggestion for this ${data.kind} is already waiting for review.`;
        return;
      }
      db.prepare(
        "INSERT INTO submissions (id, user_id, kind, target_key, payload, status, staff_note, created_at, reviewed_at, reviewed_by) VALUES (?, ?, ?, ?, ?, 'pending', NULL, ?, NULL, NULL)",
      ).run(id, user.id, data.kind, targetKey, JSON.stringify(payload), now);
    });

    if (failure) return c.json({ error: failure }, 409);
    const row = db
      .prepare(
        'SELECT id, kind, target_key, payload, status, staff_note, created_at, reviewed_at FROM submissions WHERE id = ?',
      )
      .get(id) as unknown as SubmissionRow | undefined;
    if (!row) throw new Error('Submission was not created.');
    return c.json(rowToAccountSubmission(row), 201);
  });

  account.put('/saved/:kind/:id', (c) => {
    const user = c.get('user');
    const kind = c.req.param('kind');
    if (kind !== 'project' && kind !== 'resource') {
      return c.json({ error: 'Choose project or resource.' }, 400);
    }
    const id = decodeRouteParam(c.req.param('id'));
    const valid =
      kind === 'project' ? PROJECT_KEYS.has(id) : RESOURCE_KEYS.has(id);
    if (!valid) {
      return c.json({ error: 'Unknown saved item.' }, 400);
    }
    db.prepare(
      'INSERT OR IGNORE INTO saved_items (user_id, kind, item_key, created_at) VALUES (?, ?, ?, ?)',
    ).run(user.id, kind, id, Date.now());
    return c.json(accountState(user));
  });

  account.delete('/saved/:kind/:id', (c) => {
    const user = c.get('user');
    const kind = c.req.param('kind');
    if (kind !== 'project' && kind !== 'resource') {
      return c.json({ error: 'Choose project or resource.' }, 400);
    }
    const id = decodeRouteParam(c.req.param('id'));
    const valid =
      kind === 'project' ? PROJECT_KEYS.has(id) : RESOURCE_KEYS.has(id);
    if (!valid) {
      return c.json({ error: 'Unknown saved item.' }, 400);
    }
    const existing = db
      .prepare(
        'SELECT 1 AS found FROM saved_items WHERE user_id = ? AND kind = ? AND item_key = ?',
      )
      .get(user.id, kind, id) as { found: number } | undefined;
    if (!existing) {
      return c.json({ error: 'That item is not saved.' }, 404);
    }
    db.prepare(
      'DELETE FROM saved_items WHERE user_id = ? AND kind = ? AND item_key = ?',
    ).run(user.id, kind, id);
    return c.json(accountState(user));
  });

  account.put('/progress/:stepId', (c) => {
    const user = c.get('user');
    const stepId = decodeRouteParam(c.req.param('stepId'));
    if (!STEP_KEYS.has(stepId)) {
      return c.json({ error: 'Unknown launch step.' }, 400);
    }
    db.prepare(
      'INSERT OR IGNORE INTO launch_progress (user_id, step_id, completed_at) VALUES (?, ?, ?)',
    ).run(user.id, stepId, Date.now());
    return c.json(accountState(user));
  });

  account.delete('/progress/:stepId', (c) => {
    const user = c.get('user');
    const stepId = decodeRouteParam(c.req.param('stepId'));
    if (!STEP_KEYS.has(stepId)) {
      return c.json({ error: 'Unknown launch step.' }, 400);
    }
    db.prepare(
      'DELETE FROM launch_progress WHERE user_id = ? AND step_id = ?',
    ).run(user.id, stepId);
    return c.json(accountState(user));
  });

  account.patch('/servers/:id', async (c) => {
    const user = c.get('user');
    const server = findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (Number(server.is_seed) === 1) {
      return c.json({ error: 'Seed listings are managed by staff.' }, 400);
    }
    if (server.owner_user_id !== user.id) {
      return c.json({ error: 'You do not have access to this listing.' }, 403);
    }

    const body = await readJson(c, listingSchema);
    if (!body.ok) return body.response;
    const data = body.data;
    const website = toHttpUrl(data.website);
    if (!website) {
      return c.json(
        { error: 'Enter a web address, like https://example.com.' },
        400,
      );
    }

    const now = Date.now();
    let duplicate = false;
    let missing = false;
    withTransaction(db, () => {
      const fresh = findServer(server.id);
      if (!fresh || fresh.owner_user_id !== user.id) {
        missing = true;
        return;
      }
      const existing = db
        .prepare(
          'SELECT id FROM servers WHERE lower(website) = lower(?) AND id <> ?',
        )
        .get(website, server.id);
      if (existing) {
        duplicate = true;
        return;
      }
      db.prepare(
        `UPDATE servers SET
          name = ?, website = ?, version = ?, era = ?, rates = ?,
          description = ?, tags = ?, cover = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        data.name,
        website,
        data.version,
        data.era,
        data.rates ? data.rates : null,
        data.description,
        JSON.stringify(data.tags),
        coverForName(data.name),
        now,
        server.id,
      );
    });

    if (missing) return c.json({ error: 'Listing not found.' }, 404);
    if (duplicate) {
      return c.json(
        { error: 'A listing for this website already exists.' },
        409,
      );
    }

    const updated = findServer(server.id);
    if (!updated) throw new Error('Listing was not updated.');
    return c.json(rowToPublicServer(updated));
  });

  account.get('/servers/:id/analytics', (c) => {
    const user = c.get('user');
    const requested = Number(c.req.query('days') ?? '30');
    if (requested !== 7 && requested !== 30 && requested !== 90) {
      return c.json({ error: 'Choose 7, 30 or 90 days.' }, 400);
    }
    const server = findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (server.owner_user_id !== user.id) {
      return c.json({ error: 'You do not have access to this listing.' }, 403);
    }

    const days = requested;
    const dayList = buildDayList(days, Date.now());
    const rows = db
      .prepare(
        'SELECT day, views, clicks, votes FROM daily_stats WHERE server_id = ? AND day >= ? AND day <= ?',
      )
      .all(server.id, dayList[0], dayList[dayList.length - 1]) as unknown as {
      day: string;
      views: number;
      clicks: number;
      votes: number;
    }[];
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const series: AnalyticsDay[] = dayList.map((day) => {
      const match = byDay.get(day);
      return {
        day,
        views: match ? Number(match.views) : 0,
        clicks: match ? Number(match.clicks) : 0,
        votes: match ? Number(match.votes) : 0,
      };
    });
    const totals = series.reduce(
      (sum, day) => ({
        views: sum.views + day.views,
        clicks: sum.clicks + day.clicks,
        votes: sum.votes + day.votes,
      }),
      { views: 0, clicks: 0, votes: 0 },
    );
    const response: AnalyticsResponse = {
      server: { id: server.id, name: server.name },
      days,
      totals: {
        ...totals,
        clickRate: totals.views > 0 ? totals.clicks / totals.views : 0,
      },
      series,
    };
    return c.json(response);
  });

  account.delete('/servers/:id', (c) => {
    const user = c.get('user');
    const server = findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (Number(server.is_seed) === 1) {
      return c.json({ error: 'Seed listings cannot be deleted.' }, 400);
    }
    if (server.owner_user_id !== user.id) {
      return c.json({ error: 'You do not have access to this listing.' }, 403);
    }
    db.prepare('DELETE FROM servers WHERE id = ?').run(server.id);
    return c.json({ ok: true });
  });

  const admin = new Hono<AppEnv>();
  admin.use('*', requireAdmin);

  admin.get('/submissions', (c) => {
    const status = c.req.query('status');
    if (
      status !== undefined &&
      status !== 'pending' &&
      status !== 'approved' &&
      status !== 'rejected'
    ) {
      return c.json({ error: 'Choose pending, approved or rejected.' }, 400);
    }
    const rows = (status
      ? db
          .prepare(
            `${MODERATION_SUBMISSION_SELECT} WHERE s.status = ? ORDER BY s.created_at DESC, s.id DESC`,
          )
          .all(status)
      : db
          .prepare(
            `${MODERATION_SUBMISSION_SELECT} ORDER BY s.created_at DESC, s.id DESC`,
          )
          .all()) as unknown as ModerationSubmissionRow[];
    return c.json({ submissions: rows.map(rowToModerationSubmission) });
  });

  admin.patch('/submissions/:id', async (c) => {
    const id = c.req.param('id');
    const existing = db
      .prepare('SELECT id FROM submissions WHERE id = ?')
      .get(id) as { id: string } | undefined;
    if (!existing) return c.json({ error: 'Suggestion not found.' }, 404);
    const body = await readJson(c, reviewSubmissionSchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    const note = body.data.staffNote ? body.data.staffNote : null;
    db.prepare(
      'UPDATE submissions SET status = ?, staff_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?',
    ).run(body.data.status, note, now, c.get('user').id, id);
    const row = db
      .prepare(`${MODERATION_SUBMISSION_SELECT} WHERE s.id = ?`)
      .get(id) as unknown as ModerationSubmissionRow | undefined;
    if (!row) throw new Error('Suggestion was not updated.');
    return c.json(rowToModerationSubmission(row));
  });

  admin.get('/servers', (c) => {
    const rows = db
      .prepare('SELECT * FROM servers ORDER BY sort_order ASC, created_at ASC')
      .all() as unknown as ServerRow[];
    return c.json({ servers: rows.map(rowToAccountServer) });
  });

  admin.patch('/servers/:id/visibility', async (c) => {
    const server = findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    const body = await readJson(c, visibilitySchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    db.prepare(
      'UPDATE servers SET hidden_at = ?, updated_at = ? WHERE id = ?',
    ).run(body.data.hidden ? now : null, now, server.id);
    const updated = findServer(server.id);
    if (!updated) throw new Error('Listing was not updated.');
    return c.json(rowToAccountServer(updated));
  });

  admin.delete('/servers/:id', (c) => {
    const server = findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (Number(server.is_seed) === 1) {
      return c.json(
        { error: 'Seed listings cannot be deleted. Hide them instead.' },
        400,
      );
    }
    db.prepare('DELETE FROM servers WHERE id = ?').run(server.id);
    return c.json({ ok: true });
  });

  app.route('/api/account', account);
  app.route('/api/admin', admin);

  /* ---------------------------------------------------------------- */
  /* Fallbacks and static SPA hosting in production                   */
  /* ---------------------------------------------------------------- */

  app.all('/api', (c) => c.json({ error: 'Not found.' }, 404));
  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

  if (config.serveFrontend) {
    const staticRoot = resolve(options.staticRoot ?? 'dist');
    const staticFiles = serveStatic({ root: staticRoot });
    const basePlaceholder = '__APP_BASE_URL__';

    function readTemplate(name: string): string | null {
      try {
        return readFileSync(join(staticRoot, name), 'utf8');
      } catch {
        return null;
      }
    }

    function withBaseUrl(content: string): string {
      return content.replaceAll(basePlaceholder, config.appBaseUrl);
    }

    function serveIndex(c: Context): Response {
      const content = readTemplate('index.html');
      if (content === null) {
        c.header('Cache-Control', 'no-store');
        return c.text('Not found.', 404);
      }
      return c.html(withBaseUrl(content));
    }

    // robots.txt and sitemap.xml carry the public origin from APP_BASE_URL.
    for (const [path, file, type] of [
      ['/robots.txt', 'robots.txt', 'text/plain; charset=utf-8'],
      ['/sitemap.xml', 'sitemap.xml', 'application/xml; charset=utf-8'],
    ] as const) {
      app.get(path, (c) => {
        const content = readTemplate(file);
        if (content === null) {
          c.header('Cache-Control', 'no-store');
          return c.text('Not found.', 404);
        }
        c.header('Cache-Control', 'no-cache');
        return c.body(withBaseUrl(content), 200, { 'Content-Type': type });
      });
    }

    // Hashed build files never change, so browsers can keep them for a year.
    app.get(
      '/assets/*',
      async (c, next) => {
        await next();
        c.header(
          'Cache-Control',
          c.res.status === 200
            ? 'public, max-age=31536000, immutable'
            : 'no-store',
        );
      },
      staticFiles,
      (c) => c.text('Not found.', 404),
    );
    app.get('/assets', (c) => {
      c.header('Cache-Control', 'no-store');
      return c.text('Not found.', 404);
    });

    // Root static files (for example favicon.svg) and index.html use no-cache
    // so browsers check for a new build. File-like paths must exist; only app
    // routes without a file extension fall back to index.html.
    app.get(
      '*',
      async (c, next) => {
        await next();
        c.header(
          'Cache-Control',
          c.res.status === 200 ? 'no-cache' : 'no-store',
        );
      },
      (c, next) => {
        const path = c.req.path;
        if (path === '/' || path === '/index.html') return serveIndex(c);
        return next();
      },
      staticFiles,
      (c, next) => {
        const path = c.req.path;
        const lastSegment = path.slice(path.lastIndexOf('/') + 1);
        if (lastSegment.includes('.')) return c.text('Not found.', 404);
        return next();
      },
      serveIndex,
    );
  } else {
    app.get('*', (c) =>
      c.text('MapleStack API. Run the Vite dev server for the app.', 404),
    );
  }

  app.onError((error, c) => {
    const requestId = c.get('requestId') || 'unknown';
    logError({
      msg: 'Request failed',
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: 500,
      error: error instanceof Error ? error.message : 'unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'Something went wrong. Try again.' }, 500);
  });

  outbox.kick();
  return { app, db, outbox };
}
