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
import type { AppEnv, SessionUser } from './app-env.ts';
import { isAdminEmail, type AppConfig } from './config-shared.ts';
import {
  isUniqueConstraintError,
  stmt,
  type AppDatabase,
  type DbStatement,
} from './database.ts';
import {
  pruneTracking,
  rowToAccountServer,
  rowToPublicServer,
  utcDay,
  type ServerRow,
  type UserRow,
} from './db-shared.ts';
import { createSecurity, type RateLimitResult } from './security.ts';
import {
  createProjectDiscovery,
  DiscoveryBusyError,
  rowToProjectCandidate,
  type DiscoveryOptions,
  type ProjectCandidateRow,
  type ProjectDiscovery,
} from './github-discovery.ts';
import {
  createProjectStatsRefresher,
  loadPublicProjectCatalog,
  type ProjectStatsRefresher,
  type StatsOptions,
} from './github-stats.ts';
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
  reviewProjectCandidateSchema,
  reviewSubmissionSchema,
  submissionSchema,
  visibilitySchema,
} from './validation.ts';
import { createMailer, type EmailMessage, type Mailer } from './email.ts';
import { logError, logInfo } from './log.ts';
import {
  createOutbox,
  deleteOutboxForUserStatements,
  enqueueOutboxStatement,
  type Outbox,
  type OutboxOptions,
} from './outbox.ts';
import { registerAssetFrontend, type AssetFetcher } from './worker-frontend.ts';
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
  outbox?: OutboxOptions;
  discovery?: DiscoveryOptions;
  stats?: StatsOptions;
  assetFetcher?: AssetFetcher;
  registerFrontend?: (app: Hono<AppEnv>, config: AppConfig) => void;
  onBackground?: (promise: Promise<unknown>) => void;
  kickOnStart?: boolean;
  kickOnRequest?: boolean;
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

function randomHex(byteLength: number): string {
  const data = crypto.getRandomValues(new Uint8Array(byteLength));
  return [...data].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function randomBase64Url(byteLength: number): string {
  const data = crypto.getRandomValues(new Uint8Array(byteLength));
  let binary = '';
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function newAuthToken(): string {
  return randomBase64Url(32);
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

export function createAppWithDatabase(
  config: AppConfig,
  db: AppDatabase,
  options: CreateAppOptions = {},
): {
  app: Hono<AppEnv>;
  outbox: Outbox;
  discovery: ProjectDiscovery;
  stats: ProjectStatsRefresher;
} {
  const security = createSecurity(config, db);
  const sendEmail = options.mailer ?? createMailer(config);

  const app = new Hono<AppEnv>();

  // One structured log line per request. The path has no query string or body,
  // so tokens, passwords and email bodies never appear here.
  app.use('*', async (c, next) => {
    const requestId = crypto.randomUUID();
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
        fontSrc: ["'self'", 'data:'],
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

  async function issueSession(
    c: Context,
    userId: string,
    ipHash: string,
  ): Promise<void> {
    const token = security.createSessionToken();
    const now = Date.now();
    await db.batch([
      stmt('DELETE FROM sessions WHERE expires_at <= ?', now),
      stmt(
        'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip_hash) VALUES (?, ?, ?, ?, ?)',
        await security.hashSessionToken(token),
        userId,
        now,
        now + config.sessionTtlMs,
        ipHash,
      ),
    ]);
    security.setSessionCookie(c, token);
  }

  function authTokenTtl(purpose: AuthTokenPurpose): number {
    return purpose === 'confirm' ? CONFIRM_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
  }

  async function storeAuthTokenStatements(
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
    token: string,
    now: number,
  ): Promise<DbStatement[]> {
    const expiresAt = now + authTokenTtl(purpose);
    return [
      stmt('DELETE FROM auth_tokens WHERE expires_at <= ?', now),
      // Only the newest link for a purpose stays valid, and older queued mail
      // for that purpose must not send an outdated link.
      stmt(
        'DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?',
        userId,
        purpose,
      ),
      ...deleteOutboxForUserStatements(userId, purpose),
      stmt(
        'INSERT INTO auth_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        await security.hashSessionToken(token),
        userId,
        purpose,
        now,
        expiresAt,
      ),
      enqueueOutboxStatement({
        userId,
        kind: purpose,
        recipient: email,
        token,
        now,
        expiresAt,
      }),
    ];
  }

  async function issueAuthToken(
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
  ): Promise<void> {
    const token = newAuthToken();
    const now = Date.now();
    await db.batch(
      await storeAuthTokenStatements(userId, email, purpose, token, now),
    );
    outbox.kick();
  }

  async function readAuthToken(
    tokenHash: string,
    purpose: AuthTokenPurpose,
  ): Promise<AuthTokenRow | undefined> {
    return db.get<AuthTokenRow>(
      'SELECT t.user_id, t.expires_at, u.email, u.created_at FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.purpose = ?',
      tokenHash,
      purpose,
    );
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
    onBackground: options.onBackground,
  });

  const discovery = createProjectDiscovery(db, {
    ...options.discovery,
    auto: options.discovery?.auto ?? config.isProduction,
    token: options.discovery?.token ?? config.githubToken,
    onBackground: options.discovery?.onBackground ?? options.onBackground,
  });

  const stats = createProjectStatsRefresher(db, {
    ...options.stats,
    auto: options.stats?.auto ?? config.isProduction,
    token: options.stats?.token ?? config.githubToken,
    onBackground: options.stats?.onBackground ?? options.onBackground,
  });

  if (options.kickOnRequest || discovery.auto || stats.auto) {
    app.use('/api/*', async (c, next) => {
      await next();
      if (c.req.path === '/api/health') return;
      if (options.kickOnRequest) outbox.kick();
      discovery.kick();
      stats.kick();
    });
  }

  async function readSessionUser(c: Context): Promise<SessionUser | null> {
    const token = security.getSessionToken(c);
    if (!token) return null;
    const tokenHash = await security.hashSessionToken(token);
    const row = await db.get<{
      id: string;
      email: string;
      created_at: number;
      expires_at: number;
    }>(
      'SELECT u.id, u.email, u.created_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
      tokenHash,
    );
    if (!row) return null;
    if (Number(row.expires_at) <= Date.now()) {
      await db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
      return null;
    }
    return { id: row.id, email: row.email, created_at: Number(row.created_at) };
  }

  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const user = await readSessionUser(c);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    c.set('user', user);
    await next();
  };

  const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
    const user = await readSessionUser(c);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    if (!isAdminEmail(user.email, config)) {
      return c.json({ error: 'You do not have access to this action.' }, 403);
    }
    const row = await db.get<{ email_verified_at: number | null }>(
      'SELECT email_verified_at FROM users WHERE id = ?',
      user.id,
    );
    if (!row) return c.json({ error: 'Sign in to continue.' }, 401);
    if (row.email_verified_at === null) {
      return c.json({ error: 'Confirm your email to continue.' }, 403);
    }
    c.set('user', user);
    await next();
  };

  async function findServer(id: string): Promise<ServerRow | undefined> {
    if (!id || id.length > 80) return undefined;
    return db.get<ServerRow>('SELECT * FROM servers WHERE id = ?', id);
  }

  async function loadProjectKeyMap(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const project of PROJECTS) {
      map.set(project.repo.toLowerCase(), project.repo);
    }
    const rows = await db.all<{ repo: string }>(
      "SELECT repo FROM project_candidates WHERE status = 'approved'",
    );
    for (const row of rows) {
      const key = row.repo.toLowerCase();
      if (!map.has(key)) map.set(key, row.repo);
    }
    return map;
  }

  async function resolveSavedItemKey(
    kind: string,
    id: string,
  ): Promise<string | null> {
    if (kind === 'project') {
      const projectMap = await loadProjectKeyMap();
      return projectMap.get(id.toLowerCase()) ?? null;
    }
    return RESOURCE_KEYS.has(id) ? id : null;
  }

  /* ---------------------------------------------------------------- */
  /* Health and public top list                                       */
  /* ---------------------------------------------------------------- */

  app.get('/api/health', async (c) => {
    try {
      await db.get('SELECT 1 AS ok');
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

  app.get('/api/projects', async (c) => {
    return c.json(await loadPublicProjectCatalog(db));
  });

  app.get('/api/toplist', async (c) => {
    const voter = await security.ensureVoter(c);
    const now = Date.now();
    const rows = await db.all<ServerRow>(
      'SELECT * FROM servers WHERE hidden_at IS NULL ORDER BY sort_order ASC, created_at ASC',
    );
    const servers = rows.map(rowToPublicServer);

    const recentVotes = await db.all<{
      server_id: string;
      last_vote: number;
    }>(
      'SELECT v.server_id, MAX(v.created_at) AS last_vote FROM votes v JOIN servers s ON s.id = v.server_id WHERE s.hidden_at IS NULL AND v.voter_hash = ? AND v.created_at > ? GROUP BY v.server_id',
      voter.voterHash,
      now - VOTE_COOLDOWN_MS,
    );
    const votedAt: Record<string, string> = {};
    for (const row of recentVotes) {
      votedAt[row.server_id] = new Date(Number(row.last_vote)).toISOString();
    }
    const totals = await db.get<{ votes: number }>(
      'SELECT votes FROM voter_totals WHERE voter_hash = ?',
      voter.voterHash,
    );

    return c.json({
      servers,
      votedAt,
      myVotes: totals ? Number(totals.votes) : 0,
      cooldownMs: VOTE_COOLDOWN_MS,
    });
  });

  // One deduplicated view per visitor, per listing, per UTC day.
  app.post('/api/toplist/view', async (c) => {
    const ipHash = await security.getIpHash(c);
    const limit = await security.rateLimit(`view:${ipHash}`, 120, HOUR_MS);
    if (!limit.allowed) return rateLimited(c, limit, 'Too many view events.');

    const voter = await security.ensureVoter(c);
    const now = Date.now();
    const day = utcDay(now);

    const rows = await db.all<{ id: string }>(
      'SELECT id FROM servers WHERE hidden_at IS NULL ORDER BY sort_order ASC',
    );
    const seenResults = await db.batch(
      rows.map((row) =>
        stmt(
          'INSERT OR IGNORE INTO view_seen (server_id, visitor_hash, day) VALUES (?, ?, ?)',
          row.id,
          voter.voterHash,
          day,
        ),
      ),
    );
    const statements: DbStatement[] = [];
    rows.forEach((row, index) => {
      if ((seenResults[index]?.changes ?? 0) > 0) {
        statements.push(
          stmt(
            'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, 1, 0, 0) ON CONFLICT(server_id, day) DO UPDATE SET views = views + 1',
            row.id,
            day,
          ),
        );
      }
    });
    if (statements.length > 0) await db.batch(statements);
    await pruneTracking(db, now);

    return c.json({ ok: true });
  });

  app.post('/api/servers/:id/vote', async (c) => {
    const ipHash = await security.getIpHash(c);
    const limit = await security.rateLimit(
      `vote:${ipHash}`,
      60,
      10 * 60 * 1000,
    );
    if (!limit.allowed) return rateLimited(c, limit, 'Too many vote attempts.');

    const server = await findServer(c.req.param('id'));
    if (!server || server.hidden_at !== null) {
      return c.json({ error: 'Listing not found.' }, 404);
    }
    const listing = server;

    const voter = await security.ensureVoter(c);
    const now = Date.now();

    async function voteFailure(): Promise<VoteOutcome | null> {
      const ownRecent = await db.get<{ created_at: number }>(
        'SELECT created_at FROM votes WHERE server_id = ? AND voter_hash = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1',
        listing.id,
        voter.voterHash,
        now - VOTE_COOLDOWN_MS,
      );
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
          message: `You already voted for ${listing.name}.`,
        };
      }

      const ipForServer = await db.get<{
        count: number;
        oldest: number | null;
      }>(
        'SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM votes WHERE server_id = ? AND ip_hash = ? AND created_at > ?',
        listing.id,
        ipHash,
        now - DAY_MS,
      );
      if (
        Number(ipForServer?.count ?? 0) >= VOTE_IP_PER_SERVER_DAILY &&
        ipForServer?.oldest !== null &&
        ipForServer?.oldest !== undefined
      ) {
        return {
          ok: false,
          code: 'ip_limit',
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((Number(ipForServer.oldest) + DAY_MS - now) / 1000),
          ),
          message: `This connection has reached the vote limit for ${listing.name}.`,
        };
      }

      const ipGlobal = await db.get<{
        count: number;
        oldest: number | null;
      }>(
        'SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM votes WHERE ip_hash = ? AND created_at > ?',
        ipHash,
        now - HOUR_MS,
      );
      if (
        Number(ipGlobal?.count ?? 0) >= VOTE_IP_HOURLY &&
        ipGlobal?.oldest !== null &&
        ipGlobal?.oldest !== undefined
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
      return null;
    }

    let outcome: VoteOutcome;
    const knownFailure = await voteFailure();
    if (knownFailure) {
      outcome = knownFailure;
    } else {
      const [insertVote] = await db.batch([
        stmt(
          `INSERT INTO votes (server_id, voter_hash, ip_hash, created_at)
           SELECT ?, ?, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM votes
             WHERE server_id = ? AND voter_hash = ? AND created_at > ?
           )
           AND (
             SELECT COUNT(*) FROM votes
             WHERE server_id = ? AND ip_hash = ? AND created_at > ?
           ) < ?
           AND (
             SELECT COUNT(*) FROM votes
             WHERE ip_hash = ? AND created_at > ?
           ) < ?`,
          listing.id,
          voter.voterHash,
          ipHash,
          now,
          listing.id,
          voter.voterHash,
          now - VOTE_COOLDOWN_MS,
          listing.id,
          ipHash,
          now - DAY_MS,
          VOTE_IP_PER_SERVER_DAILY,
          ipHash,
          now - HOUR_MS,
          VOTE_IP_HOURLY,
        ),
      ]);
      if ((insertVote?.changes ?? 0) === 0) {
        outcome = (await voteFailure()) ?? {
          ok: false,
          code: 'cooldown',
          retryAfterSeconds: 1,
          message: `You already voted for ${listing.name}.`,
        };
      } else {
        await db.batch([
          stmt(
            'UPDATE servers SET votes = votes + 1, updated_at = ? WHERE id = ?',
            now,
            listing.id,
          ),
          stmt(
            'INSERT INTO voter_totals (voter_hash, votes, updated_at) VALUES (?, 1, ?) ON CONFLICT(voter_hash) DO UPDATE SET votes = votes + 1, updated_at = excluded.updated_at',
            voter.voterHash,
            now,
          ),
          stmt(
            'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, 0, 0, 1) ON CONFLICT(server_id, day) DO UPDATE SET votes = votes + 1',
            listing.id,
            utcDay(now),
          ),
          stmt(
            'DELETE FROM votes WHERE created_at < ?',
            now - 48 * 60 * 60 * 1000,
          ),
          stmt(
            'DELETE FROM view_seen WHERE day < ?',
            utcDay(now - 48 * 60 * 60 * 1000),
          ),
        ]);
        const updated = await db.get<{ votes: number }>(
          'SELECT votes FROM servers WHERE id = ?',
          listing.id,
        );
        const totals = await db.get<{ votes: number }>(
          'SELECT votes FROM voter_totals WHERE voter_hash = ?',
          voter.voterHash,
        );
        outcome = {
          ok: true,
          votes: Number(updated?.votes ?? 0),
          myVotes: Number(totals?.votes ?? 0),
          votedAt: new Date(now).toISOString(),
        };
      }
    }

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
  app.get('/api/go/:id', async (c) => {
    const server = await findServer(c.req.param('id'));
    if (!server || server.hidden_at !== null) {
      return c.text('Listing not found.', 404);
    }
    const target = toHttpUrl(server.website);
    if (!target) return c.text('Listing link is not valid.', 404);

    const ipHash = await security.getIpHash(c);
    const limit = await security.rateLimit(`click:${ipHash}`, 240, HOUR_MS);
    if (limit.allowed) {
      const now = Date.now();
      await db.run(
        'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, 0, 1, 0) ON CONFLICT(server_id, day) DO UPDATE SET clicks = clicks + 1',
        server.id,
        utcDay(now),
      );
    }
    return c.redirect(target, 302);
  });

  /* ---------------------------------------------------------------- */
  /* Account auth                                                     */
  /* ---------------------------------------------------------------- */

  app.post('/api/auth/register', async (c) => {
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(`register:${ipHash}`, 5, HOUR_MS);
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

    const emailLimit = await security.rateLimit(
      `register-email:${await security.emailFingerprint(email)}`,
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
    const userId = randomHex(16);
    const confirmToken = newAuthToken();
    const existing = await db.get<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      email,
    );
    if (existing) {
      return c.json(
        { error: 'An account with this email already exists. Try signing in.' },
        409,
      );
    }

    try {
      await db.batch([
        stmt(
          'INSERT INTO users (id, email, password_hash, created_at, email_verified_at) VALUES (?, ?, ?, ?, NULL)',
          userId,
          email,
          passwordHash,
          now,
        ),
        ...(await storeAuthTokenStatements(
          userId,
          email,
          'confirm',
          confirmToken,
          now,
        )),
      ]);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return c.json(
          {
            error: 'An account with this email already exists. Try signing in.',
          },
          409,
        );
      }
      throw error;
    }

    outbox.kick();
    return c.json(
      { user: { email, createdAt: new Date(now).toISOString() } },
      201,
    );
  });

  app.post('/api/auth/login', async (c) => {
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(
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

    const emailLimit = await security.rateLimit(
      `login-email:${await security.emailFingerprint(email)}`,
      10,
      15 * 60 * 1000,
    );
    if (!emailLimit.allowed) {
      return rateLimited(c, emailLimit, 'Too many sign-in attempts.');
    }

    const user = await db.get<UserRow>(
      'SELECT * FROM users WHERE email = ?',
      email,
    );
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

    await issueSession(c, user.id, ipHash);
    return c.json({
      user: {
        email: user.email,
        createdAt: new Date(Number(user.created_at)).toISOString(),
      },
    });
  });

  app.post('/api/auth/logout', async (c) => {
    const token = security.getSessionToken(c);
    if (token) {
      await db.run(
        'DELETE FROM sessions WHERE token_hash = ?',
        await security.hashSessionToken(token),
      );
    }
    security.clearSessionCookie(c);
    return c.json({ ok: true });
  });

  app.post('/api/auth/confirm/resend', async (c) => {
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(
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

    const emailLimit = await security.rateLimit(
      `confirm-resend-email:${await security.emailFingerprint(email)}`,
      3,
      15 * 60 * 1000,
    );
    if (!emailLimit.allowed) {
      return rateLimited(c, emailLimit, 'Too many email requests.');
    }

    const user = await db.get<{ id: string; email_verified_at: number | null }>(
      'SELECT id, email_verified_at FROM users WHERE email = ?',
      email,
    );
    if (user && user.email_verified_at === null) {
      // The outbox sends the link in the background, so reply time does not
      // show whether this email has an account.
      await issueAuthToken(user.id, email, 'confirm');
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
    const ipHash = await security.getIpHash(c);
    const limit = await security.rateLimit(
      `confirm:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!limit.allowed) {
      return rateLimited(c, limit, 'Too many confirmation attempts.');
    }

    const body = await readJson(c, confirmEmailSchema);
    if (!body.ok) return body.response;
    const { token } = body.data;
    const invalidMessage = 'This link is invalid or has expired.';
    const tokenHash = await security.hashSessionToken(token);
    const now = Date.now();
    const row = await readAuthToken(tokenHash, 'confirm');
    if (!row || Number(row.expires_at) <= now) {
      return c.json({ error: invalidMessage }, 400);
    }
    const results = await db.batch([
      stmt(
        "DELETE FROM email_outbox WHERE kind = 'confirm' AND user_id IN (SELECT user_id FROM auth_tokens WHERE token_hash = ? AND purpose = 'confirm' AND expires_at > ?)",
        tokenHash,
        now,
      ),
      stmt(
        'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id IN (SELECT user_id FROM auth_tokens WHERE token_hash = ? AND purpose = ? AND expires_at > ?)',
        now,
        tokenHash,
        'confirm',
        now,
      ),
      stmt(
        'DELETE FROM auth_tokens WHERE token_hash = ? AND purpose = ? AND expires_at > ?',
        tokenHash,
        'confirm',
        now,
      ),
    ]);
    if ((results[2]?.changes ?? 0) !== 1) {
      return c.json({ error: invalidMessage }, 400);
    }

    await issueSession(c, row.user_id, ipHash);
    return c.json({
      user: {
        email: row.email,
        createdAt: new Date(Number(row.created_at)).toISOString(),
      },
    });
  });

  app.post('/api/auth/password/forgot', async (c) => {
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(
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

    const emailLimit = await security.rateLimit(
      `reset-request-email:${await security.emailFingerprint(email)}`,
      3,
      15 * 60 * 1000,
    );
    if (!emailLimit.allowed) {
      return rateLimited(c, emailLimit, 'Too many reset requests.');
    }

    const message =
      'If an account exists for that email, a reset link is on the way.';
    const user = await db.get<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      email,
    );
    if (user) {
      await issueAuthToken(user.id, email, 'reset');
    }
    return c.json({ ok: true, message }, 202);
  });

  app.post('/api/auth/password/reset', async (c) => {
    const ipHash = await security.getIpHash(c);
    const limit = await security.rateLimit(
      `reset:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!limit.allowed) {
      return rateLimited(c, limit, 'Too many password reset attempts.');
    }

    const body = await readJson(c, resetPasswordSchema);
    if (!body.ok) return body.response;
    const { token, password } = body.data;
    const invalidMessage =
      'This link is invalid or has expired. Request a new reset link.';
    const tokenHash = await security.hashSessionToken(token);
    const now = Date.now();
    const existing = await readAuthToken(tokenHash, 'reset');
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
    const current = Date.now();
    const results = await db.batch([
      stmt(
        `UPDATE users
         SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?)
         WHERE id = ?
           AND EXISTS (
             SELECT 1 FROM auth_tokens
             WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ? AND user_id = ?
           )`,
        passwordHash,
        current,
        existing.user_id,
        tokenHash,
        current,
        existing.user_id,
      ),
      stmt(
        `DELETE FROM email_outbox
         WHERE user_id = ?
           AND EXISTS (
             SELECT 1 FROM auth_tokens
             WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ? AND user_id = ?
           )`,
        existing.user_id,
        tokenHash,
        current,
        existing.user_id,
      ),
      stmt(
        `DELETE FROM sessions
         WHERE user_id = ?
           AND EXISTS (
             SELECT 1 FROM auth_tokens
             WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ? AND user_id = ?
           )`,
        existing.user_id,
        tokenHash,
        current,
        existing.user_id,
      ),
      stmt(
        `DELETE FROM auth_tokens
         WHERE user_id = ?
           AND EXISTS (
             SELECT 1 FROM auth_tokens
             WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ? AND user_id = ?
           )`,
        existing.user_id,
        tokenHash,
        current,
        existing.user_id,
      ),
    ]);
    if ((results[0]?.changes ?? 0) === 0) {
      return c.json({ error: invalidMessage }, 400);
    }

    await issueSession(c, existing.user_id, ipHash);
    return c.json({
      user: {
        email: existing.email,
        createdAt: new Date(Number(existing.created_at)).toISOString(),
      },
    });
  });

  /* ---------------------------------------------------------------- */
  /* Authenticated owner routes                                       */
  /* ---------------------------------------------------------------- */

  app.post('/api/servers', requireAuth, async (c) => {
    const user = c.get('user');
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(`listing:${ipHash}`, 10, HOUR_MS);
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many listing changes.');
    }
    const userLimit = await security.rateLimit(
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
    const base = slugifyServer(data.name);
    let newId = '';

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const candidate = `${base}-${randomHex(3)}`;
      try {
        const result = await db.run(
          `INSERT INTO servers (
            id, name, website, version, era, rates, description, tags,
            online, online_note, votes, since,
            listed_year, cover, sort_order, owner_user_id, is_seed,
            created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, ?,
            COALESCE((SELECT MAX(sort_order) FROM servers), 0) + 1,
            ?, 0, ?, ?
          WHERE NOT EXISTS (
            SELECT 1 FROM servers WHERE lower(website) = lower(?)
          )`,
          candidate,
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
          user.id,
          now,
          now,
          website,
        );
        if (result.changes > 0) {
          newId = candidate;
          break;
        }
        return c.json(
          { error: 'A listing for this website already exists.' },
          409,
        );
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        const existing = await db.get<{ id: string }>(
          'SELECT id FROM servers WHERE lower(website) = lower(?)',
          website,
        );
        if (existing) {
          return c.json(
            { error: 'A listing for this website already exists.' },
            409,
          );
        }
      }
    }
    if (!newId) throw new Error('Could not allocate a listing id.');

    const row = await findServer(newId);
    if (!row) throw new Error('Listing was not created.');
    return c.json(rowToPublicServer(row), 201);
  });

  const account = new Hono<AppEnv>();
  account.use('*', requireAuth);

  async function accountState(user: SessionUser): Promise<AccountState> {
    const rows = await db.all<ServerRow>(
      'SELECT * FROM servers WHERE owner_user_id = ? ORDER BY sort_order ASC, created_at DESC',
      user.id,
    );

    const savedRows = await db.all<SavedItemRow>(
      'SELECT kind, item_key FROM saved_items WHERE user_id = ? ORDER BY created_at ASC, rowid ASC',
      user.id,
    );
    let projectMap: Map<string, string> | null = null;
    const projects: string[] = [];
    for (const row of savedRows) {
      if (row.kind !== 'project') continue;
      projectMap ??= await loadProjectKeyMap();
      const canonical = projectMap.get(row.item_key.toLowerCase());
      if (canonical && !projects.includes(canonical)) projects.push(canonical);
    }
    const resources = savedRows
      .filter(
        (row) => row.kind === 'resource' && RESOURCE_KEYS.has(row.item_key),
      )
      .map((row) => row.item_key);

    const progressRows = await db.all<ProgressRow>(
      'SELECT step_id FROM launch_progress WHERE user_id = ?',
      user.id,
    );
    const completed = new Set(progressRows.map((row) => row.step_id));
    const progress = LAUNCH_STEPS.map((step) => step.id).filter((id) =>
      completed.has(id),
    );

    const submissionRows = await db.all<SubmissionRow>(
      'SELECT id, kind, target_key, payload, status, staff_note, created_at, reviewed_at FROM submissions WHERE user_id = ? ORDER BY created_at DESC, id DESC',
      user.id,
    );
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

  account.get('/state', async (c) => c.json(await accountState(c.get('user'))));

  account.post('/password', async (c) => {
    const user = c.get('user');
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(
      `password-change:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many password attempts.');
    }
    const userLimit = await security.rateLimit(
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

    const row = await db.get<{ email: string; password_hash: string }>(
      'SELECT email, password_hash FROM users WHERE id = ?',
      user.id,
    );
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
    await db.batch([
      stmt(
        'UPDATE users SET password_hash = ? WHERE id = ?',
        passwordHash,
        user.id,
      ),
      stmt('DELETE FROM sessions WHERE user_id = ?', user.id),
      stmt('DELETE FROM auth_tokens WHERE user_id = ?', user.id),
      ...deleteOutboxForUserStatements(user.id),
    ]);
    await issueSession(c, user.id, ipHash);
    return c.json({ ok: true });
  });

  account.delete('/', async (c) => {
    const user = c.get('user');
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(
      `delete-account:${ipHash}`,
      20,
      15 * 60 * 1000,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many account deletion attempts.');
    }
    const userLimit = await security.rateLimit(
      `delete-account-user:${user.id}`,
      5,
      15 * 60 * 1000,
    );
    if (!userLimit.allowed) {
      return rateLimited(c, userLimit, 'Too many account deletion attempts.');
    }

    const body = await readJson(c, deleteAccountSchema);
    if (!body.ok) return body.response;

    const row = await db.get<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      user.id,
    );
    if (!row) return c.json({ error: 'Sign in to continue.' }, 401);
    if (
      !(await security.verifyPassword(row.password_hash, body.data.password))
    ) {
      return c.json({ error: 'Password is incorrect.' }, 400);
    }

    await db.batch([
      stmt(
        'DELETE FROM servers WHERE owner_user_id = ? AND is_seed = 0',
        user.id,
      ),
      stmt('DELETE FROM users WHERE id = ?', user.id),
    ]);
    security.clearSessionCookie(c);
    return c.json({ ok: true });
  });

  account.post('/merge', async (c) => {
    const user = c.get('user');
    const body = await readJson(c, mergeAccountSchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    const projectMap = await loadProjectKeyMap();
    const projects = [
      ...new Set(
        body.data.projects
          .map((key) => projectMap.get(key.toLowerCase()))
          .filter((key): key is string => Boolean(key)),
      ),
    ];
    const resources = body.data.resources.filter((key) =>
      RESOURCE_KEYS.has(key),
    );
    const progress = body.data.progress.filter((id) => STEP_KEYS.has(id));

    const statements: DbStatement[] = [];
    for (const key of projects) {
      statements.push(
        stmt(
          'INSERT OR IGNORE INTO saved_items (user_id, kind, item_key, created_at) VALUES (?, ?, ?, ?)',
          user.id,
          'project',
          key,
          now,
        ),
      );
    }
    for (const key of resources) {
      statements.push(
        stmt(
          'INSERT OR IGNORE INTO saved_items (user_id, kind, item_key, created_at) VALUES (?, ?, ?, ?)',
          user.id,
          'resource',
          key,
          now,
        ),
      );
    }
    for (const stepId of progress) {
      statements.push(
        stmt(
          'INSERT OR IGNORE INTO launch_progress (user_id, step_id, completed_at) VALUES (?, ?, ?)',
          user.id,
          stepId,
          now,
        ),
      );
    }
    if (statements.length > 0) await db.batch(statements);

    return c.json(await accountState(user));
  });

  account.post('/submissions', async (c) => {
    const user = c.get('user');
    const ipHash = await security.getIpHash(c);
    const ipLimit = await security.rateLimit(
      `submission:${ipHash}`,
      10,
      HOUR_MS,
    );
    if (!ipLimit.allowed) {
      return rateLimited(c, ipLimit, 'Too many submission attempts.');
    }
    const userLimit = await security.rateLimit(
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
      const projectMap = await loadProjectKeyMap();
      if (projectMap.has(normalized.key)) {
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

    const id = randomHex(12);
    const now = Date.now();
    let inserted = 0;
    try {
      const result = await db.run(
        `INSERT INTO submissions (
          id, user_id, kind, target_key, payload, status, staff_note,
          created_at, reviewed_at, reviewed_by
        )
        SELECT ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL, NULL
        WHERE (
          SELECT COUNT(*) FROM submissions
          WHERE user_id = ? AND status = 'pending'
        ) < ?
        AND NOT EXISTS (
          SELECT 1 FROM submissions
          WHERE kind = ? AND target_key = ? AND status = 'pending'
        )`,
        id,
        user.id,
        data.kind,
        targetKey,
        JSON.stringify(payload),
        now,
        user.id,
        SUBMISSION_PENDING_CAP,
        data.kind,
        targetKey,
      );
      inserted = result.changes;
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
    }

    if (inserted === 0) {
      const pending = await db.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM submissions WHERE user_id = ? AND status = 'pending'",
        user.id,
      );
      if (Number(pending?.count ?? 0) >= SUBMISSION_PENDING_CAP) {
        return c.json(
          {
            error: `You already have ${SUBMISSION_PENDING_CAP} suggestions waiting for review.`,
          },
          409,
        );
      }
      return c.json(
        {
          error: `A suggestion for this ${data.kind} is already waiting for review.`,
        },
        409,
      );
    }
    const row = await db.get<SubmissionRow>(
      'SELECT id, kind, target_key, payload, status, staff_note, created_at, reviewed_at FROM submissions WHERE id = ?',
      id,
    );
    if (!row) throw new Error('Submission was not created.');
    return c.json(rowToAccountSubmission(row), 201);
  });

  account.put('/saved/:kind/:id', async (c) => {
    const user = c.get('user');
    const kind = c.req.param('kind');
    if (kind !== 'project' && kind !== 'resource') {
      return c.json({ error: 'Choose project or resource.' }, 400);
    }
    const itemKey = await resolveSavedItemKey(
      kind,
      decodeRouteParam(c.req.param('id')),
    );
    if (!itemKey) {
      return c.json({ error: 'Unknown saved item.' }, 400);
    }
    await db.run(
      'INSERT OR IGNORE INTO saved_items (user_id, kind, item_key, created_at) VALUES (?, ?, ?, ?)',
      user.id,
      kind,
      itemKey,
      Date.now(),
    );
    return c.json(await accountState(user));
  });

  account.delete('/saved/:kind/:id', async (c) => {
    const user = c.get('user');
    const kind = c.req.param('kind');
    if (kind !== 'project' && kind !== 'resource') {
      return c.json({ error: 'Choose project or resource.' }, 400);
    }
    const itemKey = await resolveSavedItemKey(
      kind,
      decodeRouteParam(c.req.param('id')),
    );
    if (!itemKey) {
      return c.json({ error: 'Unknown saved item.' }, 400);
    }
    const existing = await db.get<{ found: number }>(
      'SELECT 1 AS found FROM saved_items WHERE user_id = ? AND kind = ? AND item_key = ?',
      user.id,
      kind,
      itemKey,
    );
    if (!existing) {
      return c.json({ error: 'That item is not saved.' }, 404);
    }
    await db.run(
      'DELETE FROM saved_items WHERE user_id = ? AND kind = ? AND item_key = ?',
      user.id,
      kind,
      itemKey,
    );
    return c.json(await accountState(user));
  });

  account.put('/progress/:stepId', async (c) => {
    const user = c.get('user');
    const stepId = decodeRouteParam(c.req.param('stepId'));
    if (!STEP_KEYS.has(stepId)) {
      return c.json({ error: 'Unknown launch step.' }, 400);
    }
    await db.run(
      'INSERT OR IGNORE INTO launch_progress (user_id, step_id, completed_at) VALUES (?, ?, ?)',
      user.id,
      stepId,
      Date.now(),
    );
    return c.json(await accountState(user));
  });

  account.delete('/progress/:stepId', async (c) => {
    const user = c.get('user');
    const stepId = decodeRouteParam(c.req.param('stepId'));
    if (!STEP_KEYS.has(stepId)) {
      return c.json({ error: 'Unknown launch step.' }, 400);
    }
    await db.run(
      'DELETE FROM launch_progress WHERE user_id = ? AND step_id = ?',
      user.id,
      stepId,
    );
    return c.json(await accountState(user));
  });

  account.patch('/servers/:id', async (c) => {
    const user = c.get('user');
    const server = await findServer(c.req.param('id'));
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
    const result = await db.run(
      `UPDATE servers SET
        name = ?, website = ?, version = ?, era = ?, rates = ?,
        description = ?, tags = ?, cover = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ? AND is_seed = 0
         AND NOT EXISTS (
           SELECT 1 FROM servers
           WHERE lower(website) = lower(?) AND id <> ?
         )`,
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
      user.id,
      website,
      server.id,
    );

    if (result.changes === 0) {
      const fresh = await findServer(server.id);
      if (!fresh || fresh.owner_user_id !== user.id) {
        return c.json({ error: 'Listing not found.' }, 404);
      }
      const existing = await db.get<{ id: string }>(
        'SELECT id FROM servers WHERE lower(website) = lower(?) AND id <> ?',
        website,
        server.id,
      );
      if (existing) {
        return c.json(
          { error: 'A listing for this website already exists.' },
          409,
        );
      }
      throw new Error('Listing was not updated.');
    }

    const updated = await findServer(server.id);
    if (!updated) throw new Error('Listing was not updated.');
    return c.json(rowToPublicServer(updated));
  });

  account.get('/servers/:id/analytics', async (c) => {
    const user = c.get('user');
    const requested = Number(c.req.query('days') ?? '30');
    if (requested !== 7 && requested !== 30 && requested !== 90) {
      return c.json({ error: 'Choose 7, 30 or 90 days.' }, 400);
    }
    const server = await findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (server.owner_user_id !== user.id) {
      return c.json({ error: 'You do not have access to this listing.' }, 403);
    }

    const days = requested;
    const dayList = buildDayList(days, Date.now());
    const rows = await db.all<{
      day: string;
      views: number;
      clicks: number;
      votes: number;
    }>(
      'SELECT day, views, clicks, votes FROM daily_stats WHERE server_id = ? AND day >= ? AND day <= ?',
      server.id,
      dayList[0],
      dayList[dayList.length - 1],
    );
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

  account.delete('/servers/:id', async (c) => {
    const user = c.get('user');
    const server = await findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (Number(server.is_seed) === 1) {
      return c.json({ error: 'Seed listings cannot be deleted.' }, 400);
    }
    if (server.owner_user_id !== user.id) {
      return c.json({ error: 'You do not have access to this listing.' }, 403);
    }
    await db.run('DELETE FROM servers WHERE id = ?', server.id);
    return c.json({ ok: true });
  });

  const admin = new Hono<AppEnv>();
  admin.use('*', requireAdmin);

  admin.get('/submissions', async (c) => {
    const status = c.req.query('status');
    if (
      status !== undefined &&
      status !== 'pending' &&
      status !== 'approved' &&
      status !== 'rejected'
    ) {
      return c.json({ error: 'Choose pending, approved or rejected.' }, 400);
    }
    const rows = status
      ? await db.all<ModerationSubmissionRow>(
          `${MODERATION_SUBMISSION_SELECT} WHERE s.status = ? ORDER BY s.created_at DESC, s.id DESC`,
          status,
        )
      : await db.all<ModerationSubmissionRow>(
          `${MODERATION_SUBMISSION_SELECT} ORDER BY s.created_at DESC, s.id DESC`,
        );
    return c.json({ submissions: rows.map(rowToModerationSubmission) });
  });

  admin.patch('/submissions/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await db.get<{ id: string }>(
      'SELECT id FROM submissions WHERE id = ?',
      id,
    );
    if (!existing) return c.json({ error: 'Suggestion not found.' }, 404);
    const body = await readJson(c, reviewSubmissionSchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    const note = body.data.staffNote ? body.data.staffNote : null;
    await db.run(
      'UPDATE submissions SET status = ?, staff_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?',
      body.data.status,
      note,
      now,
      c.get('user').id,
      id,
    );
    const row = await db.get<ModerationSubmissionRow>(
      `${MODERATION_SUBMISSION_SELECT} WHERE s.id = ?`,
      id,
    );
    if (!row) throw new Error('Suggestion was not updated.');
    return c.json(rowToModerationSubmission(row));
  });

  admin.get('/project-candidates', async (c) => {
    const status = c.req.query('status');
    if (
      status !== undefined &&
      status !== 'pending' &&
      status !== 'approved' &&
      status !== 'rejected'
    ) {
      return c.json({ error: 'Choose pending, approved or rejected.' }, 400);
    }
    const countRows = await db.all<{ status: string; count: number }>(
      'SELECT status, COUNT(*) AS count FROM project_candidates GROUP BY status',
    );
    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const row of countRows) {
      if (
        row.status === 'pending' ||
        row.status === 'approved' ||
        row.status === 'rejected'
      ) {
        counts[row.status] = Number(row.count);
      }
    }
    const rows = status
      ? await db.all<ProjectCandidateRow>(
          'SELECT * FROM project_candidates WHERE status = ? ORDER BY discovered_at DESC, id DESC',
          status,
        )
      : await db.all<ProjectCandidateRow>(
          'SELECT * FROM project_candidates ORDER BY discovered_at DESC, id DESC',
        );
    const [scan, statsRefresh] = await Promise.all([
      discovery.getLastScan(),
      stats.getLastScan(),
    ]);
    return c.json({
      candidates: rows.map(rowToProjectCandidate),
      counts,
      scan,
      statsRefresh,
      intervalHours: Math.max(1, Math.round(discovery.intervalMs / HOUR_MS)),
      hasToken: discovery.hasToken,
    });
  });

  admin.post('/project-candidates/scan', async (c) => {
    const user = c.get('user');
    const limit = await security.rateLimit(
      `discovery-scan:${user.id}`,
      6,
      HOUR_MS,
    );
    if (!limit.allowed) {
      return rateLimited(c, limit, 'Too many GitHub scans.');
    }
    let scan;
    try {
      scan = await discovery.scanNow();
    } catch (error) {
      if (error instanceof DiscoveryBusyError) {
        return c.json({ error: error.message }, 409);
      }
      throw error;
    }
    if (scan.status === 'error') {
      return c.json(
        { error: scan.error ?? 'GitHub scan failed. Try again later.', scan },
        502,
      );
    }
    return c.json({ scan });
  });

  admin.patch('/project-candidates/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await db.get<ProjectCandidateRow>(
      'SELECT * FROM project_candidates WHERE id = ?',
      id,
    );
    if (!existing) return c.json({ error: 'GitHub discovery not found.' }, 404);
    const body = await readJson(c, reviewProjectCandidateSchema);
    if (!body.ok) return body.response;
    if (body.data.status === 'approved') {
      const curated = PROJECTS.some(
        (project) => project.repo.toLowerCase() === existing.repo_key,
      );
      if (curated) {
        return c.json(
          { error: 'This project is already in the catalog.' },
          409,
        );
      }
    }
    const now = Date.now();
    const category = body.data.category ?? existing.category;
    await db.run(
      'UPDATE project_candidates SET status = ?, category = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?',
      body.data.status,
      category,
      now,
      c.get('user').id,
      id,
    );
    const updated = await db.get<ProjectCandidateRow>(
      'SELECT * FROM project_candidates WHERE id = ?',
      id,
    );
    if (!updated) throw new Error('GitHub discovery was not updated.');
    return c.json(rowToProjectCandidate(updated));
  });

  admin.get('/servers', async (c) => {
    const rows = await db.all<ServerRow>(
      'SELECT * FROM servers ORDER BY sort_order ASC, created_at ASC',
    );
    return c.json({ servers: rows.map(rowToAccountServer) });
  });

  admin.patch('/servers/:id/visibility', async (c) => {
    const server = await findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    const body = await readJson(c, visibilitySchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    await db.run(
      'UPDATE servers SET hidden_at = ?, updated_at = ? WHERE id = ?',
      body.data.hidden ? now : null,
      now,
      server.id,
    );
    const updated = await findServer(server.id);
    if (!updated) throw new Error('Listing was not updated.');
    return c.json(rowToAccountServer(updated));
  });

  admin.delete('/servers/:id', async (c) => {
    const server = await findServer(c.req.param('id'));
    if (!server) return c.json({ error: 'Listing not found.' }, 404);
    if (Number(server.is_seed) === 1) {
      return c.json(
        { error: 'Seed listings cannot be deleted. Hide them instead.' },
        400,
      );
    }
    await db.run('DELETE FROM servers WHERE id = ?', server.id);
    return c.json({ ok: true });
  });

  app.route('/api/account', account);
  app.route('/api/admin', admin);

  /* ---------------------------------------------------------------- */
  /* Fallbacks and static SPA hosting in production                   */
  /* ---------------------------------------------------------------- */

  app.all('/api', (c) => c.json({ error: 'Not found.' }, 404));
  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

  if (options.registerFrontend) {
    options.registerFrontend(app, config);
  } else if (options.assetFetcher) {
    registerAssetFrontend(app, config, options.assetFetcher);
  } else if (config.serveFrontend) {
    app.get('*', (c) => c.text('Not found.', 404));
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

  if (options.kickOnStart !== false) outbox.kick();
  return { app, outbox, discovery, stats };
}
