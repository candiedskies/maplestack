import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp, formatWait } from './app-node.ts';
import { isAdminEmail, loadConfig, type AppConfig } from './config.ts';
import {
  ensureD1Ready,
  type D1Like,
  type D1PreparedLike,
  type D1ResultLike,
} from './d1.ts';
import { openDatabase } from './db.ts';
import type { EmailMessage, Mailer } from './email.ts';
import {
  DISCOVERY_INTERVAL_MS,
  createProjectDiscovery,
  type DiscoveryOptions,
} from './github-discovery.ts';
import {
  STATS_INTERVAL_MS,
  STATS_RATE_LIMIT_RETRY_MS,
  createProjectStatsRefresher,
  type StatsOptions,
  type StatsRefreshSummary,
} from './github-stats.ts';
import type { OutboxOptions } from './outbox.ts';
import { PROJECTS } from '../src/data/projects.ts';
import type {
  DiscoveredProjectCandidate,
  DiscoveryScanSummary,
  ProjectCandidatesResponse,
  ProjectsResponse,
} from '../src/types.ts';

const SEED_COUNT = 9;
const SECRET = 'test-app-secret-0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = 'http://localhost:8787';

interface TestApp {
  app: {
    request(input: string, init?: RequestInit): Response | Promise<Response>;
  };
  db: ReturnType<typeof createApp>['db'];
  discovery: ReturnType<typeof createApp>['discovery'];
  stats: ReturnType<typeof createApp>['stats'];
  sent: EmailMessage[];
  cleanup: () => void;
}

interface SetupOptions {
  mailer?: Mailer;
  staticRoot?: string;
  outbox?: OutboxOptions;
  discovery?: DiscoveryOptions;
  stats?: StatsOptions;
}

function setupApp(
  overrides: Partial<AppConfig> = {},
  options: SetupOptions = {},
): TestApp {
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-api-test-'));
  const config = makeConfig(join(dir, 'test.db'), overrides);
  const sent: EmailMessage[] = [];
  const mailer: Mailer =
    options.mailer ??
    (async (message) => {
      sent.push(message);
    });
  const { app, db, outbox, discovery, stats } = createApp(config, {
    mailer,
    staticRoot: options.staticRoot,
    outbox: options.outbox,
    // Keep tests off the real GitHub API unless a test injects a fake and
    // explicitly enables automatic scans or stats refresh.
    discovery: { auto: false, ...options.discovery },
    stats: { auto: false, ...options.stats },
  });
  return {
    app,
    db,
    discovery,
    stats,
    sent,
    cleanup: () => {
      outbox.stop();
      try {
        db.close();
      } catch {
        // Ignore a database that is already closed.
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  contentType?: string;
  ip?: string;
  origin?: string | null;
}

interface Client {
  cookies: Map<string, string>;
  request(path: string, options?: RequestOptions): Promise<Response>;
}

function createClient(
  app: TestApp['app'],
  base = BASE,
  defaultIp = '198.51.100.10',
): Client {
  const cookies = new Map<string, string>();

  async function request(
    path: string,
    options: RequestOptions = {},
  ): Promise<Response> {
    const method = options.method ?? 'GET';
    const headers = new Headers();
    headers.set('host', new URL(base).host);
    if (options.ip ?? defaultIp) {
      headers.set('x-forwarded-for', options.ip ?? defaultIp ?? '');
    }
    if (method !== 'GET' && method !== 'HEAD' && options.origin !== null) {
      headers.set('origin', options.origin ?? base);
    }
    let body: string | undefined;
    if (options.rawBody !== undefined) {
      body = options.rawBody;
      headers.set('content-type', options.contentType ?? 'application/json');
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers.set('content-type', options.contentType ?? 'application/json');
    }
    if (cookies.size > 0) {
      headers.set(
        'cookie',
        [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      );
    }

    const response = await app.request(`${base}${path}`, {
      method,
      headers,
      body,
    });

    const setCookies = response.headers.getSetCookie();
    for (const entry of setCookies) {
      const pair = entry.split(';', 1)[0] ?? '';
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (!value || /max-age=0\b/i.test(entry)) {
        cookies.delete(name);
      } else {
        cookies.set(name, value);
      }
    }
    return response;
  }

  return { cookies, request };
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface PublicServerShape {
  id: string;
  name: string;
  website: string;
  version: string;
  era: string;
  rates?: string;
  description: string;
  tags: string[];
  votes: number;
  cover: string;
  order: number;
  isCustom: boolean;
}

interface AccountStateShape {
  user: { email: string };
  servers: (PublicServerShape & { hidden: boolean })[];
  saved: { projects: string[]; resources: string[] };
  progress: string[];
  submissions: {
    id: string;
    kind: string;
    targetKey: string;
    payload: Record<string, unknown>;
    status: string;
    staffNote: string | null;
    createdAt: string;
    reviewedAt: string | null;
  }[];
  isAdmin: boolean;
}

interface AnalyticsShape {
  days: number;
  totals: { views: number; clicks: number; votes: number; clickRate: number };
  series: { day: string; views: number; clicks: number; votes: number }[];
}

interface ModerationSubmissionShape {
  id: string;
  kind: string;
  targetKey: string;
  payload: Record<string, unknown>;
  status: string;
  staffNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  userEmail: string;
}

function listingDraft(index = 1) {
  return {
    name: `Maple Test ${index}`,
    website: `https://maple-test-${index}.example`,
    version: 'v83',
    era: 'classic',
    rates: '1x EXP',
    description: 'A calm classic test server with friendly players.',
    tags: ['Classic', '1x', 'Social'],
  };
}

async function register(
  client: Client,
  email: string,
  password = 'Correct-Horse-Battery-9',
  ip?: string,
): Promise<Response> {
  return client.request('/api/auth/register', {
    method: 'POST',
    body: { email, password },
    ip,
  });
}

function extractToken(text: string, kind: 'confirm' | 'reset'): string {
  const match = text.match(
    new RegExp(`/account/${kind}\\?token=([A-Za-z0-9_-]+)`),
  );
  assert.ok(match, `expected a ${kind} link in the email`);
  return match[1] ?? '';
}

function latestEmail(
  sent: EmailMessage[],
  to: string,
  kind: 'confirm' | 'reset',
): EmailMessage {
  const mail = [...sent]
    .reverse()
    .find(
      (message) =>
        message.to === to && message.text.includes(`/account/${kind}?token=`),
    );
  assert.ok(mail, `expected an ${kind} email to ${to}`);
  return mail;
}

async function confirmEmailWithToken(
  client: Client,
  token: string,
  ip?: string,
): Promise<Response> {
  return client.request('/api/auth/confirm', {
    method: 'POST',
    body: { token },
    ip,
  });
}

async function registerConfirmed(
  client: Client,
  sent: EmailMessage[],
  email: string,
  password = 'Correct-Horse-Battery-9',
  ip?: string,
  confirmIp?: string,
): Promise<Response> {
  const created = await register(client, email, password, ip);
  assert.equal(created.status, 201);
  const mail = latestEmail(sent, email, 'confirm');
  const confirmed = await confirmEmailWithToken(
    client,
    extractToken(mail.text, 'confirm'),
    confirmIp ?? ip,
  );
  assert.equal(confirmed.status, 200);
  return confirmed;
}

function withEnv<T>(
  values: Record<string, string | undefined>,
  fn: () => T,
): T {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('formatWait rounds minutes into hours without 60m', () => {
  assert.equal(formatWait(0), '1m');
  assert.equal(formatWait(59), '1m');
  assert.equal(formatWait(60), '1m');
  assert.equal(formatWait(61), '2m');
  assert.equal(formatWait(3600), '1h');
  assert.equal(formatWait(3660), '1h 1m');
  assert.equal(formatWait(7199), '2h');
  assert.equal(formatWait(86400), '24h');
});

test('public API, exact JSON content type and origin checks', async () => {
  const { app, cleanup } = setupApp();
  try {
    const client = createClient(app, BASE, '198.51.100.11');

    const health = await client.request('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await readJson(health), { ok: true });
    assert.equal(health.headers.get('cache-control'), 'no-store');

    const firstList = await client.request('/api/toplist');
    assert.equal(firstList.status, 200);
    const list = await readJson<{
      servers: PublicServerShape[];
      votedAt: Record<string, string>;
      myVotes: number;
      cooldownMs: number;
    }>(firstList);
    assert.equal(list.servers.length, SEED_COUNT);
    assert.equal(list.myVotes, 0);
    assert.deepEqual(list.votedAt, {});
    assert.equal(list.cooldownMs, 24 * 60 * 60 * 1000);
    assert.ok(client.cookies.has('maplestack_voter'));
    assert.equal(firstList.headers.getSetCookie().length, 1);

    const secondList = await client.request('/api/toplist');
    assert.equal(secondList.status, 200);
    assert.equal(secondList.headers.getSetCookie().length, 0);

    for (const path of ['/api', '/api/unknown']) {
      const missing = await client.request(path);
      assert.equal(missing.status, 404);
      assert.deepEqual(await readJson(missing), { error: 'Not found.' });
    }

    for (const contentType of [
      'application/jsonx',
      'application/json-patch+json',
      'text/plain',
    ]) {
      const bad = await client.request('/api/auth/register', {
        method: 'POST',
        body: {
          email: 'type@example.com',
          password: 'Correct-Horse-Battery-9',
        },
        contentType,
        ip: `198.51.100.${contentType.length + 40}`,
      });
      assert.equal(bad.status, 415, `rejects ${contentType}`);
      assert.equal(
        (await readJson<{ error: string }>(bad)).error,
        'Send a JSON request body.',
      );
    }

    const invalidJson = await client.request('/api/auth/register', {
      method: 'POST',
      rawBody: '{',
      ip: '198.51.100.61',
    });
    assert.equal(invalidJson.status, 400);

    const withCharset = await client.request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'charset@example.com',
        password: 'Correct-Horse-Battery-9',
      },
      contentType: 'application/json; charset=utf-8',
      ip: '198.51.100.62',
    });
    assert.equal(withCharset.status, 201);

    const noOrigin = await client.request('/api/auth/logout', {
      method: 'POST',
      origin: null,
    });
    assert.equal(noOrigin.status, 403);
    const badOrigin = await client.request('/api/auth/logout', {
      method: 'POST',
      origin: 'https://evil.example',
    });
    assert.equal(badOrigin.status, 403);
  } finally {
    cleanup();
  }
});

test('rate limits trust the rightmost forwarded address', async () => {
  const { app, cleanup } = setupApp();
  try {
    const client = createClient(app, BASE, '198.51.100.12');

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await client.request('/api/auth/register', {
        method: 'POST',
        body: { email: 'bad', password: 'short' },
        ip: `10.0.0.${attempt + 1}, 203.0.113.77`,
      });
      assert.equal(response.status, 400);
    }

    const blocked = await client.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'spoof@example.com', password: 'Correct-Horse-Battery-9' },
      ip: '10.0.0.99, 203.0.113.77',
    });
    assert.equal(blocked.status, 429);
    const retryAfter = Number(blocked.headers.get('retry-after'));
    assert.ok(retryAfter > 0);
    const blockedBody = await readJson<{
      error: string;
      retryAfterSeconds: number;
    }>(blocked);
    assert.equal(blockedBody.retryAfterSeconds, retryAfter);
    assert.match(blockedBody.error, /Try again in \d+h( \d+m)?\.$/);
    assert.doesNotMatch(blockedBody.error, /60m/);

    const otherIp = await register(
      client,
      'other@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.55',
    );
    assert.equal(otherIp.status, 201);
  } finally {
    cleanup();
  }
});

test('accounts: email confirmation, login, logout and state guards', async () => {
  const { app, sent, cleanup } = setupApp();
  try {
    const client = createClient(app, BASE, '198.51.100.21');

    const stateProbe = await client.request('/api/account/state');
    assert.equal(stateProbe.status, 401);
    assert.equal((await client.request('/api/owner/state')).status, 404);

    const weakPassword = await register(
      client,
      'owner1@example.com',
      'owner1-is-in-this-password',
      '198.51.100.22',
    );
    assert.equal(weakPassword.status, 400);

    const shortPassword = await register(
      client,
      'owner1@example.com',
      'short',
      '198.51.100.23',
    );
    assert.equal(shortPassword.status, 400);

    const created = await register(
      client,
      'Owner1@Example.com ',
      'Correct-Horse-Battery-9',
      '198.51.100.24',
    );
    assert.equal(created.status, 201);
    const createdBody = await readJson<{
      user: { email: string; createdAt: string };
    }>(created);
    assert.equal(createdBody.user.email, 'owner1@example.com');
    assert.ok(!Number.isNaN(Date.parse(createdBody.user.createdAt)));
    assert.equal(client.cookies.has('maplestack_session'), false);

    assert.equal(sent.length, 1);
    const confirmMail = latestEmail(sent, 'owner1@example.com', 'confirm');
    assert.match(confirmMail.subject, /Confirm your MapleStack account/);
    assert.match(
      confirmMail.text,
      /http:\/\/localhost:3000\/account\/confirm\?token=[A-Za-z0-9_-]{43}/,
    );
    assert.match(confirmMail.text, /works once and expires in 24 hours/);
    assert.match(confirmMail.html ?? '', /Confirm your email/);
    const confirmToken = extractToken(confirmMail.text, 'confirm');

    const blockedLogin = await client.request('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'owner1@example.com',
        password: 'Correct-Horse-Battery-9',
      },
      ip: '198.51.100.28',
    });
    assert.equal(blockedLogin.status, 403);
    assert.equal(
      (await readJson<{ code: string }>(blockedLogin)).code,
      'email_unconfirmed',
    );
    assert.equal(client.cookies.has('maplestack_session'), false);

    const unconfirmedListing = await client.request('/api/servers', {
      method: 'POST',
      body: listingDraft(1),
    });
    assert.equal(unconfirmedListing.status, 401);
    assert.equal(client.cookies.has('maplestack_session'), false);

    const badToken = await confirmEmailWithToken(
      client,
      'not-a-real-token',
      '198.51.100.29',
    );
    assert.equal(badToken.status, 400);
    const wrongToken = await confirmEmailWithToken(
      client,
      'A'.repeat(43),
      '198.51.100.30',
    );
    assert.equal(wrongToken.status, 400);
    assert.equal(
      (await readJson<{ error: string }>(wrongToken)).error,
      'This link is invalid or has expired.',
    );

    const confirmed = await confirmEmailWithToken(
      client,
      confirmToken,
      '198.51.100.31',
    );
    assert.equal(confirmed.status, 200);
    const confirmedBody = await readJson<{
      user: { email: string; createdAt: string };
    }>(confirmed);
    assert.equal(confirmedBody.user.email, 'owner1@example.com');
    assert.ok(client.cookies.has('maplestack_session'));

    const reused = await confirmEmailWithToken(
      client,
      confirmToken,
      '198.51.100.32',
    );
    assert.equal(reused.status, 400);
    assert.match(
      (await readJson<{ error: string }>(reused)).error,
      /invalid or has expired/,
    );

    const duplicate = await register(
      client,
      'owner1@example.com',
      'Another-Long-Pass-42',
      '198.51.100.25',
    );
    assert.equal(duplicate.status, 409);

    const state = await client.request('/api/account/state');
    assert.equal(state.status, 200);
    const stateBody = await readJson<AccountStateShape>(state);
    assert.equal(stateBody.user.email, 'owner1@example.com');
    assert.deepEqual(stateBody.servers, []);
    assert.equal(stateBody.isAdmin, false);

    const logout = await client.request('/api/auth/logout', { method: 'POST' });
    assert.equal(logout.status, 200);
    assert.equal((await client.request('/api/account/state')).status, 401);

    const wrongPassword = await client.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'owner1@example.com', password: 'Not-The-Password-1' },
      ip: '198.51.100.26',
    });
    assert.equal(wrongPassword.status, 401);

    const login = await client.request('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'OWNER1@example.com',
        password: 'Correct-Horse-Battery-9',
      },
      ip: '198.51.100.27',
    });
    assert.equal(login.status, 200);
    assert.ok(client.cookies.has('maplestack_session'));
    assert.equal((await client.request('/api/account/state')).status, 200);
  } finally {
    cleanup();
  }
});

test('account saved items, launch progress and guest merge', async () => {
  const { app, db, sent, cleanup } = setupApp();
  try {
    const anonymous = createClient(app, BASE, '198.51.100.111');
    assert.equal(
      (
        await anonymous.request(
          `/api/account/saved/project/${encodeURIComponent('P0nk/Cosmic')}`,
          { method: 'PUT' },
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await anonymous.request('/api/account/progress/pick-base', {
          method: 'PUT',
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await anonymous.request('/api/account/merge', {
          method: 'POST',
          body: { projects: [], resources: [], progress: [] },
        })
      ).status,
      401,
    );

    const first = createClient(app, BASE, '198.51.100.112');
    await registerConfirmed(
      first,
      sent,
      'saved1@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.113',
    );
    const initial = await readJson<AccountStateShape>(
      await first.request('/api/account/state'),
    );
    assert.deepEqual(initial.saved, { projects: [], resources: [] });
    assert.deepEqual(initial.progress, []);
    assert.deepEqual(initial.submissions, []);
    assert.equal(initial.isAdmin, false);

    const projectPath = `/api/account/saved/project/${encodeURIComponent('P0nk/Cosmic')}`;
    const addedProject = await first.request(projectPath, { method: 'PUT' });
    assert.equal(addedProject.status, 200);
    assert.deepEqual((await readJson<AccountStateShape>(addedProject)).saved, {
      projects: ['P0nk/Cosmic'],
      resources: [],
    });
    assert.equal(
      (await first.request(projectPath, { method: 'PUT' })).status,
      200,
    );

    const addedResource = await first.request(
      '/api/account/saved/resource/cosmic-handbook',
      { method: 'PUT' },
    );
    assert.equal(addedResource.status, 200);
    assert.deepEqual((await readJson<AccountStateShape>(addedResource)).saved, {
      projects: ['P0nk/Cosmic'],
      resources: ['cosmic-handbook'],
    });

    const addedLateStep = await first.request('/api/account/progress/launch', {
      method: 'PUT',
    });
    assert.equal(addedLateStep.status, 200);
    const addedStep = await first.request('/api/account/progress/own-data', {
      method: 'PUT',
    });
    assert.equal(addedStep.status, 200);
    const progressState = await readJson<AccountStateShape>(addedStep);
    assert.deepEqual(progressState.progress, ['own-data', 'launch']);
    assert.equal(
      (await first.request('/api/account/progress/own-data', { method: 'PUT' }))
        .status,
      200,
    );

    for (const path of [
      `/api/account/saved/project/${encodeURIComponent('Unknown/Project')}`,
      '/api/account/saved/resource/not-a-resource',
      `/api/account/saved/unknown/${encodeURIComponent('P0nk/Cosmic')}`,
      '/api/account/progress/not-a-step',
    ]) {
      assert.equal((await first.request(path, { method: 'PUT' })).status, 400);
    }
    for (const path of [
      `/api/account/saved/project/${encodeURIComponent('Unknown/Project')}`,
      '/api/account/saved/resource/not-a-resource',
      `/api/account/saved/unknown/${encodeURIComponent('P0nk/Cosmic')}`,
    ]) {
      assert.equal(
        (await first.request(path, { method: 'DELETE' })).status,
        400,
      );
    }
    assert.equal(
      (
        await first.request(
          `/api/account/saved/project/${encodeURIComponent('Hucaru/Valhalla')}`,
          { method: 'DELETE' },
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await first.request('/api/account/progress/not-a-step', {
          method: 'DELETE',
        })
      ).status,
      400,
    );

    const removedResource = await first.request(
      '/api/account/saved/resource/cosmic-handbook',
      { method: 'DELETE' },
    );
    assert.equal(removedResource.status, 200);
    assert.deepEqual(
      (await readJson<AccountStateShape>(removedResource)).saved,
      { projects: ['P0nk/Cosmic'], resources: [] },
    );
    const clearedStep = await first.request('/api/account/progress/launch', {
      method: 'DELETE',
    });
    assert.equal(clearedStep.status, 200);
    assert.deepEqual(
      (await readJson<AccountStateShape>(clearedStep)).progress,
      ['own-data'],
    );
    assert.equal(
      (
        await first.request('/api/account/progress/launch', {
          method: 'DELETE',
        })
      ).status,
      200,
    );

    // Another account sees only its own saved items and progress.
    const second = createClient(app, BASE, '198.51.100.114');
    await registerConfirmed(
      second,
      sent,
      'saved2@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.115',
    );
    const secondInitial = await readJson<AccountStateShape>(
      await second.request('/api/account/state'),
    );
    assert.deepEqual(secondInitial.saved, { projects: [], resources: [] });
    assert.deepEqual(secondInitial.progress, []);
    await second.request('/api/account/saved/resource/openstory', {
      method: 'PUT',
    });
    await second.request('/api/account/progress/pick-base', { method: 'PUT' });
    const firstAfterSecond = await readJson<AccountStateShape>(
      await first.request('/api/account/state'),
    );
    assert.deepEqual(firstAfterSecond.saved, {
      projects: ['P0nk/Cosmic'],
      resources: [],
    });
    assert.deepEqual(firstAfterSecond.progress, ['own-data']);

    // Merge unions valid guest values, ignores unknown values and is idempotent.
    const merger = createClient(app, BASE, '198.51.100.116');
    await registerConfirmed(
      merger,
      sent,
      'merge1@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.117',
    );
    const mergeBody = {
      projects: ['P0nk/Cosmic', 'P0nk/Cosmic', 'Unknown/Project', 42],
      resources: ['cosmic-handbook', 'not-a-resource'],
      progress: ['pick-base', 'not-a-step', 'pick-base'],
    };
    const firstMerge = await merger.request('/api/account/merge', {
      method: 'POST',
      body: mergeBody,
    });
    assert.equal(firstMerge.status, 200);
    const firstMerged = await readJson<AccountStateShape>(firstMerge);
    assert.deepEqual(firstMerged.saved, {
      projects: ['P0nk/Cosmic'],
      resources: ['cosmic-handbook'],
    });
    assert.deepEqual(firstMerged.progress, ['pick-base']);

    const repeatMerge = await merger.request('/api/account/merge', {
      method: 'POST',
      body: mergeBody,
    });
    assert.equal(repeatMerge.status, 200);
    assert.deepEqual(
      await readJson<AccountStateShape>(repeatMerge),
      firstMerged,
    );

    const unionMerge = await merger.request('/api/account/merge', {
      method: 'POST',
      body: {
        projects: ['Hucaru/Valhalla'],
        resources: ['cosmic-handbook', 'openstory'],
        progress: ['launch', 'pick-base'],
      },
    });
    assert.equal(unionMerge.status, 200);
    const unioned = await readJson<AccountStateShape>(unionMerge);
    assert.deepEqual(unioned.saved.projects, [
      'P0nk/Cosmic',
      'Hucaru/Valhalla',
    ]);
    assert.deepEqual(unioned.saved.resources, ['cosmic-handbook', 'openstory']);
    assert.deepEqual(unioned.progress, ['pick-base', 'launch']);

    // A guest merge updates only the signed-in account, never another account.
    const firstAfterMerge = await readJson<AccountStateShape>(
      await first.request('/api/account/state'),
    );
    assert.deepEqual(firstAfterMerge.saved, {
      projects: ['P0nk/Cosmic'],
      resources: [],
    });
    assert.deepEqual(firstAfterMerge.progress, ['own-data']);

    const emptyMerge = await merger.request('/api/account/merge', {
      method: 'POST',
      body: {},
    });
    assert.equal(emptyMerge.status, 200);
    assert.deepEqual(await readJson<AccountStateShape>(emptyMerge), unioned);

    const badMerge = await merger.request('/api/account/merge', {
      method: 'POST',
      body: { projects: 'P0nk/Cosmic' },
    });
    assert.equal(badMerge.status, 400);

    // Deleting a user cascades saved items, progress, submissions and sessions.
    const firstUser = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('saved1@example.com') as { id: string };
    const now = Date.now();
    db.prepare(
      `INSERT INTO submissions (
        id, user_id, kind, target_key, payload, status, staff_note,
        created_at, reviewed_at, reviewed_by
      ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, ?, NULL, NULL)`,
    ).run(
      'sub-1',
      firstUser.id,
      'project',
      'P0nk/Cosmic',
      JSON.stringify({ name: 'Cosmic' }),
      now,
    );
    const withSubmission = await readJson<AccountStateShape>(
      await first.request('/api/account/state'),
    );
    assert.equal(withSubmission.submissions.length, 1);
    assert.equal(withSubmission.submissions[0]?.targetKey, 'P0nk/Cosmic');
    assert.deepEqual(withSubmission.submissions[0]?.payload, {
      name: 'Cosmic',
    });

    db.prepare('DELETE FROM users WHERE id = ?').run(firstUser.id);
    const count = (table: string) =>
      Number(
        (
          db
            .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`)
            .get(firstUser.id) as { count: number }
        ).count,
      );
    assert.equal(count('saved_items'), 0);
    assert.equal(count('launch_progress'), 0);
    assert.equal(count('submissions'), 0);
    assert.equal(count('sessions'), 0);
    assert.equal((await first.request('/api/account/state')).status, 401);
  } finally {
    cleanup();
  }
});

test('listings, analytics, votes and ownership boundaries', async () => {
  const { app, db, sent, cleanup } = setupApp();
  try {
    const owner = createClient(app, BASE, '198.51.100.31');
    await registerConfirmed(
      owner,
      sent,
      'owner1@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.32',
    );

    const badWebsite = await owner.request('/api/servers', {
      method: 'POST',
      body: { ...listingDraft(1), website: 'javascript:alert(1)' },
    });
    assert.equal(badWebsite.status, 400);

    const firstListing = await owner.request('/api/servers', {
      method: 'POST',
      body: {
        ...listingDraft(1),
        tags: [
          ' Classic ',
          'classic',
          '',
          '1x',
          'Social',
          'Extra',
          'Fifth',
          'x'.repeat(25),
        ],
      },
    });
    assert.equal(firstListing.status, 201);
    const customServer = await readJson<PublicServerShape>(firstListing);
    assert.equal(customServer.isCustom, true);
    assert.equal('verified' in customServer, false);
    assert.deepEqual(customServer.tags, ['Classic', '1x', 'Social', 'Extra']);

    // A new listing is live at once and appears in the public top list.
    const listAfterCreate = await readJson<{ servers: PublicServerShape[] }>(
      await owner.request('/api/toplist'),
    );
    assert.ok(
      listAfterCreate.servers.some((item) => item.id === customServer.id),
    );
    assert.ok(listAfterCreate.servers.every((item) => !('verified' in item)));

    const duplicate = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(1),
    });
    assert.equal(duplicate.status, 409);
    const duplicateError = (await readJson<{ error: string }>(duplicate)).error;
    assert.match(duplicateError, /already exists/);
    assert.doesNotMatch(duplicateError, /claim/i);

    // Owners can edit their own listing and tags are trimmed, deduped and capped at 4.
    const edited = await owner.request(
      `/api/account/servers/${customServer.id}`,
      {
        method: 'PATCH',
        body: {
          name: 'Maple Test Edited',
          website: 'https://maple-test-1.example',
          version: 'v92',
          era: 'postbb',
          rates: '2x EXP',
          description: 'An edited test server with a new version and rates.',
          tags: [
            ' Classic ',
            'classic',
            '1x',
            'Social',
            'Extra',
            'x'.repeat(25),
          ],
        },
      },
    );
    assert.equal(edited.status, 200);
    const editedServer = await readJson<PublicServerShape>(edited);
    assert.equal(editedServer.id, customServer.id);
    assert.equal(editedServer.name, 'Maple Test Edited');
    assert.equal(editedServer.version, 'v92');
    assert.equal(editedServer.era, 'postbb');
    assert.equal(editedServer.rates, '2x EXP');
    assert.equal(
      editedServer.description,
      'An edited test server with a new version and rates.',
    );
    assert.deepEqual(editedServer.tags, ['Classic', '1x', 'Social', 'Extra']);
    assert.equal('verified' in editedServer, false);
    const longKeptTag = await owner.request(
      `/api/account/servers/${customServer.id}`,
      { method: 'PATCH', body: { ...listingDraft(1), tags: ['x'.repeat(25)] } },
    );
    assert.equal(longKeptTag.status, 400);

    const secondListing = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(2),
    });
    assert.equal(secondListing.status, 201);
    const secondServer = await readJson<PublicServerShape>(secondListing);

    const duplicateEdit = await owner.request(
      `/api/account/servers/${customServer.id}`,
      {
        method: 'PATCH',
        body: { ...listingDraft(1), website: secondServer.website },
      },
    );
    assert.equal(duplicateEdit.status, 409);
    assert.match(
      (await readJson<{ error: string }>(duplicateEdit)).error,
      /already exists/,
    );

    // Owners can see analytics for a new listing right away.
    const emptyAnalytics = await owner.request(
      `/api/account/servers/${customServer.id}/analytics?days=7`,
    );
    assert.equal(emptyAnalytics.status, 200);
    const emptyData = await readJson<AnalyticsShape>(emptyAnalytics);
    assert.equal(emptyData.series.length, 7);
    assert.deepEqual(emptyData.totals, {
      views: 0,
      clicks: 0,
      votes: 0,
      clickRate: 0,
    });

    let state = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    assert.equal(state.servers.length, 2);
    assert.equal(state.servers[0]?.id, customServer.id);
    assert.equal(state.servers[0]?.hidden, false);
    assert.equal(state.isAdmin, false);
    assert.equal('verified' in (state.servers[0] ?? {}), false);

    // The old owner routes and the removed claim/verify routes are gone.
    assert.equal((await owner.request('/api/owner/state')).status, 404);
    for (const action of ['claim', 'verify']) {
      const removed = await owner.request(
        `/api/account/servers/${customServer.id}/${action}`,
        { method: 'POST' },
      );
      assert.equal(removed.status, 404);
    }

    const badDays = await owner.request(
      `/api/account/servers/${customServer.id}/analytics?days=10`,
    );
    assert.equal(badDays.status, 400);

    // A visitor views the list, clicks out to the server and votes once.
    const visitor = createClient(app, BASE, '198.51.100.40');
    const listBefore = await readJson<{ servers: PublicServerShape[] }>(
      await visitor.request('/api/toplist'),
    );
    const votesBefore =
      listBefore.servers.find((item) => item.id === customServer.id)?.votes ??
      0;

    const view = await visitor.request('/api/toplist/view', { method: 'POST' });
    assert.equal(view.status, 200);
    const click = await visitor.request(`/api/go/${customServer.id}`);
    assert.equal(click.status, 302);
    assert.ok(click.headers.get('location')?.startsWith('http'));

    const vote = await visitor.request(`/api/servers/${customServer.id}/vote`, {
      method: 'POST',
    });
    assert.equal(vote.status, 200);
    const voteBody = await readJson<{ votes: number; myVotes: number }>(vote);
    assert.equal(voteBody.votes, votesBefore + 1);
    assert.equal(voteBody.myVotes, 1);

    const repeatVote = await visitor.request(
      `/api/servers/${customServer.id}/vote`,
      { method: 'POST' },
    );
    assert.equal(repeatVote.status, 429);
    const repeatBody = await readJson<{ error: string; code: string }>(
      repeatVote,
    );
    assert.equal(repeatBody.code, 'cooldown');
    assert.match(repeatBody.error, /Try again in 24h\.$/);
    assert.doesNotMatch(repeatBody.error, /60m/);

    const analytics = await owner.request(
      `/api/account/servers/${customServer.id}/analytics?days=7`,
    );
    assert.equal(analytics.status, 200);
    const data = await readJson<AnalyticsShape>(analytics);
    assert.deepEqual(data.totals, {
      views: 1,
      clicks: 1,
      votes: 1,
      clickRate: 1,
    });
    const today = data.series[data.series.length - 1];
    assert.ok(today);
    assert.equal(today.views, 1);
    assert.equal(today.clicks, 1);
    assert.equal(today.votes, 1);

    // A second account cannot read analytics, edit or delete the first owner's listing.
    const other = createClient(app, BASE, '198.51.100.41');
    await registerConfirmed(
      other,
      sent,
      'owner2@example.com',
      'Another-Long-Pass-42',
      '198.51.100.42',
    );
    assert.equal(
      (
        await other.request(
          `/api/account/servers/${customServer.id}/analytics?days=30`,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await other.request(`/api/account/servers/${customServer.id}`, {
          method: 'PATCH',
          body: listingDraft(6),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await other.request(`/api/account/servers/${customServer.id}`, {
          method: 'DELETE',
        })
      ).status,
      403,
    );
    const otherState = await readJson<AccountStateShape>(
      await other.request('/api/account/state'),
    );
    assert.equal(otherState.servers.length, 0);

    // There is no pending-listing cap: more listings go live at once.
    for (let index = 3; index <= 6; index += 1) {
      const added = await owner.request('/api/servers', {
        method: 'POST',
        body: listingDraft(index),
      });
      assert.equal(added.status, 201);
      const addedServer = await readJson<PublicServerShape>(added);
      assert.equal(addedServer.isCustom, true);
      assert.equal('verified' in addedServer, false);
    }

    state = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    assert.equal(state.servers.length, 6);
    const listAfterAdds = await readJson<{ servers: PublicServerShape[] }>(
      await owner.request('/api/toplist'),
    );
    assert.equal(listAfterAdds.servers.length, SEED_COUNT + 6);

    // A stored URL with an unsafe scheme is never used for a redirect.
    const remaining = state.servers.find((item) => item.id !== customServer.id);
    assert.ok(remaining);
    db.prepare('UPDATE servers SET website = ? WHERE id = ?').run(
      'javascript:alert(1)',
      remaining.id,
    );
    const unsafeRedirect = await visitor.request(`/api/go/${remaining.id}`);
    assert.equal(unsafeRedirect.status, 404);
    assert.equal(await unsafeRedirect.text(), 'Listing link is not valid.');

    // Owners can delete their own non-seed listings, but never seed listings.
    assert.equal(
      (
        await owner.request(`/api/account/servers/${remaining.id}`, {
          method: 'DELETE',
        })
      ).status,
      200,
    );
    const deleteSeed = await owner.request(
      '/api/account/servers/maplelegends',
      {
        method: 'DELETE',
      },
    );
    assert.equal(deleteSeed.status, 400);
    assert.equal(
      (await readJson<{ error: string }>(deleteSeed)).error,
      'Seed listings cannot be deleted.',
    );
    const editSeed = await owner.request('/api/account/servers/maplelegends', {
      method: 'PATCH',
      body: listingDraft(7),
    });
    assert.equal(editSeed.status, 400);
    assert.match(
      (await readJson<{ error: string }>(editSeed)).error,
      /managed by staff/,
    );
  } finally {
    cleanup();
  }
});

test('staff moderation: hide, restore and delete listings', async () => {
  const { app, db, sent, cleanup } = setupApp({
    adminEmails: ['admin@example.com'],
  });
  try {
    const admin = createClient(app, BASE, '198.51.100.71');
    await registerConfirmed(
      admin,
      sent,
      'admin@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.72',
    );
    const adminState = await readJson<AccountStateShape>(
      await admin.request('/api/account/state'),
    );
    assert.equal(adminState.isAdmin, true);
    assert.deepEqual(adminState.servers, []);

    const owner = createClient(app, BASE, '198.51.100.73');
    await registerConfirmed(
      owner,
      sent,
      'mod-owner@example.com',
      'Another-Long-Pass-42',
      '198.51.100.74',
    );
    const ownerState = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    assert.equal(ownerState.isAdmin, false);

    const created = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(1),
    });
    assert.equal(created.status, 201);
    const customServer = await readJson<PublicServerShape>(created);

    const anonymous = createClient(app, BASE, '198.51.100.75');
    assert.equal(
      (
        await anonymous.request(
          `/api/admin/servers/${customServer.id}/visibility`,
          {
            method: 'PATCH',
            body: { hidden: true },
          },
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await owner.request(
          `/api/admin/servers/${customServer.id}/visibility`,
          {
            method: 'PATCH',
            body: { hidden: true },
          },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await owner.request(`/api/admin/servers/${customServer.id}`, {
          method: 'DELETE',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await admin.request(
          `/api/admin/servers/${customServer.id}/visibility`,
          {
            method: 'PATCH',
            body: { hidden: 'yes' },
          },
        )
      ).status,
      400,
    );

    // A visitor votes before the listing is hidden so the hidden votedAt filter is exercised.
    const visitor = createClient(app, BASE, '198.51.100.76');
    const voteBeforeHide = await visitor.request(
      `/api/servers/${customServer.id}/vote`,
      { method: 'POST' },
    );
    assert.equal(voteBeforeHide.status, 200);
    const visibleToplist = await readJson<{
      servers: PublicServerShape[];
      votedAt: Record<string, string>;
    }>(await visitor.request('/api/toplist'));
    assert.ok(visibleToplist.votedAt[customServer.id]);

    // Staff hide a custom listing. The owner still sees it and can read analytics.
    const hide = await admin.request(
      `/api/admin/servers/${customServer.id}/visibility`,
      { method: 'PATCH', body: { hidden: true } },
    );
    assert.equal(hide.status, 200);
    const hiddenListing = await readJson<
      PublicServerShape & { hidden: boolean }
    >(hide);
    assert.equal(hiddenListing.id, customServer.id);
    assert.equal(hiddenListing.hidden, true);

    const hiddenOwnerState = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    assert.equal(hiddenOwnerState.servers.length, 1);
    assert.equal(hiddenOwnerState.servers[0]?.id, customServer.id);
    assert.equal(hiddenOwnerState.servers[0]?.hidden, true);
    assert.equal(
      (
        await owner.request(
          `/api/account/servers/${customServer.id}/analytics?days=7`,
        )
      ).status,
      200,
    );

    // Hidden listings are absent from the top list, votedAt, views, votes and redirects.
    const hiddenToplist = await readJson<{
      servers: PublicServerShape[];
      votedAt: Record<string, string>;
    }>(await visitor.request('/api/toplist'));
    assert.ok(
      !hiddenToplist.servers.some((item) => item.id === customServer.id),
    );
    assert.equal(customServer.id in hiddenToplist.votedAt, false);
    const viewsBefore = db
      .prepare('SELECT COUNT(*) AS count FROM view_seen WHERE server_id = ?')
      .get(customServer.id) as { count: number };
    assert.equal(Number(viewsBefore.count), 0);
    assert.equal(
      (await visitor.request('/api/toplist/view', { method: 'POST' })).status,
      200,
    );
    const viewsAfter = db
      .prepare('SELECT COUNT(*) AS count FROM view_seen WHERE server_id = ?')
      .get(customServer.id) as { count: number };
    assert.equal(Number(viewsAfter.count), 0);
    const hiddenStats = db
      .prepare(
        'SELECT COALESCE(SUM(views), 0) AS views FROM daily_stats WHERE server_id = ?',
      )
      .get(customServer.id) as { views: number };
    assert.equal(Number(hiddenStats.views), 0);
    assert.equal(
      (
        await visitor.request(`/api/servers/${customServer.id}/vote`, {
          method: 'POST',
        })
      ).status,
      404,
    );
    const hiddenRedirect = await visitor.request(`/api/go/${customServer.id}`);
    assert.equal(hiddenRedirect.status, 404);
    assert.equal(await hiddenRedirect.text(), 'Listing not found.');

    // Staff restore the custom listing.
    const restore = await admin.request(
      `/api/admin/servers/${customServer.id}/visibility`,
      { method: 'PATCH', body: { hidden: false } },
    );
    assert.equal(restore.status, 200);
    assert.equal(
      (await readJson<PublicServerShape & { hidden: boolean }>(restore)).hidden,
      false,
    );
    const restoredToplist = await readJson<{ servers: PublicServerShape[] }>(
      await visitor.request('/api/toplist'),
    );
    assert.ok(
      restoredToplist.servers.some((item) => item.id === customServer.id),
    );
    const restoredRedirect = await visitor.request(
      `/api/go/${customServer.id}`,
    );
    assert.equal(restoredRedirect.status, 302);

    // Staff can hide and restore seed listings, but cannot delete them.
    const hideSeed = await admin.request(
      '/api/admin/servers/maplelegends/visibility',
      { method: 'PATCH', body: { hidden: true } },
    );
    assert.equal(hideSeed.status, 200);
    assert.equal(
      (await readJson<PublicServerShape & { hidden: boolean }>(hideSeed))
        .hidden,
      true,
    );
    const seedHiddenToplist = await readJson<{ servers: PublicServerShape[] }>(
      await visitor.request('/api/toplist'),
    );
    assert.ok(
      !seedHiddenToplist.servers.some((item) => item.id === 'maplelegends'),
    );
    const restoreSeed = await admin.request(
      '/api/admin/servers/maplelegends/visibility',
      { method: 'PATCH', body: { hidden: false } },
    );
    assert.equal(restoreSeed.status, 200);
    assert.equal(
      (await readJson<PublicServerShape & { hidden: boolean }>(restoreSeed))
        .hidden,
      false,
    );
    const seedRestoredToplist = await readJson<{
      servers: PublicServerShape[];
    }>(await visitor.request('/api/toplist'));
    assert.ok(
      seedRestoredToplist.servers.some((item) => item.id === 'maplelegends'),
    );
    const deleteSeed = await admin.request('/api/admin/servers/maplelegends', {
      method: 'DELETE',
    });
    assert.equal(deleteSeed.status, 400);
    assert.match(
      (await readJson<{ error: string }>(deleteSeed)).error,
      /Hide them instead/,
    );

    // Staff can delete owner-added listings.
    const deleteCustom = await admin.request(
      `/api/admin/servers/${customServer.id}`,
      { method: 'DELETE' },
    );
    assert.equal(deleteCustom.status, 200);
    assert.deepEqual(await readJson(deleteCustom), { ok: true });
    const stateAfterDelete = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    assert.equal(stateAfterDelete.servers.length, 0);
    const toplistAfterDelete = await readJson<{ servers: PublicServerShape[] }>(
      await visitor.request('/api/toplist'),
    );
    assert.ok(
      !toplistAfterDelete.servers.some((item) => item.id === customServer.id),
    );
    assert.equal(
      (
        await admin.request(`/api/admin/servers/${customServer.id}`, {
          method: 'DELETE',
        })
      ).status,
      404,
    );
  } finally {
    cleanup();
  }
});

test('staff routes require a confirmed allowlisted account', async () => {
  const { app, db, sent, cleanup } = setupApp({
    adminEmails: ['unconfirmed-admin@example.com'],
  });
  try {
    const admin = createClient(app, BASE, '198.51.100.131');
    await registerConfirmed(
      admin,
      sent,
      'unconfirmed-admin@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.132',
    );
    db.prepare('UPDATE users SET email_verified_at = NULL WHERE email = ?').run(
      'unconfirmed-admin@example.com',
    );
    const state = await readJson<AccountStateShape>(
      await admin.request('/api/account/state'),
    );
    assert.equal(state.isAdmin, true);

    const adminRequests = [
      () => admin.request('/api/admin/servers'),
      () => admin.request('/api/admin/submissions'),
      () =>
        admin.request('/api/admin/servers/maplelegends/visibility', {
          method: 'PATCH',
          body: { hidden: true },
        }),
    ];
    for (const request of adminRequests) {
      const response = await request();
      assert.equal(response.status, 403);
      assert.match(
        (await readJson<{ error: string }>(response)).error,
        /Confirm your email/,
      );
    }
    const seed = db
      .prepare('SELECT hidden_at FROM servers WHERE id = ?')
      .get('maplelegends') as { hidden_at: number | null };
    assert.equal(seed.hidden_at, null);
  } finally {
    cleanup();
  }
});

test('project and resource submissions with staff moderation', async () => {
  const { app, db, sent, cleanup } = setupApp({
    adminEmails: ['admin@example.com'],
  });
  try {
    const admin = createClient(app, BASE, '198.51.100.130');
    await registerConfirmed(
      admin,
      sent,
      'admin@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.131',
    );
    const owner = createClient(app, BASE, '198.51.100.132');
    await registerConfirmed(
      owner,
      sent,
      'suggest@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.133',
    );
    const other = createClient(app, BASE, '198.51.100.134');
    await registerConfirmed(
      other,
      sent,
      'other-suggest@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.135',
    );
    const anonymous = createClient(app, BASE, '198.51.100.136');

    const projectDraft = {
      kind: 'project' as const,
      name: 'Maple New Tool',
      repo: 'https://github.com/Acme/Maple-Tool.git',
      category: 'Developer tool',
      summary: 'A useful new tool for MapleStory server developers.',
      notes: 'Please review this project.',
    };
    const resourceDraft = {
      kind: 'resource' as const,
      title: 'Example Maple Guide',
      url: 'example.com/guide',
      category: 'Start here',
      description: 'A helpful guide for new MapleStory server builders.',
      notes: 'Includes setup notes.',
    };

    assert.equal(
      (
        await anonymous.request('/api/account/submissions', {
          method: 'POST',
          body: projectDraft,
        })
      ).status,
      401,
    );
    assert.equal(
      (await anonymous.request('/api/admin/submissions')).status,
      401,
    );
    assert.equal(
      (
        await anonymous.request('/api/admin/submissions/sub-1', {
          method: 'PATCH',
          body: { status: 'approved' },
        })
      ).status,
      401,
    );
    assert.equal((await anonymous.request('/api/admin/servers')).status, 401);

    // Validation rejects bad fields, URLs and categories.
    const validator = createClient(app, BASE, '198.51.100.137');
    await registerConfirmed(
      validator,
      sent,
      'submission-validator@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.138',
    );
    const invalidDrafts: unknown[] = [
      { ...projectDraft, name: 'A' },
      { ...projectDraft, repo: 'https://gitlab.com/acme/tool' },
      { ...projectDraft, repo: 'acme/tool/extra' },
      { ...projectDraft, category: 'Unknown category' },
      { ...projectDraft, summary: 'Too short' },
      { ...resourceDraft, url: 'javascript:alert(1)' },
      { ...resourceDraft, category: 'Unknown category' },
      { ...resourceDraft, description: 'Too short' },
      { ...resourceDraft, notes: 'x'.repeat(501) },
    ];
    for (const draft of invalidDrafts) {
      const response = await validator.request('/api/account/submissions', {
        method: 'POST',
        body: draft,
      });
      assert.equal(response.status, 400, JSON.stringify(draft));
    }

    // Existing catalog targets are rejected for projects and resources.
    const existingProject = await owner.request('/api/account/submissions', {
      method: 'POST',
      body: { ...projectDraft, repo: 'https://github.com/P0nk/Cosmic' },
    });
    assert.equal(existingProject.status, 409);
    assert.match(
      (await readJson<{ error: string }>(existingProject)).error,
      /already in the catalog/,
    );
    const existingResource = await owner.request('/api/account/submissions', {
      method: 'POST',
      body: {
        ...resourceDraft,
        url: 'https://github.com/P0nk/Cosmic/tree/master/handbook',
      },
    });
    assert.equal(existingResource.status, 409);
    assert.match(
      (await readJson<{ error: string }>(existingResource)).error,
      /already in the catalog/,
    );

    // A GitHub URL normalizes to owner/name, and an open target blocks duplicates.
    const createdProject = await owner.request('/api/account/submissions', {
      method: 'POST',
      body: projectDraft,
    });
    assert.equal(createdProject.status, 201);
    const projectSubmission =
      await readJson<AccountStateShape['submissions'][number]>(createdProject);
    assert.equal(projectSubmission.kind, 'project');
    assert.equal(projectSubmission.targetKey, 'acme/maple-tool');
    assert.deepEqual(projectSubmission.payload, {
      name: 'Maple New Tool',
      repo: 'Acme/Maple-Tool',
      category: 'Developer tool',
      summary: 'A useful new tool for MapleStory server developers.',
      notes: 'Please review this project.',
    });
    assert.equal(projectSubmission.status, 'pending');
    assert.equal(projectSubmission.staffNote, null);
    assert.equal(projectSubmission.reviewedAt, null);

    const duplicateProject = await other.request('/api/account/submissions', {
      method: 'POST',
      body: { ...projectDraft, repo: 'acme/maple-tool' },
    });
    assert.equal(duplicateProject.status, 409);
    assert.match(
      (await readJson<{ error: string }>(duplicateProject)).error,
      /already waiting for review/,
    );

    const createdResource = await owner.request('/api/account/submissions', {
      method: 'POST',
      body: resourceDraft,
    });
    assert.equal(createdResource.status, 201);
    const resourceSubmission =
      await readJson<AccountStateShape['submissions'][number]>(createdResource);
    assert.equal(resourceSubmission.kind, 'resource');
    assert.equal(resourceSubmission.targetKey, 'https://example.com/guide');
    assert.deepEqual(resourceSubmission.payload, {
      title: 'Example Maple Guide',
      url: 'https://example.com/guide',
      category: 'Start here',
      description: 'A helpful guide for new MapleStory server builders.',
      notes: 'Includes setup notes.',
    });

    // Each account can have at most 10 pending suggestions.
    const capped = createClient(app, BASE, '198.51.100.139');
    await registerConfirmed(
      capped,
      sent,
      'submission-capped@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.140',
    );
    const cappedUser = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('submission-capped@example.com') as { id: string };
    const seedSubmission = db.prepare(
      `INSERT INTO submissions (
        id, user_id, kind, target_key, payload, status, staff_note,
        created_at, reviewed_at, reviewed_by
      ) VALUES (?, ?, 'project', ?, ?, 'pending', NULL, ?, NULL, NULL)`,
    );
    for (let index = 1; index <= 10; index += 1) {
      seedSubmission.run(
        `cap-${index}`,
        cappedUser.id,
        `cap-org/repo-${index}`,
        JSON.stringify({ name: `Capped ${index}` }),
        Date.now() + index,
      );
    }
    const cappedPost = await capped.request('/api/account/submissions', {
      method: 'POST',
      body: { ...projectDraft, repo: 'Cap-Org/Repo-New' },
    });
    assert.equal(cappedPost.status, 409);
    assert.match(
      (await readJson<{ error: string }>(cappedPost)).error,
      /10 suggestions waiting for review/,
    );

    // Submission creation is limited to 10 per hour per account. Each request
    // uses a new IP so only the account limit can stop it.
    const limited = createClient(app, BASE, '198.51.100.141');
    await registerConfirmed(
      limited,
      sent,
      'submission-limited@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.142',
    );
    for (let index = 1; index <= 10; index += 1) {
      const response = await limited.request('/api/account/submissions', {
        method: 'POST',
        ip: `203.0.113.${index}`,
        body: {
          ...projectDraft,
          name: `Limited Project ${index}`,
          repo: `Limited-Org/Project-${index}`,
        },
      });
      assert.equal(response.status, 201);
    }
    const limitedPost = await limited.request('/api/account/submissions', {
      method: 'POST',
      ip: '203.0.113.60',
      body: { ...projectDraft, repo: 'Limited-Org/Project-11' },
    });
    assert.equal(limitedPost.status, 429);
    assert.ok(Number(limitedPost.headers.get('retry-after')) > 0);
    assert.match(
      (await readJson<{ error: string }>(limitedPost)).error,
      /Too many submission attempts\. Try again in/,
    );

    // One IP is also limited to 10 submission attempts per hour, even across
    // accounts that are below their own limit.
    const ipFirst = createClient(app, BASE, '198.51.100.143');
    await registerConfirmed(
      ipFirst,
      sent,
      'submission-ip-one@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.144',
    );
    const ipSecond = createClient(app, BASE, '198.51.100.145');
    await registerConfirmed(
      ipSecond,
      sent,
      'submission-ip-two@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.146',
    );
    const sharedIp = '203.0.113.200';
    for (let index = 1; index <= 5; index += 1) {
      assert.equal(
        (
          await ipFirst.request('/api/account/submissions', {
            method: 'POST',
            ip: sharedIp,
            body: {
              ...projectDraft,
              name: `Shared IP One ${index}`,
              repo: `Shared-Ip-One/Project-${index}`,
            },
          })
        ).status,
        201,
      );
      assert.equal(
        (
          await ipSecond.request('/api/account/submissions', {
            method: 'POST',
            ip: sharedIp,
            body: {
              ...projectDraft,
              name: `Shared IP Two ${index}`,
              repo: `Shared-Ip-Two/Project-${index}`,
            },
          })
        ).status,
        201,
      );
    }
    const ipLimitedPost = await ipFirst.request('/api/account/submissions', {
      method: 'POST',
      ip: sharedIp,
      body: { ...projectDraft, repo: 'Shared-Ip-One/Project-6' },
    });
    assert.equal(ipLimitedPost.status, 429);
    assert.match(
      (await readJson<{ error: string }>(ipLimitedPost)).error,
      /Too many submission attempts\. Try again in/,
    );

    // Owners see only their own suggestions; staff routes reject normal accounts.
    const ownerState = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    assert.equal(ownerState.submissions.length, 2);
    assert.ok(
      ownerState.submissions.every(
        (submission) => submission.status === 'pending',
      ),
    );
    const otherState = await readJson<AccountStateShape>(
      await other.request('/api/account/state'),
    );
    assert.deepEqual(otherState.submissions, []);
    assert.equal((await other.request('/api/admin/submissions')).status, 403);
    assert.equal(
      (
        await other.request(`/api/admin/submissions/${projectSubmission.id}`, {
          method: 'PATCH',
          body: { status: 'approved' },
        })
      ).status,
      403,
    );
    assert.equal((await other.request('/api/admin/servers')).status, 403);

    const pendingList = await admin.request(
      '/api/admin/submissions?status=pending',
    );
    assert.equal(pendingList.status, 200);
    const pendingBody = await readJson<{
      submissions: ModerationSubmissionShape[];
    }>(pendingList);
    const pendingProject = pendingBody.submissions.find(
      (submission) => submission.id === projectSubmission.id,
    );
    assert.ok(pendingProject);
    assert.equal(pendingProject.userEmail, 'suggest@example.com');
    assert.ok(
      pendingBody.submissions.some(
        (submission) => submission.id === resourceSubmission.id,
      ),
    );
    assert.equal(
      (await admin.request('/api/admin/submissions?status=unknown')).status,
      400,
    );

    // Staff approve the project with a note and reject the resource without one.
    assert.equal(
      (
        await admin.request(`/api/admin/submissions/${projectSubmission.id}`, {
          method: 'PATCH',
          body: { status: 'pending' },
        })
      ).status,
      400,
    );
    const approved = await admin.request(
      `/api/admin/submissions/${projectSubmission.id}`,
      {
        method: 'PATCH',
        body: { status: 'approved', staffNote: 'Great addition.' },
      },
    );
    assert.equal(approved.status, 200);
    const approvedBody = await readJson<ModerationSubmissionShape>(approved);
    assert.equal(approvedBody.status, 'approved');
    assert.equal(approvedBody.staffNote, 'Great addition.');
    assert.ok(approvedBody.reviewedAt);
    assert.equal(approvedBody.userEmail, 'suggest@example.com');

    const rejected = await admin.request(
      `/api/admin/submissions/${resourceSubmission.id}`,
      { method: 'PATCH', body: { status: 'rejected' } },
    );
    assert.equal(rejected.status, 200);
    const rejectedBody = await readJson<ModerationSubmissionShape>(rejected);
    assert.equal(rejectedBody.status, 'rejected');
    assert.equal(rejectedBody.staffNote, null);
    assert.ok(rejectedBody.reviewedAt);

    const reviewedOwnerState = await readJson<AccountStateShape>(
      await owner.request('/api/account/state'),
    );
    const reviewedProject = reviewedOwnerState.submissions.find(
      (submission) => submission.id === projectSubmission.id,
    );
    const reviewedResource = reviewedOwnerState.submissions.find(
      (submission) => submission.id === resourceSubmission.id,
    );
    assert.equal(reviewedProject?.status, 'approved');
    assert.equal(reviewedProject?.staffNote, 'Great addition.');
    assert.equal(reviewedResource?.status, 'rejected');
    assert.equal(reviewedResource?.staffNote, null);

    const pendingAfterReview = await readJson<{
      submissions: ModerationSubmissionShape[];
    }>(await admin.request('/api/admin/submissions?status=pending'));
    assert.ok(
      !pendingAfterReview.submissions.some(
        (submission) =>
          submission.id === projectSubmission.id ||
          submission.id === resourceSubmission.id,
      ),
    );
    const approvedList = await readJson<{
      submissions: ModerationSubmissionShape[];
    }>(await admin.request('/api/admin/submissions?status=approved'));
    assert.ok(
      approvedList.submissions.some(
        (submission) => submission.id === projectSubmission.id,
      ),
    );
    const rejectedList = await readJson<{
      submissions: ModerationSubmissionShape[];
    }>(await admin.request('/api/admin/submissions?status=rejected'));
    assert.ok(
      rejectedList.submissions.some(
        (submission) => submission.id === resourceSubmission.id,
      ),
    );

    // A rejected target can be suggested again.
    const resubmitted = await owner.request('/api/account/submissions', {
      method: 'POST',
      body: resourceDraft,
    });
    assert.equal(resubmitted.status, 201);
    assert.equal(
      (await readJson<AccountStateShape['submissions'][number]>(resubmitted))
        .status,
      'pending',
    );

    // Staff can list all listings, including hidden ones, to restore them.
    const created = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(99),
    });
    assert.equal(created.status, 201);
    const customServer = await readJson<PublicServerShape>(created);
    const hidden = await admin.request(
      `/api/admin/servers/${customServer.id}/visibility`,
      { method: 'PATCH', body: { hidden: true } },
    );
    assert.equal(hidden.status, 200);
    const adminServers = await admin.request('/api/admin/servers');
    assert.equal(adminServers.status, 200);
    const adminServersBody = await readJson<{
      servers: (PublicServerShape & { hidden: boolean })[];
    }>(adminServers);
    assert.equal(adminServersBody.servers.length, SEED_COUNT + 1);
    const hiddenCustom = adminServersBody.servers.find(
      (server) => server.id === customServer.id,
    );
    assert.equal(hiddenCustom?.hidden, true);

    assert.equal(
      (
        await admin.request('/api/admin/submissions/missing-id', {
          method: 'PATCH',
          body: { status: 'approved' },
        })
      ).status,
      404,
    );
  } finally {
    cleanup();
  }
});

test('account settings: change password and delete account', async () => {
  const { app, db, sent, cleanup } = setupApp();
  try {
    const anonymous = createClient(app, BASE, '198.51.100.170');
    assert.equal(
      (
        await anonymous.request('/api/account/password', {
          method: 'POST',
          body: {
            currentPassword: 'Correct-Horse-Battery-9',
            newPassword: 'New-Horse-Battery-42',
          },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await anonymous.request('/api/account', {
          method: 'DELETE',
          body: { password: 'Correct-Horse-Battery-9' },
        })
      ).status,
      401,
    );

    const owner = createClient(app, BASE, '198.51.100.171');
    await registerConfirmed(
      owner,
      sent,
      'settings@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.172',
    );
    const ownerRow = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('settings@example.com') as { id: string };

    const createdListing = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(51),
    });
    assert.equal(createdListing.status, 201);
    const ownedListing = await readJson<PublicServerShape>(createdListing);
    assert.equal(
      (
        await owner.request('/api/account/saved/project/P0nk%2FCosmic', {
          method: 'PUT',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.request('/api/account/saved/resource/cosmic-handbook', {
          method: 'PUT',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.request('/api/account/progress/pick-base', {
          method: 'PUT',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.request('/api/account/submissions', {
          method: 'POST',
          body: {
            kind: 'project',
            name: 'Settings Suggestion',
            repo: 'settings-org/suggestion',
            category: 'Developer tool',
            summary: 'A project suggestion used to test account deletion.',
          },
        })
      ).status,
      201,
    );
    // Models an older owner link on a seed row that deletion must clear.
    db.prepare('UPDATE servers SET owner_user_id = ? WHERE id = ?').run(
      ownerRow.id,
      'maplelegends',
    );

    // Wrong current password, weak passwords and email-based passwords fail.
    const wrongCurrent = await owner.request('/api/account/password', {
      method: 'POST',
      body: {
        currentPassword: 'Wrong-Password-123',
        newPassword: 'New-Horse-Battery-42',
      },
    });
    assert.equal(wrongCurrent.status, 400);
    assert.match(
      (await readJson<{ error: string }>(wrongCurrent)).error,
      /Current password is incorrect/,
    );
    const weak = await owner.request('/api/account/password', {
      method: 'POST',
      body: {
        currentPassword: 'Correct-Horse-Battery-9',
        newPassword: 'short',
      },
    });
    assert.equal(weak.status, 400);
    const emailBased = await owner.request('/api/account/password', {
      method: 'POST',
      body: {
        currentPassword: 'Correct-Horse-Battery-9',
        newPassword: 'Settings-Horse-42',
      },
    });
    assert.equal(emailBased.status, 400);
    assert.match(
      (await readJson<{ error: string }>(emailBased)).error,
      /email address/,
    );

    // A second session is revoked when the password changes.
    const secondDevice = createClient(app, BASE, '198.51.100.173');
    assert.equal(
      (
        await secondDevice.request('/api/auth/login', {
          method: 'POST',
          body: {
            email: 'settings@example.com',
            password: 'Correct-Horse-Battery-9',
          },
        })
      ).status,
      200,
    );
    const oldCookie = new Map(owner.cookies);
    const sessionCount = () =>
      Number(
        (
          db
            .prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?')
            .get(ownerRow.id) as { count: number }
        ).count,
      );
    const countAuthTokens = () =>
      Number(
        (
          db
            .prepare(
              'SELECT COUNT(*) AS count FROM auth_tokens WHERE user_id = ?',
            )
            .get(ownerRow.id) as { count: number }
        ).count,
      );
    db.prepare(
      'INSERT INTO auth_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    ).run(
      'password-change-token',
      ownerRow.id,
      'reset',
      Date.now(),
      Date.now() + 60 * 60 * 1000,
    );
    assert.equal(sessionCount(), 2);
    assert.equal(countAuthTokens(), 1);

    const changed = await owner.request('/api/account/password', {
      method: 'POST',
      body: {
        currentPassword: 'Correct-Horse-Battery-9',
        newPassword: 'New-Horse-Battery-42',
      },
    });
    assert.equal(changed.status, 200);
    assert.deepEqual(await readJson<{ ok: true }>(changed), { ok: true });
    assert.equal(sessionCount(), 1);
    assert.equal(countAuthTokens(), 0);
    assert.notDeepEqual([...owner.cookies], [...oldCookie]);

    const stale = createClient(app, BASE, '198.51.100.174');
    for (const [name, value] of oldCookie) stale.cookies.set(name, value);
    assert.equal((await stale.request('/api/account/state')).status, 401);
    assert.equal(
      (await secondDevice.request('/api/account/state')).status,
      401,
    );
    assert.equal((await owner.request('/api/account/state')).status, 200);

    assert.equal(
      (
        await anonymous.request('/api/auth/login', {
          method: 'POST',
          body: {
            email: 'settings@example.com',
            password: 'Correct-Horse-Battery-9',
          },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await anonymous.request('/api/auth/login', {
          method: 'POST',
          body: {
            email: 'settings@example.com',
            password: 'New-Horse-Battery-42',
          },
        })
      ).status,
      200,
    );

    // Password change and deletion attempts are rate limited per account.
    const limitClient = createClient(app, BASE, '198.51.100.175');
    await registerConfirmed(
      limitClient,
      sent,
      'settings-limit@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.176',
    );
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await limitClient.request('/api/account/password', {
        method: 'POST',
        body: {
          currentPassword: 'Wrong-Password-123',
          newPassword: 'New-Horse-Battery-42',
        },
      });
      assert.equal(response.status, 400);
    }
    const limitedPassword = await limitClient.request('/api/account/password', {
      method: 'POST',
      body: {
        currentPassword: 'Correct-Horse-Battery-9',
        newPassword: 'New-Horse-Battery-42',
      },
    });
    assert.equal(limitedPassword.status, 429);
    assert.match(
      (await readJson<{ error: string }>(limitedPassword)).error,
      /Too many password attempts/,
    );
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await limitClient.request('/api/account', {
        method: 'DELETE',
        body: { password: 'Wrong-Password-123' },
      });
      assert.equal(response.status, 400);
    }
    const limitedDelete = await limitClient.request('/api/account', {
      method: 'DELETE',
      body: { password: 'Correct-Horse-Battery-9' },
    });
    assert.equal(limitedDelete.status, 429);
    assert.match(
      (await readJson<{ error: string }>(limitedDelete)).error,
      /Too many account deletion attempts/,
    );

    // A wrong delete password keeps the account and its data.
    const wrongDelete = await owner.request('/api/account', {
      method: 'DELETE',
      body: { password: 'Wrong-Password-123' },
    });
    assert.equal(wrongDelete.status, 400);
    assert.match(
      (await readJson<{ error: string }>(wrongDelete)).error,
      /Password is incorrect/,
    );
    assert.equal((await owner.request('/api/account/state')).status, 200);

    db.prepare(
      'INSERT INTO auth_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    ).run(
      'delete-account-token',
      ownerRow.id,
      'reset',
      Date.now(),
      Date.now() + 60 * 60 * 1000,
    );
    assert.equal(countAuthTokens(), 1);

    const deleted = await owner.request('/api/account', {
      method: 'DELETE',
      body: { password: 'New-Horse-Battery-42' },
    });
    assert.equal(deleted.status, 200);
    assert.deepEqual(await readJson<{ ok: true }>(deleted), { ok: true });
    const clearedCookie = deleted.headers.getSetCookie().join('; ');
    assert.match(clearedCookie, /maplestack_session=;/);
    assert.match(clearedCookie, /max-age=0/i);

    // The account, its sessions and its data are gone.
    const countForUser = (table: string) =>
      Number(
        (
          db
            .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`)
            .get(ownerRow.id) as { count: number }
        ).count,
      );
    assert.equal(
      Number(
        (
          db
            .prepare('SELECT COUNT(*) AS count FROM users WHERE id = ?')
            .get(ownerRow.id) as { count: number }
        ).count,
      ),
      0,
    );
    assert.equal(countForUser('saved_items'), 0);
    assert.equal(countForUser('launch_progress'), 0);
    assert.equal(countForUser('submissions'), 0);
    assert.equal(countForUser('sessions'), 0);
    assert.equal(countForUser('auth_tokens'), 0);
    assert.equal((await owner.request('/api/account/state')).status, 401);
    assert.equal((await anonymous.request('/api/account/state')).status, 401);

    // Owned custom listings are deleted; seed rows stay with no owner link.
    assert.equal(
      Number(
        (
          db
            .prepare('SELECT COUNT(*) AS count FROM servers WHERE id = ?')
            .get(ownedListing.id) as { count: number }
        ).count,
      ),
      0,
    );
    const serverRows = db
      .prepare('SELECT id, owner_user_id, is_seed FROM servers')
      .all() as unknown as {
      id: string;
      owner_user_id: string | null;
      is_seed: number;
    }[];
    assert.equal(serverRows.length, SEED_COUNT);
    assert.ok(
      serverRows.every(
        (row) => row.is_seed === 1 && row.owner_user_id === null,
      ),
    );
    const toplist = await readJson<{ servers: PublicServerShape[] }>(
      await anonymous.request('/api/toplist'),
    );
    assert.equal(toplist.servers.length, SEED_COUNT);
    assert.ok(!toplist.servers.some((server) => server.id === ownedListing.id));

    // Other accounts are not touched.
    assert.equal(
      Number(
        (
          db
            .prepare('SELECT COUNT(*) AS count FROM users WHERE email = ?')
            .get('settings-limit@example.com') as { count: number }
        ).count,
      ),
      1,
    );
  } finally {
    cleanup();
  }
});

test('old database migration drops claims and verified while keeping rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-migration-test-'));
  const dbPath = join(dir, 'old.db');
  let migrated: ReturnType<typeof openDatabase> | null = null;
  try {
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        email_verified_at INTEGER
      );
      CREATE TABLE servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        website TEXT NOT NULL,
        version TEXT NOT NULL,
        era TEXT NOT NULL CHECK (era IN ('classic', 'postbb', 'modern')),
        rates TEXT,
        description TEXT NOT NULL,
        tags TEXT NOT NULL,
        online INTEGER,
        online_note TEXT,
        votes INTEGER NOT NULL DEFAULT 0,
        verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
        since TEXT,
        listed_year INTEGER NOT NULL,
        cover TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        is_seed INTEGER NOT NULL DEFAULT 0 CHECK (is_seed IN (0, 1)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_servers_website ON servers(lower(website));
      CREATE INDEX idx_servers_owner ON servers(owner_user_id);
      CREATE TABLE votes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        voter_hash TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE daily_stats (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        views INTEGER NOT NULL DEFAULT 0,
        clicks INTEGER NOT NULL DEFAULT 0,
        votes INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (server_id, day)
      );
      CREATE TABLE view_seen (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        visitor_hash TEXT NOT NULL,
        day TEXT NOT NULL,
        PRIMARY KEY (server_id, visitor_hash, day)
      );
      CREATE TABLE claims (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, user_id)
      );
    `);
    const now = 1_700_000_000_000;
    legacy
      .prepare(
        'INSERT INTO users (id, email, password_hash, created_at, email_verified_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('legacy-user', 'legacy@example.com', 'hash', now, now);
    const insertServer = legacy.prepare(`
      INSERT INTO servers (
        id, name, website, version, era, rates, description, tags,
        online, online_note, votes, verified, since, listed_year, cover,
        sort_order, owner_user_id, is_seed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertServer.run(
      'legacy-seed',
      'Legacy Seed',
      'https://legacy-seed.example',
      'v62',
      'classic',
      null,
      'Legacy seed server description for the migration test.',
      '["Classic"]',
      10,
      null,
      5,
      1,
      null,
      2015,
      'gold',
      100,
      null,
      1,
      now,
      now,
    );
    insertServer.run(
      'legacy-owner',
      'Legacy Owner',
      'https://legacy-owner.example',
      'v83',
      'classic',
      null,
      'Legacy owner server description for the migration test.',
      '["Classic"]',
      null,
      null,
      0,
      0,
      null,
      2026,
      'ocean',
      101,
      'legacy-user',
      0,
      now,
      now,
    );
    legacy
      .prepare(
        'INSERT INTO votes (server_id, voter_hash, ip_hash, created_at) VALUES (?, ?, ?, ?)',
      )
      .run('legacy-seed', 'voter', 'ip', now);
    legacy
      .prepare(
        'INSERT INTO daily_stats (server_id, day, views, clicks, votes) VALUES (?, ?, ?, ?, ?)',
      )
      .run('legacy-owner', '2026-12-18', 3, 1, 0);
    legacy
      .prepare(
        'INSERT INTO view_seen (server_id, visitor_hash, day) VALUES (?, ?, ?)',
      )
      .run('legacy-seed', 'visitor', '2026-12-18');
    legacy
      .prepare(
        'INSERT INTO claims (server_id, user_id, token, created_at) VALUES (?, ?, ?, ?)',
      )
      .run('legacy-seed', 'legacy-user', 'legacy-token', now);
    legacy.close();

    migrated = openDatabase(dbPath);
    const columns = migrated
      .prepare('PRAGMA table_info(servers)')
      .all() as unknown as { name: string }[];
    assert.ok(!columns.some((column) => column.name === 'verified'));
    assert.ok(columns.some((column) => column.name === 'hidden_at'));

    const rows = migrated
      .prepare(
        "SELECT id, owner_user_id, hidden_at FROM servers WHERE id IN ('legacy-seed', 'legacy-owner') ORDER BY id",
      )
      .all() as unknown as {
      id: string;
      owner_user_id: string | null;
      hidden_at: number | null;
    }[];
    assert.deepEqual(
      rows.map((row) => ({ ...row })),
      [
        { id: 'legacy-owner', owner_user_id: 'legacy-user', hidden_at: null },
        { id: 'legacy-seed', owner_user_id: null, hidden_at: null },
      ],
    );
    const total = migrated
      .prepare('SELECT COUNT(*) AS count FROM servers')
      .get() as { count: number };
    assert.equal(Number(total.count), SEED_COUNT + 2);

    assert.equal(
      migrated
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'claims'",
        )
        .get(),
      undefined,
    );
    assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(
      Number(
        (
          migrated
            .prepare('SELECT COUNT(*) AS count FROM votes WHERE server_id = ?')
            .get('legacy-seed') as { count: number }
        ).count,
      ),
      1,
    );
    assert.equal(
      Number(
        (
          migrated
            .prepare(
              'SELECT COUNT(*) AS count FROM daily_stats WHERE server_id = ?',
            )
            .get('legacy-owner') as { count: number }
        ).count,
      ),
      1,
    );
    assert.equal(
      Number(
        (
          migrated
            .prepare(
              'SELECT COUNT(*) AS count FROM view_seen WHERE server_id = ?',
            )
            .get('legacy-seed') as { count: number }
        ).count,
      ),
      1,
    );
    assert.equal(
      Number(
        (
          migrated.prepare('PRAGMA foreign_keys').get() as {
            foreign_keys: number;
          }
        ).foreign_keys,
      ),
      1,
    );
    migrated.close();
    migrated = null;

    // Reopening a migrated database is a safe no-op.
    const reopened = openDatabase(dbPath);
    const reopenedTotal = reopened
      .prepare('SELECT COUNT(*) AS count FROM servers')
      .get() as { count: number };
    assert.equal(Number(reopenedTotal.count), SEED_COUNT + 2);
    reopened.close();
  } finally {
    try {
      migrated?.close();
    } catch {
      // Ignore a database that is already closed.
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('confirmation links expire, resends replace older links and are rate limited', async () => {
  const { app, db, sent, cleanup } = setupApp();
  try {
    const client = createClient(app, BASE, '198.51.100.61');
    const registered = await register(
      client,
      'confirm-test@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.62',
    );
    assert.equal(registered.status, 201);
    const firstToken = extractToken(
      latestEmail(sent, 'confirm-test@example.com', 'confirm').text,
      'confirm',
    );

    const resend = await client.request('/api/auth/confirm/resend', {
      method: 'POST',
      body: { email: 'confirm-test@example.com' },
      ip: '198.51.100.63',
    });
    assert.equal(resend.status, 202);
    assert.match(
      (await readJson<{ message: string }>(resend)).message,
      /new link is on the way/,
    );
    assert.equal(sent.length, 2);
    const secondToken = extractToken(
      latestEmail(sent, 'confirm-test@example.com', 'confirm').text,
      'confirm',
    );
    assert.notEqual(secondToken, firstToken);

    const oldLink = await confirmEmailWithToken(
      client,
      firstToken,
      '198.51.100.64',
    );
    assert.equal(oldLink.status, 400);

    for (let index = 0; index < 2; index += 1) {
      const again = await client.request('/api/auth/confirm/resend', {
        method: 'POST',
        body: { email: 'confirm-test@example.com' },
        ip: '198.51.100.63',
      });
      assert.equal(again.status, 202);
    }
    const fourth = await client.request('/api/auth/confirm/resend', {
      method: 'POST',
      body: { email: 'confirm-test@example.com' },
      ip: '198.51.100.63',
    });
    assert.equal(fourth.status, 429);
    assert.ok(Number(fourth.headers.get('retry-after')) > 0);
    assert.match(
      (await readJson<{ error: string }>(fourth)).error,
      /Too many email requests\. Try again in/,
    );

    const validToken = extractToken(
      latestEmail(sent, 'confirm-test@example.com', 'confirm').text,
      'confirm',
    );
    const confirmAsReset = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: validToken, password: 'Fresh-Password-2026' },
      ip: '198.51.100.75',
    });
    assert.equal(confirmAsReset.status, 400);
    const confirmed = await confirmEmailWithToken(
      client,
      validToken,
      '198.51.100.65',
    );
    assert.equal(confirmed.status, 200);
    assert.ok(client.cookies.has('maplestack_session'));

    // A verified account gets the same generic reply and no new email.
    const verifiedClient = createClient(app, BASE, '198.51.100.66');
    await registerConfirmed(
      verifiedClient,
      sent,
      'verified@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.67',
      '198.51.100.68',
    );
    const mailCount = sent.length;
    const verifiedResend = await verifiedClient.request(
      '/api/auth/confirm/resend',
      {
        method: 'POST',
        body: { email: 'verified@example.com' },
        ip: '198.51.100.69',
      },
    );
    assert.equal(verifiedResend.status, 202);
    assert.equal(sent.length, mailCount);

    const unknownResend = await client.request('/api/auth/confirm/resend', {
      method: 'POST',
      body: { email: 'nobody@example.com' },
      ip: '198.51.100.70',
    });
    assert.equal(unknownResend.status, 202);
    assert.equal(sent.length, mailCount);

    for (let index = 0; index < 5; index += 1) {
      const response = await client.request('/api/auth/confirm/resend', {
        method: 'POST',
        body: { email: `unknown-${index}@example.com` },
        ip: '198.51.100.71',
      });
      assert.equal(response.status, 202);
    }
    const ipBlocked = await client.request('/api/auth/confirm/resend', {
      method: 'POST',
      body: { email: 'unknown-ip@example.com' },
      ip: '198.51.100.71',
    });
    assert.equal(ipBlocked.status, 429);

    // An expired confirmation link fails.
    const expiredClient = createClient(app, BASE, '198.51.100.72');
    const expiredRegistration = await register(
      expiredClient,
      'expired@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.73',
    );
    assert.equal(expiredRegistration.status, 201);
    const expiredToken = extractToken(
      latestEmail(sent, 'expired@example.com', 'confirm').text,
      'confirm',
    );
    db.prepare(
      'UPDATE auth_tokens SET expires_at = 1 WHERE user_id = (SELECT id FROM users WHERE email = ?)',
    ).run('expired@example.com');
    const expiredConfirm = await confirmEmailWithToken(
      expiredClient,
      expiredToken,
      '198.51.100.74',
    );
    assert.equal(expiredConfirm.status, 400);
    assert.match(
      (await readJson<{ error: string }>(expiredConfirm)).error,
      /invalid or has expired/,
    );
  } finally {
    cleanup();
  }
});

test('password reset tokens are single use, expire and revoke old sessions', async () => {
  const { app, db, sent, cleanup } = setupApp();
  try {
    const client = createClient(app, BASE, '198.51.100.81');
    await registerConfirmed(
      client,
      sent,
      'reset-owner@example.com',
      'Old-Password-2026',
      '198.51.100.82',
      '198.51.100.83',
    );

    const otherDevice = createClient(app, BASE, '198.51.100.84');
    const oldDeviceLogin = await otherDevice.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'reset-owner@example.com', password: 'Old-Password-2026' },
      ip: '198.51.100.85',
    });
    assert.equal(oldDeviceLogin.status, 200);
    assert.equal((await otherDevice.request('/api/account/state')).status, 200);

    const sentBeforeUnknown = sent.length;
    const unknownForgot = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'missing@example.com' },
      ip: '198.51.100.86',
    });
    assert.equal(unknownForgot.status, 202);
    assert.equal(sent.length, sentBeforeUnknown);
    assert.match(
      (await readJson<{ message: string }>(unknownForgot)).message,
      /If an account exists/,
    );

    const forgot = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'reset-owner@example.com' },
      ip: '198.51.100.87',
    });
    assert.equal(forgot.status, 202);
    const firstResetMail = latestEmail(
      sent,
      'reset-owner@example.com',
      'reset',
    );
    assert.match(firstResetMail.subject, /Reset your MapleStack password/);
    assert.match(
      firstResetMail.text,
      /http:\/\/localhost:3000\/account\/reset\?token=[A-Za-z0-9_-]{43}/,
    );
    assert.match(firstResetMail.text, /works once and expires in 1 hour/);
    const firstResetToken = extractToken(firstResetMail.text, 'reset');

    const resetAsConfirm = await confirmEmailWithToken(
      client,
      firstResetToken,
      '198.51.100.112',
    );
    assert.equal(resetAsConfirm.status, 400);

    const badReset = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: 'bad', password: 'Fresh-Password-2026' },
      ip: '198.51.100.88',
    });
    assert.equal(badReset.status, 400);
    const wrongReset = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: 'A'.repeat(43), password: 'Fresh-Password-2026' },
      ip: '198.51.100.89',
    });
    assert.equal(wrongReset.status, 400);
    assert.match(
      (await readJson<{ error: string }>(wrongReset)).error,
      /invalid or has expired/,
    );
    const weakReset = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: firstResetToken, password: 'short' },
      ip: '198.51.100.90',
    });
    assert.equal(weakReset.status, 400);
    const emailPartReset = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: firstResetToken, password: 'my-reset-owner-pass-2026' },
      ip: '198.51.100.91',
    });
    assert.equal(emailPartReset.status, 400);
    assert.match(
      (await readJson<{ error: string }>(emailPartReset)).error,
      /email address/,
    );

    const forgotAgain = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'reset-owner@example.com' },
      ip: '198.51.100.92',
    });
    assert.equal(forgotAgain.status, 202);
    const secondResetToken = extractToken(
      latestEmail(sent, 'reset-owner@example.com', 'reset').text,
      'reset',
    );
    assert.notEqual(secondResetToken, firstResetToken);

    const replaced = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: firstResetToken, password: 'Fresh-Password-2026' },
      ip: '198.51.100.93',
    });
    assert.equal(replaced.status, 400);

    const reset = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: secondResetToken, password: 'Fresh-Password-2026' },
      ip: '198.51.100.94',
    });
    assert.equal(reset.status, 200);
    assert.equal(
      (await readJson<{ user: { email: string } }>(reset)).user.email,
      'reset-owner@example.com',
    );
    assert.ok(client.cookies.has('maplestack_session'));
    assert.equal((await client.request('/api/account/state')).status, 200);

    // Old sessions on other devices are signed out.
    assert.equal((await otherDevice.request('/api/account/state')).status, 401);

    const reused = await client.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: secondResetToken, password: 'Another-Fresh-Pass-2026' },
      ip: '198.51.100.95',
    });
    assert.equal(reused.status, 400);

    const oldPassword = await client.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'reset-owner@example.com', password: 'Old-Password-2026' },
      ip: '198.51.100.96',
    });
    assert.equal(oldPassword.status, 401);
    const freshLogin = createClient(app, BASE, '198.51.100.97');
    const freshLoginResponse = await freshLogin.request('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'reset-owner@example.com',
        password: 'Fresh-Password-2026',
      },
      ip: '198.51.100.98',
    });
    assert.equal(freshLoginResponse.status, 200);
    assert.equal((await freshLogin.request('/api/account/state')).status, 200);

    // A reset link also confirms an unverified email address.
    const unconfirmed = createClient(app, BASE, '198.51.100.99');
    const unconfirmedRegistration = await register(
      unconfirmed,
      'unconfirmed@example.com',
      'Initial-Pass-2026',
      '198.51.100.100',
    );
    assert.equal(unconfirmedRegistration.status, 201);
    const unconfirmedForgot = await unconfirmed.request(
      '/api/auth/password/forgot',
      {
        method: 'POST',
        body: { email: 'unconfirmed@example.com' },
        ip: '198.51.100.101',
      },
    );
    assert.equal(unconfirmedForgot.status, 202);
    const unconfirmedToken = extractToken(
      latestEmail(sent, 'unconfirmed@example.com', 'reset').text,
      'reset',
    );
    const unconfirmedReset = await unconfirmed.request(
      '/api/auth/password/reset',
      {
        method: 'POST',
        body: { token: unconfirmedToken, password: 'Recovered-Pass-2026' },
        ip: '198.51.100.102',
      },
    );
    assert.equal(unconfirmedReset.status, 200);
    assert.equal((await unconfirmed.request('/api/account/state')).status, 200);
    const unconfirmedLogin = createClient(app, BASE, '198.51.100.103');
    const unconfirmedLoginResponse = await unconfirmedLogin.request(
      '/api/auth/login',
      {
        method: 'POST',
        body: {
          email: 'unconfirmed@example.com',
          password: 'Recovered-Pass-2026',
        },
        ip: '198.51.100.104',
      },
    );
    assert.equal(unconfirmedLoginResponse.status, 200);

    // An expired reset link fails.
    const expiredClient = createClient(app, BASE, '198.51.100.105');
    const expiredRegistration = await register(
      expiredClient,
      'expired-reset@example.com',
      'Start-Pass-2026',
      '198.51.100.106',
    );
    assert.equal(expiredRegistration.status, 201);
    const expiredForgot = await expiredClient.request(
      '/api/auth/password/forgot',
      {
        method: 'POST',
        body: { email: 'expired-reset@example.com' },
        ip: '198.51.100.107',
      },
    );
    assert.equal(expiredForgot.status, 202);
    const expiredToken = extractToken(
      latestEmail(sent, 'expired-reset@example.com', 'reset').text,
      'reset',
    );
    db.prepare(
      'UPDATE auth_tokens SET expires_at = 1 WHERE user_id = (SELECT id FROM users WHERE email = ?)',
    ).run('expired-reset@example.com');
    const expiredReset = await expiredClient.request(
      '/api/auth/password/reset',
      {
        method: 'POST',
        body: { token: expiredToken, password: 'Fresh-Pass-2026' },
        ip: '198.51.100.108',
      },
    );
    assert.equal(expiredReset.status, 400);
    assert.match(
      (await readJson<{ error: string }>(expiredReset)).error,
      /invalid or has expired/,
    );

    // Forgot rate limits: three per email, five per IP.
    for (let index = 0; index < 3; index += 1) {
      const response = await client.request('/api/auth/password/forgot', {
        method: 'POST',
        body: { email: 'ratelimit@example.com' },
        ip: '198.51.100.109',
      });
      assert.equal(response.status, 202);
    }
    const emailBlocked = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'ratelimit@example.com' },
      ip: '198.51.100.110',
    });
    assert.equal(emailBlocked.status, 429);
    for (let index = 0; index < 5; index += 1) {
      const response = await client.request('/api/auth/password/forgot', {
        method: 'POST',
        body: { email: `unknown-reset-${index}@example.com` },
        ip: '198.51.100.111',
      });
      assert.equal(response.status, 202);
    }
    const ipBlocked = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'unknown-reset-ip@example.com' },
      ip: '198.51.100.111',
    });
    assert.equal(ipBlocked.status, 429);
  } finally {
    cleanup();
  }
});

test('ADMIN_EMAILS normalizes addresses and rejects invalid values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-admin-config-'));
  try {
    const base = {
      NODE_ENV: 'development',
      DATABASE_PATH: join(dir, 'config.db'),
      APP_SECRET: SECRET,
      APP_BASE_URL: 'http://localhost:3000',
      EMAIL_FROM: 'MapleStack <noreply@localhost>',
      RESEND_API_KEY: '',
    };
    withEnv(
      {
        ...base,
        ADMIN_EMAILS:
          ' Admin@Example.com , ops@example.com, admin@example.com ',
      },
      () => {
        const config = loadConfig();
        assert.deepEqual(config.adminEmails, [
          'admin@example.com',
          'ops@example.com',
        ]);
        assert.equal(isAdminEmail(' ADMIN@EXAMPLE.COM ', config), true);
        assert.equal(isAdminEmail('user@example.com', config), false);
      },
    );
    withEnv({ ...base, ADMIN_EMAILS: '' }, () => {
      assert.deepEqual(loadConfig().adminEmails, []);
    });
    withEnv(
      { ...base, ADMIN_EMAILS: 'admin@example.com, not-an-email' },
      () => {
        assert.throws(
          () => loadConfig(),
          /ADMIN_EMAILS must be a comma-separated list of valid email addresses/,
        );
      },
    );
    withEnv(
      {
        ...base,
        NODE_ENV: 'production',
        APP_BASE_URL: 'https://maple.example',
        RESEND_API_KEY: 're_test_key',
        EMAIL_FROM: 'MapleStack <noreply@maple.example>',
        ADMIN_EMAILS: 'bad@',
      },
      () => {
        assert.throws(
          () => loadConfig(),
          /ADMIN_EMAILS must be a comma-separated list of valid email addresses/,
        );
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('production config and HTTPS cookie/origin protections', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-api-prod-'));
  const databasePath = join(dir, 'prod.db');
  try {
    const envBase = {
      NODE_ENV: 'production',
      DATABASE_PATH: databasePath,
      PORT: '3000',
      HOST: '',
      APP_ORIGINS: '',
      TRUST_PROXY: undefined,
      APP_BASE_URL: undefined,
      EMAIL_FROM: undefined,
      RESEND_API_KEY: undefined,
    };

    withEnv({ ...envBase, APP_SECRET: undefined }, () => {
      assert.throws(() => loadConfig(), /APP_SECRET is required in production/);
    });
    withEnv({ ...envBase, APP_SECRET: 'too-short' }, () => {
      assert.throws(() => loadConfig(), /at least 32 characters/);
    });
    withEnv(
      {
        ...envBase,
        APP_SECRET: SECRET,
        EMAIL_FROM: 'MapleStack <noreply@maple.example>',
        RESEND_API_KEY: 're_test_key',
      },
      () => {
        assert.throws(
          () => loadConfig(),
          /APP_BASE_URL is required in production/,
        );
      },
    );
    withEnv(
      {
        ...envBase,
        APP_SECRET: SECRET,
        APP_BASE_URL: 'http://maple.example',
        EMAIL_FROM: 'MapleStack <noreply@maple.example>',
        RESEND_API_KEY: 're_test_key',
      },
      () => {
        assert.throws(() => loadConfig(), /APP_BASE_URL must use https/);
      },
    );
    withEnv(
      {
        ...envBase,
        APP_SECRET: SECRET,
        APP_BASE_URL: 'https://maple.example',
        EMAIL_FROM: 'MapleStack <noreply@maple.example>',
      },
      () => {
        assert.throws(
          () => loadConfig(),
          /RESEND_API_KEY is required in production/,
        );
      },
    );
    withEnv(
      {
        ...envBase,
        APP_SECRET: SECRET,
        APP_BASE_URL: 'https://maple.example',
        RESEND_API_KEY: 're_test_key',
      },
      () => {
        assert.throws(
          () => loadConfig(),
          /EMAIL_FROM is required in production/,
        );
      },
    );

    const prodConfig = withEnv(
      {
        ...envBase,
        APP_SECRET: SECRET,
        APP_ORIGINS: ' https://preview.example , https://two.example ',
        APP_BASE_URL: 'https://maple.example/',
        EMAIL_FROM: 'MapleStack <noreply@maple.example>',
        RESEND_API_KEY: 're_test_key',
      },
      () => {
        const config = loadConfig();
        assert.equal(config.isProduction, true);
        assert.equal(config.secureCookies, true);
        assert.equal(config.trustProxy, false);
        assert.equal(config.host, '0.0.0.0');
        assert.equal(config.port, 3000);
        assert.equal(config.sessionCookieName, '__Host-maplestack_session');
        assert.equal(config.voterCookieName, '__Host-maplestack_voter');
        assert.equal(config.appBaseUrl, 'https://maple.example');
        assert.equal(config.emailFrom, 'MapleStack <noreply@maple.example>');
        assert.equal(config.resendApiKey, 're_test_key');
        assert.deepEqual(config.allowedOrigins, [
          'https://preview.example',
          'https://two.example',
        ]);
        return config;
      },
    );

    const prod = setupApp({
      ...prodConfig,
      databasePath,
      serveFrontend: false,
    });
    try {
      const client = createClient(prod.app, 'https://maple.example', undefined);
      const health = await client.request('/api/health');
      assert.equal(health.status, 200);
      assert.match(
        health.headers.get('strict-transport-security') ?? '',
        /max-age=31536000/,
      );
      const healthCsp = health.headers.get('content-security-policy') ?? '';
      assert.match(
        healthCsp,
        /(?:^|;\s*)connect-src 'self' https:\/\/api\.github\.com(?:;|$)/,
      );

      const registered = await client.request('/api/auth/register', {
        method: 'POST',
        body: {
          email: 'prod@example.com',
          password: 'Correct-Horse-Battery-9',
        },
      });
      assert.equal(registered.status, 201);
      assert.equal(registered.headers.getSetCookie().length, 0);
      const registeredBody = await readJson<{ user: { email: string } }>(
        registered,
      );
      assert.equal(registeredBody.user.email, 'prod@example.com');
      assert.equal(prod.sent.length, 1);
      const confirmMail = latestEmail(prod.sent, 'prod@example.com', 'confirm');
      assert.match(
        confirmMail.text,
        /https:\/\/maple\.example\/account\/confirm\?token=[A-Za-z0-9_-]{43}/,
      );

      const confirmed = await confirmEmailWithToken(
        client,
        extractToken(confirmMail.text, 'confirm'),
      );
      assert.equal(confirmed.status, 200);
      const setCookie = confirmed.headers.getSetCookie().join('\n');
      assert.match(setCookie, /__Host-maplestack_session=/);
      assert.match(setCookie, /Secure/i);
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.match(setCookie, /Path=\//i);
      assert.match(
        confirmed.headers.get('strict-transport-security') ?? '',
        /max-age=31536000/,
      );
      assert.equal((await client.request('/api/account/state')).status, 200);

      const httpOrigin = await client.request('/api/auth/logout', {
        method: 'POST',
        origin: 'http://maple.example',
      });
      assert.equal(httpOrigin.status, 403);

      const foreignOrigin = await client.request('/api/auth/logout', {
        method: 'POST',
        origin: 'https://evil.example',
      });
      assert.equal(foreignOrigin.status, 403);
    } finally {
      prod.cleanup();
    }

    const trusted = setupApp({
      ...prodConfig,
      databasePath: join(dir, 'trusted.db'),
      allowedOrigins: ['https://preview.example'],
    });
    try {
      const client = createClient(
        trusted.app,
        'https://internal.example',
        undefined,
      );
      const allowed = await client.request('/api/auth/logout', {
        method: 'POST',
        origin: 'https://preview.example',
      });
      assert.equal(allowed.status, 200);
    } finally {
      trusted.cleanup();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function githubRepo(
  overrides: Record<string, unknown> & { full_name: string },
): Record<string, unknown> {
  return {
    name: overrides.full_name.split('/')[1] ?? 'repo',
    description: '',
    topics: [],
    stargazers_count: 5,
    forks_count: 1,
    open_issues_count: 0,
    language: 'TypeScript',
    license: { spdx_id: 'MIT' },
    created_at: '2025-01-02T00:00:00Z',
    pushed_at: '2026-12-01T00:00:00Z',
    archived: false,
    fork: false,
    homepage: 'https://example.com',
    ...overrides,
  };
}

function fakeGitHubFetch(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
): {
  fetchImpl: typeof fetch;
  calls: { url: URL; headers: Headers }[];
} {
  const calls: { url: URL; headers: Headers }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    calls.push({ url, headers: new Headers(init?.headers) });
    return handler(url, init);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test('GitHub discovery scans, dedupes and feeds the admin review queue', async () => {
  const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
  const items = [
    githubRepo({
      full_name: 'acme/maple-wz-tool',
      description:
        'A MapleStory WZ archive editor for custom client data and maps.',
      topics: ['maplestory', 'wz-editor'],
      stargazers_count: 42,
      language: 'C#',
    }),
    githubRepo({
      full_name: 'P0nk/Cosmic',
      description: 'MapleStory v83 server emulator',
      topics: ['maplestory'],
    }),
    githubRepo({
      full_name: 'forked/MapleStory-Client',
      description: 'MapleStory v83 client fork',
      fork: true,
      topics: ['maplestory'],
    }),
    githubRepo({
      full_name: 'recipes/maple-syrup',
      description: 'Maple syrup recipes for breakfast.',
      topics: ['cooking'],
    }),
    githubRepo({
      full_name: 'lists/awesome-maplestory',
      description: 'A curated list of MapleStory resources and tools.',
      topics: ['maplestory'],
    }),
    githubRepo({
      full_name: 'org/maple-server',
      description: 'An open-source v83 MapleStory server emulator.',
      topics: ['maplestory', 'v83'],
      stargazers_count: 17,
    }),
    githubRepo({
      full_name: 'org/maple-ai',
      description: 'An LLM agent for MapleStory server operators.',
      topics: ['maplestory', 'ai'],
      stargazers_count: 9,
    }),
    githubRepo({
      full_name: 'bots/MapleStoryAutoLevelUp',
      description: 'A MapleStory auto leveling bot and trainer.',
      topics: ['maplestory'],
      stargazers_count: 500,
    }),
  ];
  const { fetchImpl, calls } = fakeGitHubFetch(
    () =>
      new Response(JSON.stringify({ items }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const { app, sent, cleanup } = setupApp(
    { adminEmails: ['admin@example.com'] },
    {
      discovery: {
        fetchImpl,
        now: () => nowMs,
        auto: false,
        token: 'gh-test-token',
      },
    },
  );
  try {
    const admin = createClient(app, BASE, '198.51.100.200');
    await registerConfirmed(
      admin,
      sent,
      'admin@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.201',
    );
    const owner = createClient(app, BASE, '198.51.100.202');
    await registerConfirmed(
      owner,
      sent,
      'viewer@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.203',
    );

    const publicBefore = await createClient(
      app,
      BASE,
      '198.51.100.204',
    ).request('/api/projects');
    assert.equal(publicBefore.status, 200);
    const publicBeforeBody = await readJson<ProjectsResponse>(publicBefore);
    assert.equal(publicBeforeBody.statsUpdatedAt, null);
    assert.deepEqual(
      publicBeforeBody.projects.map((project) => project.repo),
      PROJECTS.map((project) => project.repo),
    );
    assert.equal(
      (await owner.request('/api/admin/project-candidates')).status,
      403,
    );
    assert.equal(
      (
        await owner.request('/api/admin/project-candidates/scan', {
          method: 'POST',
        })
      ).status,
      403,
    );

    const firstScan = await admin.request(
      '/api/admin/project-candidates/scan',
      { method: 'POST' },
    );
    assert.equal(firstScan.status, 200);
    const firstScanBody = await readJson<{
      scan: DiscoveryScanSummary;
    }>(firstScan);
    assert.equal(firstScanBody.scan.status, 'ok');
    assert.equal(firstScanBody.scan.added, 3);
    assert.equal(firstScanBody.scan.matched, 3);
    assert.equal(firstScanBody.scan.existing, 1);
    assert.equal(firstScanBody.scan.fetched, 8);
    assert.equal(calls.length, 4);
    assert.ok(
      calls.every(
        (call) => call.headers.get('authorization') === 'Bearer gh-test-token',
      ),
    );
    assert.ok(
      calls.some(
        (call) => call.url.searchParams.get('q') === 'topic:maplestory',
      ),
    );
    assert.ok(
      calls.every((call) => call.url.origin === 'https://api.github.com'),
    );

    const pending = await admin.request(
      '/api/admin/project-candidates?status=pending',
    );
    assert.equal(pending.status, 200);
    const pendingBody = await readJson<ProjectCandidatesResponse>(pending);
    assert.equal(pendingBody.candidates.length, 3);
    assert.deepEqual(pendingBody.counts, {
      pending: 3,
      approved: 0,
      rejected: 0,
    });
    assert.equal(pendingBody.intervalHours, 1);
    assert.equal(pendingBody.hasToken, true);
    assert.equal(pendingBody.scan?.added, 3);
    const wz = pendingBody.candidates.find(
      (candidate) => candidate.repo === 'acme/maple-wz-tool',
    );
    assert.ok(wz, 'expected the WZ tool candidate');
    assert.equal(wz.category, 'Developer tool');
    assert.equal(wz.version, 'WZ toolkit');
    assert.equal(wz.stats.stars, 42);
    assert.equal(wz.stats.language, 'C#');
    assert.ok(wz.tags.includes('GitHub find'));
    const serverCandidate = pendingBody.candidates.find(
      (candidate) => candidate.repo === 'org/maple-server',
    );
    assert.equal(serverCandidate?.category, 'Server emulator');
    assert.equal(serverCandidate?.version, 'v83');
    const aiCandidate = pendingBody.candidates.find(
      (candidate) => candidate.repo === 'org/maple-ai',
    );
    assert.equal(aiCandidate?.category, 'AI & research');

    const secondScan = await admin.request(
      '/api/admin/project-candidates/scan',
      { method: 'POST' },
    );
    assert.equal(secondScan.status, 200);
    const secondBody = await readJson<{ scan: DiscoveryScanSummary }>(
      secondScan,
    );
    assert.equal(secondBody.scan.added, 0);
    assert.equal(secondBody.scan.existing, 4);

    const approvedRes = await admin.request(
      `/api/admin/project-candidates/${wz.id}`,
      { method: 'PATCH', body: { status: 'approved', category: 'Library' } },
    );
    assert.equal(approvedRes.status, 200);
    const approved = await readJson<DiscoveredProjectCandidate>(approvedRes);
    assert.equal(approved.status, 'approved');
    assert.equal(approved.category, 'Library');
    assert.ok(approved.reviewedAt);

    const publicAfter = await createClient(app, BASE, '198.51.100.205').request(
      '/api/projects',
    );
    assert.equal(publicAfter.status, 200);
    const publicBody = await readJson<ProjectsResponse>(publicAfter);
    assert.equal(publicBody.projects.length, PROJECTS.length + 1);
    const live = publicBody.projects.find(
      (project) => project.repo === 'acme/maple-wz-tool',
    );
    assert.ok(live, 'expected one approved discovered project');
    assert.equal(live.repo, 'acme/maple-wz-tool');
    assert.equal(live.category, 'Library');
    assert.equal(live.owner, 'acme');
    assert.equal(live.stats.stars, 42);
    assert.equal(live.stats.homepage, 'https://example.com/');
    assert.ok(live.goodFor.length > 0);

    const savedApproved = await owner.request(
      '/api/account/saved/project/acme%2Fmaple-wz-tool',
      { method: 'PUT' },
    );
    assert.equal(savedApproved.status, 200);
    assert.deepEqual(
      (await readJson<AccountStateShape>(savedApproved)).saved.projects,
      ['acme/maple-wz-tool'],
    );
    const savedPending = await owner.request(
      '/api/account/saved/project/org%2Fmaple-server',
      { method: 'PUT' },
    );
    assert.equal(savedPending.status, 400);

    const merge = await owner.request('/api/account/merge', {
      method: 'POST',
      body: {
        projects: ['ACME/MAPLE-WZ-TOOL', 'org/maple-server'],
        resources: [],
        progress: [],
      },
    });
    assert.equal(merge.status, 200);
    assert.deepEqual(
      (await readJson<AccountStateShape>(merge)).saved.projects,
      ['acme/maple-wz-tool'],
    );

    const duplicateSubmission = await owner.request(
      '/api/account/submissions',
      {
        method: 'POST',
        body: {
          kind: 'project',
          name: 'WZ Tool',
          repo: 'https://github.com/acme/maple-wz-tool',
          category: 'Developer tool',
          summary:
            'A useful MapleStory WZ archive editor for custom client data.',
        },
      },
    );
    assert.equal(duplicateSubmission.status, 409);
    assert.match(
      (await readJson<{ error: string }>(duplicateSubmission)).error,
      /already in the catalog/,
    );

    assert.ok(serverCandidate, 'expected the server candidate');
    const rejected = await admin.request(
      `/api/admin/project-candidates/${serverCandidate.id}`,
      { method: 'PATCH', body: { status: 'rejected' } },
    );
    assert.equal(rejected.status, 200);
    const allBody = await readJson<ProjectCandidatesResponse>(
      await admin.request('/api/admin/project-candidates'),
    );
    assert.deepEqual(allBody.counts, {
      pending: 1,
      approved: 1,
      rejected: 1,
    });

    const removed = await admin.request(
      `/api/admin/project-candidates/${wz.id}`,
      { method: 'PATCH', body: { status: 'rejected' } },
    );
    assert.equal(removed.status, 200);
    const publicEmpty = await readJson<ProjectsResponse>(
      await createClient(app, BASE, '198.51.100.206').request('/api/projects'),
    );
    assert.equal(publicEmpty.projects.length, PROJECTS.length);
    assert.equal(
      publicEmpty.projects.some(
        (project) => project.repo === 'acme/maple-wz-tool',
      ),
      false,
    );
    assert.deepEqual(
      (
        await readJson<AccountStateShape>(
          await owner.request('/api/account/state'),
        )
      ).saved.projects,
      [],
    );
    assert.equal(
      (
        await owner.request('/api/account/saved/project/acme%2Fmaple-wz-tool', {
          method: 'PUT',
        })
      ).status,
      400,
    );
  } finally {
    cleanup();
  }
});

test('GitHub discovery kicks automatically when due and reports errors', async () => {
  let nowMs = Date.parse('2026-12-20T00:00:00.000Z');
  const intervalMs = DISCOVERY_INTERVAL_MS;
  assert.equal(intervalMs, 60 * 60 * 1000);
  let mode: 'ok' | 'error' = 'ok';
  let round = 0;
  const { fetchImpl, calls } = fakeGitHubFetch((url) => {
    if (mode === 'error') {
      return new Response('{}', {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }
    round += 1;
    const items =
      url.searchParams.get('q') === 'topic:maplestory'
        ? [
            githubRepo({
              full_name: 'new/maple-wz-lib',
              description: 'A MapleStory WZ parsing library for server tools.',
              topics: ['maplestory', 'library'],
              stargazers_count: 3,
            }),
            ...(round > 4
              ? [
                  githubRepo({
                    full_name: 'new/maple-helper',
                    description:
                      'A helper launcher for MapleStory v83 clients.',
                    topics: ['maplestory', 'client'],
                  }),
                ]
              : []),
          ]
        : [];
    return new Response(JSON.stringify({ items }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  const background: Promise<unknown>[] = [];
  const { db, discovery, cleanup } = setupApp(
    {},
    {
      discovery: {
        fetchImpl,
        now: () => nowMs,
        auto: true,
        intervalMs,
        onBackground: (promise) => {
          background.push(promise);
        },
      },
    },
  );
  try {
    assert.equal(discovery.auto, true);
    discovery.kick();
    const firstTask = background.shift();
    assert.ok(firstTask, 'expected a background discovery scan');
    const first = (await firstTask) as DiscoveryScanSummary | null;
    assert.ok(first);
    assert.equal(first.status, 'ok');
    assert.equal(first.added, 1);
    assert.equal(calls.length, 4);

    discovery.kick();
    assert.equal(background.length, 0);
    assert.equal(calls.length, 4);
    assert.equal(await discovery.runIfDue(), null);
    assert.equal(calls.length, 4);

    nowMs += intervalMs - 1;
    assert.equal(await discovery.runIfDue(), null);
    assert.equal(calls.length, 4);

    nowMs += 1;
    mode = 'error';
    discovery.kick();
    const failedTask = background.shift();
    assert.ok(failedTask, 'expected the due scan to run');
    const failed = (await failedTask) as DiscoveryScanSummary | null;
    assert.ok(failed);
    assert.equal(failed.status, 'error');
    assert.match(failed.error ?? '', /rate limit/i);
    assert.equal(calls.length, 8);
    const lastScan = await discovery.getLastScan();
    assert.equal(lastScan?.status, 'error');
    assert.match(lastScan?.error ?? '', /rate limit/i);
    const lock = db
      .prepare("SELECT value FROM site_settings WHERE key = 'discovery_lock'")
      .get() as { value: string };
    assert.equal(Number(lock.value), 0);

    nowMs += intervalMs;
    mode = 'ok';
    const next = await discovery.runIfDue();
    assert.ok(next);
    assert.equal(next.status, 'ok');
    assert.equal(next.added, 1);

    // Fresh instances sharing a throttleKey (like Worker requests in one
    // isolate) skip repeated background kicks within the throttle window.
    const throttleKey = {};
    const throttledBackground: Promise<unknown>[] = [];
    const workerA = createProjectDiscovery(db, {
      fetchImpl,
      now: () => nowMs,
      auto: true,
      intervalMs,
      throttleKey,
      onBackground: (promise) => {
        throttledBackground.push(promise);
      },
    });
    const workerB = createProjectDiscovery(db, {
      fetchImpl,
      now: () => nowMs,
      auto: true,
      intervalMs,
      throttleKey,
      onBackground: (promise) => {
        throttledBackground.push(promise);
      },
    });
    workerA.kick();
    assert.equal(throttledBackground.length, 1);
    await throttledBackground.shift();
    workerB.kick();
    assert.equal(throttledBackground.length, 0);
  } finally {
    cleanup();
  }
});

test('manual GitHub scan returns 502 on rate limit and releases the lock', async () => {
  const { fetchImpl } = fakeGitHubFetch(
    () =>
      new Response('{}', {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const { app, sent, cleanup } = setupApp(
    { adminEmails: ['admin@example.com'] },
    { discovery: { fetchImpl, auto: false } },
  );
  try {
    const admin = createClient(app, BASE, '198.51.100.220');
    await registerConfirmed(
      admin,
      sent,
      'admin@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.221',
    );
    const failed = await admin.request('/api/admin/project-candidates/scan', {
      method: 'POST',
    });
    assert.equal(failed.status, 502);
    const failedBody = await readJson<{
      error: string;
      scan: DiscoveryScanSummary;
    }>(failed);
    assert.match(failedBody.error, /rate limit/i);
    assert.equal(failedBody.scan.status, 'error');
    const state = await readJson<ProjectCandidatesResponse>(
      await admin.request('/api/admin/project-candidates'),
    );
    assert.equal(state.scan?.status, 'error');
    assert.equal(state.candidates.length, 0);
    assert.equal(state.hasToken, false);
    assert.equal(
      (await admin.request('/api/admin/project-candidates?status=bogus'))
        .status,
      400,
    );
    const second = await admin.request('/api/admin/project-candidates/scan', {
      method: 'POST',
    });
    assert.equal(second.status, 502);
  } finally {
    cleanup();
  }
});

test('GitHub stats refresh caches repo stats and returns them from /api/projects', async () => {
  const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
  const archivedRepo = PROJECTS.find((project) => project.stats.archived);
  assert.ok(archivedRepo, 'expected an archived curated project');
  const noLicenseRepo = PROJECTS.find(
    (project) => !project.stats.license && !project.stats.archived,
  );
  assert.ok(noLicenseRepo, 'expected a curated project without a license');
  const discoveredRepo = 'acme/maple-wz-tool';

  const { fetchImpl, calls } = fakeGitHubFetch((url) => {
    const repo = decodeURIComponent(url.pathname.replace(/^\/repos\//, ''));
    let body: Record<string, unknown>;
    if (repo === archivedRepo.repo) {
      body = {
        stargazers_count: 777,
        forks_count: 8,
        open_issues_count: 9,
        language: 'Lua',
        license: { spdx_id: 'MIT' },
        created_at: '2024-01-01T00:00:00Z',
        pushed_at: '2026-12-19T00:00:00Z',
        archived: true,
        homepage: 'https://example.com/archived',
      };
    } else if (repo === noLicenseRepo.repo) {
      body = {
        stargazers_count: 321,
        forks_count: 4,
        open_issues_count: 2,
        language: 'C#',
        license: null,
        created_at: '2024-02-01T00:00:00Z',
        pushed_at: '2026-12-18T00:00:00Z',
        archived: false,
        homepage: '',
      };
    } else if (repo === discoveredRepo) {
      body = {
        stargazers_count: 99,
        forks_count: 12,
        open_issues_count: 3,
        language: 'TypeScript',
        license: { spdx_id: 'Apache-2.0' },
        created_at: '2025-01-02T00:00:00Z',
        pushed_at: '2026-12-17T00:00:00Z',
        archived: true,
        homepage: 'https://wz.example.com',
      };
    } else {
      body = {
        stargazers_count: 1000,
        forks_count: 100,
        open_issues_count: 10,
        language: 'Java',
        license: { spdx_id: 'MIT' },
        created_at: '2024-01-01T00:00:00Z',
        pushed_at: '2026-12-19T00:00:00Z',
        archived: false,
        homepage: 'https://example.com',
      };
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const { app, db, stats, cleanup } = setupApp(
    {},
    {
      stats: {
        fetchImpl,
        now: () => nowMs,
        auto: false,
        intervalMs: STATS_INTERVAL_MS,
        maxReposPerRun: 40,
        token: 'gh-stats-token',
      },
    },
  );
  try {
    db.prepare(
      `INSERT INTO project_candidates (
        id, repo, repo_key, name, category, version, summary, why,
        good_for, tags, topics, language, license, stars, forks, issues,
        homepage, repo_created_at, pushed_at, archived, status,
        discovered_at, reviewed_at, reviewed_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, NULL)`,
    ).run(
      'cand-wz',
      discoveredRepo,
      discoveredRepo,
      'Maple WZ Tool',
      'Developer tool',
      'WZ toolkit',
      'A MapleStory WZ archive editor for custom client data.',
      'It makes WZ edits easier.',
      '["WZ editing"]',
      '["GitHub find"]',
      '["maplestory"]',
      'C#',
      'MIT',
      42,
      3,
      1,
      'https://example.com',
      '2025-01-02T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
      0,
      nowMs - 10_000,
      nowMs - 5_000,
    );

    const before = await readJson<ProjectsResponse>(
      await createClient(app, BASE, '198.51.100.230').request('/api/projects'),
    );
    assert.equal(before.statsUpdatedAt, null);
    assert.equal(before.projects.length, PROJECTS.length + 1);
    const beforeDiscovery = before.projects.find(
      (project) => project.repo === discoveredRepo,
    );
    assert.equal(beforeDiscovery?.stats.stars, 42);
    assert.equal(beforeDiscovery?.stats.license, 'MIT');

    const summary = await stats.runIfDue();
    assert.ok(summary);
    assert.equal(summary.status, 'ok');
    assert.equal(summary.considered, PROJECTS.length + 1);
    assert.equal(summary.refreshed, PROJECTS.length + 1);
    assert.equal(summary.failed, 0);
    assert.equal(calls.length, PROJECTS.length + 1);
    assert.ok(
      calls.every(
        (call) =>
          call.url.origin === 'https://api.github.com' &&
          call.url.pathname.startsWith('/repos/') &&
          call.headers.get('authorization') === 'Bearer gh-stats-token',
      ),
    );

    const stored = db
      .prepare(
        'SELECT stars, archived, license, fetched_at FROM project_stats WHERE repo_key = ?',
      )
      .get(archivedRepo.repo.toLowerCase()) as {
      stars: number;
      archived: number;
      license: string | null;
      fetched_at: number;
    };
    assert.deepEqual(
      { ...stored },
      {
        stars: 777,
        archived: 1,
        license: 'MIT',
        fetched_at: nowMs,
      },
    );

    const after = await readJson<ProjectsResponse>(
      await createClient(app, BASE, '198.51.100.231').request('/api/projects'),
    );
    assert.equal(after.statsUpdatedAt, new Date(nowMs).toISOString());
    const archived = after.projects.find(
      (project) => project.repo === archivedRepo.repo,
    );
    assert.deepEqual(archived?.stats, {
      stars: 777,
      forks: 8,
      issues: 9,
      language: 'Lua',
      license: 'MIT',
      createdAt: '2024-01-01T00:00:00.000Z',
      pushedAt: '2026-12-19T00:00:00.000Z',
      archived: true,
      homepage: 'https://example.com/archived',
    });
    const missing = after.projects.find(
      (project) => project.repo === noLicenseRepo.repo,
    );
    assert.equal(missing?.stats.stars, 321);
    assert.equal(missing?.stats.license, null);
    assert.equal(missing?.stats.homepage, null);
    assert.equal(missing?.stats.archived, false);

    const discovery = after.projects.find(
      (project) => project.repo === discoveredRepo,
    );
    assert.deepEqual(discovery?.stats, {
      stars: 99,
      forks: 12,
      issues: 3,
      language: 'TypeScript',
      license: 'Apache-2.0',
      createdAt: '2025-01-02T00:00:00.000Z',
      pushedAt: '2026-12-17T00:00:00.000Z',
      archived: true,
      homepage: 'https://wz.example.com/',
    });

    const lastScan = await stats.getLastScan();
    assert.equal(lastScan?.status, 'ok');
    assert.equal(lastScan?.refreshed, PROJECTS.length + 1);
  } finally {
    cleanup();
  }
});

test('GitHub stats refresh runs on a schedule and keeps old stats on errors', async () => {
  const firstRunAt = Date.parse('2026-12-20T00:00:00.000Z');
  let nowMs = firstRunAt;
  const intervalMs = STATS_INTERVAL_MS;
  assert.equal(intervalMs, 60 * 60 * 1000);
  let mode: 'ok' | 'error' = 'ok';
  const { fetchImpl, calls } = fakeGitHubFetch(() => {
    if (mode === 'error') {
      return new Response('{}', {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        stargazers_count: 9001,
        forks_count: 11,
        open_issues_count: 5,
        language: 'Lua',
        license: { spdx_id: 'MIT' },
        created_at: '2024-01-01T00:00:00Z',
        pushed_at: '2026-12-19T00:00:00Z',
        archived: false,
        homepage: 'https://example.com',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });
  const background: Promise<unknown>[] = [];
  const { app, db, stats, cleanup } = setupApp(
    {},
    {
      stats: {
        fetchImpl,
        now: () => nowMs,
        auto: true,
        intervalMs,
        maxReposPerRun: 2,
        onBackground: (promise) => {
          background.push(promise);
        },
      },
    },
  );
  try {
    assert.equal(stats.auto, true);
    stats.kick();
    const firstTask = background.shift();
    assert.ok(firstTask, 'expected a background stats refresh');
    const first = (await firstTask) as StatsRefreshSummary | null;
    assert.ok(first);
    assert.equal(first.status, 'ok');
    assert.equal(first.considered, 2);
    assert.equal(first.refreshed, 2);
    assert.equal(first.failed, 0);
    assert.equal(calls.length, 2);
    const fetchedLower = new Set(
      calls.map((call) =>
        decodeURIComponent(
          call.url.pathname.replace(/^\/repos\//, ''),
        ).toLowerCase(),
      ),
    );
    assert.equal(fetchedLower.size, 2);

    stats.kick();
    assert.equal(background.length, 0);
    assert.equal(await stats.runIfDue(), null);
    assert.equal(calls.length, 2);

    const firstCatalog = await readJson<ProjectsResponse>(
      await createClient(app, BASE, '198.51.100.232').request('/api/projects'),
    );
    assert.equal(
      firstCatalog.statsUpdatedAt,
      new Date(firstRunAt).toISOString(),
    );
    const refreshedProject = firstCatalog.projects.find((project) =>
      fetchedLower.has(project.repo.toLowerCase()),
    );
    assert.equal(refreshedProject?.stats.stars, 9001);
    assert.equal(refreshedProject?.stats.language, 'Lua');
    const untouched = PROJECTS.find(
      (project) => !fetchedLower.has(project.repo.toLowerCase()),
    );
    assert.ok(untouched, 'expected an unrefreshed curated project');
    const untouchedProject = firstCatalog.projects.find(
      (project) => project.repo === untouched.repo,
    );
    assert.deepEqual(untouchedProject?.stats, untouched.stats);
    assert.equal(background.length, 0);

    nowMs += intervalMs - 1;
    assert.equal(await stats.runIfDue(), null);
    assert.equal(calls.length, 2);

    nowMs += 1;
    mode = 'error';
    stats.kick();
    const failedTask = background.shift();
    assert.ok(failedTask, 'expected the due refresh to run');
    const failed = (await failedTask) as StatsRefreshSummary | null;
    assert.ok(failed);
    assert.equal(failed.status, 'error');
    assert.equal(failed.refreshed, 0);
    assert.equal(failed.failed, 2);
    assert.match(failed.error ?? '', /rate limit/i);
    assert.equal(calls.length, 4);
    const lastScan = await stats.getLastScan();
    assert.equal(lastScan?.status, 'error');
    assert.match(lastScan?.error ?? '', /rate limit/i);
    const lock = db
      .prepare("SELECT value FROM site_settings WHERE key = 'stats_lock'")
      .get() as { value: string };
    assert.equal(Number(lock.value), 0);

    const afterError = await readJson<ProjectsResponse>(
      await createClient(app, BASE, '198.51.100.233').request('/api/projects'),
    );
    assert.equal(afterError.statsUpdatedAt, new Date(firstRunAt).toISOString());
    const keptProject = afterError.projects.find((project) =>
      fetchedLower.has(project.repo.toLowerCase()),
    );
    assert.equal(keptProject?.stats.stars, 9001);
    assert.equal(background.length, 0);

    nowMs += intervalMs;
    mode = 'ok';
    const next = await stats.runIfDue();
    assert.ok(next);
    assert.equal(next.status, 'ok');
    assert.equal(next.refreshed, 2);
    assert.equal(calls.length, 6);
    const rowCount = db
      .prepare('SELECT COUNT(*) AS count FROM project_stats')
      .get() as { count: number };
    assert.equal(rowCount.count, 4);

    // Fresh instances sharing a throttleKey (like Worker requests in one
    // isolate) skip repeated background kicks within the throttle window.
    const throttleKey = {};
    const throttledBackground: Promise<unknown>[] = [];
    const workerA = createProjectStatsRefresher(db, {
      fetchImpl,
      now: () => nowMs,
      auto: true,
      intervalMs,
      maxReposPerRun: 2,
      throttleKey,
      onBackground: (promise) => {
        throttledBackground.push(promise);
      },
    });
    const workerB = createProjectStatsRefresher(db, {
      fetchImpl,
      now: () => nowMs,
      auto: true,
      intervalMs,
      maxReposPerRun: 2,
      throttleKey,
      onBackground: (promise) => {
        throttledBackground.push(promise);
      },
    });
    workerA.kick();
    assert.equal(throttledBackground.length, 1);
    await throttledBackground.shift();
    workerB.kick();
    assert.equal(throttledBackground.length, 0);
    assert.equal(calls.length, 6);
  } finally {
    cleanup();
  }
});

test('GitHub stats refresh retries a rate-limited run after the shorter window', async () => {
  const firstRunAt = Date.parse('2026-12-20T00:00:00.000Z');
  let nowMs = firstRunAt;
  const intervalMs = STATS_INTERVAL_MS;
  let mode: 'rate-limit' | 'ok' = 'rate-limit';
  const { fetchImpl, calls } = fakeGitHubFetch(() => {
    if (mode === 'rate-limit') {
      return new Response('{}', {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        stargazers_count: 4321,
        forks_count: 21,
        open_issues_count: 7,
        language: 'Java',
        license: { spdx_id: 'MIT' },
        created_at: '2024-01-01T00:00:00Z',
        pushed_at: '2026-12-19T00:00:00Z',
        archived: false,
        homepage: 'https://example.com',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });
  const { app, db, sent, stats, cleanup } = setupApp(
    { adminEmails: ['admin@example.com'] },
    {
      stats: {
        fetchImpl,
        now: () => nowMs,
        auto: false,
        intervalMs,
        maxReposPerRun: 2,
      },
    },
  );
  try {
    const admin = createClient(app, BASE, '198.51.100.240');
    await registerConfirmed(
      admin,
      sent,
      'admin@example.com',
      'Correct-Horse-Battery-9',
      '198.51.100.241',
    );
    const before = await readJson<ProjectCandidatesResponse>(
      await admin.request('/api/admin/project-candidates'),
    );
    assert.equal(before.statsRefresh, null);

    const limited = await stats.runIfDue();
    assert.ok(limited);
    assert.equal(limited.status, 'error');
    assert.equal(limited.rateLimited, true);
    assert.equal(limited.considered, 2);
    assert.equal(limited.refreshed, 0);
    assert.equal(limited.failed, 2);
    assert.match(limited.error ?? '', /rate limit/i);
    assert.equal(calls.length, 2);
    assert.equal(
      (
        db.prepare('SELECT COUNT(*) AS count FROM project_stats').get() as {
          count: number;
        }
      ).count,
      0,
    );

    const afterLimit = await readJson<ProjectCandidatesResponse>(
      await admin.request('/api/admin/project-candidates'),
    );
    assert.equal(afterLimit.statsRefresh?.status, 'error');
    assert.equal(afterLimit.statsRefresh?.rateLimited, true);
    assert.match(afterLimit.statsRefresh?.error ?? '', /rate limit/i);
    assert.equal(
      afterLimit.statsRefresh?.at,
      new Date(firstRunAt).toISOString(),
    );

    // Simulate a summary saved before the rateLimited flag existed.
    db.prepare('UPDATE site_settings SET value = ? WHERE key = ?').run(
      JSON.stringify({
        at: new Date(firstRunAt).toISOString(),
        status: 'error',
        considered: 2,
        refreshed: 0,
        failed: 2,
        error:
          'GitHub rate limit reached. Try again later or set GITHUB_TOKEN.',
      }),
      'stats_last_scan',
    );
    const legacy = await readJson<ProjectCandidatesResponse>(
      await admin.request('/api/admin/project-candidates'),
    );
    assert.equal(legacy.statsRefresh?.rateLimited, true);
    assert.match(legacy.statsRefresh?.error ?? '', /rate limit/i);

    nowMs += STATS_RATE_LIMIT_RETRY_MS - 1;
    assert.equal(await stats.runIfDue(), null);
    assert.equal(calls.length, 2);

    nowMs += 1;
    mode = 'ok';
    const retried = await stats.runIfDue();
    assert.ok(retried);
    assert.equal(retried.status, 'ok');
    assert.equal(retried.rateLimited, undefined);
    assert.equal(retried.considered, 2);
    assert.equal(retried.refreshed, 2);
    assert.equal(retried.failed, 0);
    assert.equal(calls.length, 4);
    assert.equal(
      (
        db.prepare('SELECT COUNT(*) AS count FROM project_stats').get() as {
          count: number;
        }
      ).count,
      2,
    );

    const afterRetry = await readJson<ProjectCandidatesResponse>(
      await admin.request('/api/admin/project-candidates'),
    );
    assert.equal(afterRetry.statsRefresh?.status, 'ok');
    assert.equal(afterRetry.statsRefresh?.refreshed, 2);
    assert.equal(afterRetry.statsRefresh?.error, undefined);
    assert.equal(afterRetry.statsRefresh?.rateLimited, undefined);

    nowMs += STATS_RATE_LIMIT_RETRY_MS;
    assert.equal(await stats.runIfDue(), null);
    assert.equal(calls.length, 4);

    // Other failures still wait the full hourly interval.
    db.prepare('UPDATE site_settings SET value = ? WHERE key = ?').run(
      String(nowMs),
      'stats_last_attempt_at',
    );
    db.prepare('UPDATE site_settings SET value = ? WHERE key = ?').run(
      JSON.stringify({
        at: new Date(nowMs).toISOString(),
        status: 'error',
        considered: 2,
        refreshed: 0,
        failed: 2,
        error: 'GitHub stats request failed (500).',
      }),
      'stats_last_scan',
    );
    nowMs += STATS_RATE_LIMIT_RETRY_MS;
    assert.equal(await stats.runIfDue(), null);
    assert.equal(calls.length, 4);
  } finally {
    cleanup();
  }
});

test('D1 bootstrap adds the project tables to an existing database', async () => {
  const executed: string[] = [];
  const d1: D1Like = {
    prepare(sql: string): D1PreparedLike {
      return {
        bind() {
          return this;
        },
        async first<T>() {
          // Simulate an older database that has site_settings and
          // project_candidates but not project_stats yet.
          if (sql.includes('sqlite_master')) return { count: 2 } as T;
          if (sql.includes('FROM servers')) return { found: 1 } as T;
          return null;
        },
        async all<T>() {
          return { results: [] as T[] };
        },
        async run() {
          return { meta: { changes: 1 } } as D1ResultLike;
        },
      };
    },
    async batch(statements: D1PreparedLike[]) {
      executed.push(...statements.map(() => 'schema'));
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
    async exec(sql: string) {
      executed.push(sql);
    },
  };
  await ensureD1Ready(d1);
  const schemaCount = executed.filter((entry) => entry === 'schema').length;
  assert.ok(schemaCount > 10, 'expected the schema batch to run');
});

function makeConfig(
  databasePath: string,
  overrides: Partial<AppConfig> = {},
): AppConfig {
  return {
    isProduction: false,
    port: 8787,
    host: '127.0.0.1',
    databasePath,
    appSecret: SECRET,
    trustProxy: true,
    allowedOrigins: [],
    secureCookies: false,
    serveFrontend: false,
    sessionCookieName: 'maplestack_session',
    voterCookieName: 'maplestack_voter',
    sessionTtlMs: 14 * 24 * 60 * 60 * 1000,
    resendApiKey: '',
    emailFrom: 'MapleStack <noreply@maplestack.test>',
    appBaseUrl: 'http://localhost:3000',
    adminEmails: [],
    githubToken: '',
    ...overrides,
  };
}

function captureConsole(): {
  info: string[];
  error: string[];
  restore: () => void;
} {
  const originalLog = console.log;
  const originalError = console.error;
  const info: string[] = [];
  const error: string[] = [];
  const format = (args: unknown[]) => args.map((arg) => String(arg)).join(' ');
  console.log = (...args: unknown[]) => {
    info.push(format(args));
  };
  console.error = (...args: unknown[]) => {
    error.push(format(args));
  };
  return {
    info,
    error,
    restore: () => {
      console.log = originalLog;
      console.error = originalError;
    },
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('health check returns 503 without paths when the database fails', async () => {
  const logs = captureConsole();
  const { app, db, cleanup } = setupApp();
  try {
    db.close();
    const response = await app.request(`${BASE}/api/health`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { ok: false });
    assert.doesNotMatch(text, /maplestack-api-test|test\.db|sqlite/i);
    const errorLog = logs.error.map((line) => JSON.parse(line));
    assert.equal(errorLog[0]?.msg, 'Health check failed');
    assert.doesNotMatch(
      String(errorLog[0]?.error),
      /maplestack-api-test|test\.db/,
    );
  } finally {
    logs.restore();
    cleanup();
  }
});

test('config validates PORT, TRUST_PROXY and APP_ORIGINS and keeps dev defaults', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-hardening-config-'));
  try {
    const base = {
      NODE_ENV: 'development',
      DATABASE_PATH: join(dir, 'config.db'),
      APP_SECRET: SECRET,
      APP_BASE_URL: 'http://localhost:3000',
      EMAIL_FROM: 'MapleStack <noreply@localhost>',
      RESEND_API_KEY: '',
      ADMIN_EMAILS: undefined,
      PORT: undefined,
      HOST: undefined,
      TRUST_PROXY: undefined,
      APP_ORIGINS: undefined,
    };
    withEnv(base, () => {
      const config = loadConfig();
      assert.equal(config.port, 8787);
      assert.equal(config.host, '127.0.0.1');
      assert.equal(config.trustProxy, true);
      assert.deepEqual(config.allowedOrigins, []);
    });
    withEnv({ ...base, PORT: '3000' }, () => {
      assert.equal(loadConfig().port, 3000);
    });
    for (const badPort of [
      'abc',
      '0',
      '65536',
      '3000.5',
      '1e3',
      '+3000',
      '-1',
    ]) {
      withEnv({ ...base, PORT: badPort }, () => {
        assert.throws(
          () => loadConfig(),
          /PORT must be an integer between 1 and 65535/,
        );
      });
    }
    withEnv({ ...base, TRUST_PROXY: '0', HOST: '127.0.0.1' }, () => {
      assert.equal(loadConfig().trustProxy, false);
    });
    withEnv({ ...base, TRUST_PROXY: 'yes' }, () => {
      assert.throws(() => loadConfig(), /TRUST_PROXY must be 1 or 0/);
    });
    withEnv(
      {
        ...base,
        APP_ORIGINS:
          ' https://Preview.Example:443 , https://b.example/ , https://preview.example ',
      },
      () => {
        assert.deepEqual(loadConfig().allowedOrigins, [
          'https://preview.example',
          'https://b.example',
        ]);
      },
    );
    for (const [badOrigins, pattern] of [
      ['not a url', /comma-separated list of origins/],
      ['ftp://preview.example', /must start with http:\/\/ or https:\/\//],
      ['https://preview.example/path', /with no path, query or hash/],
      ['https://preview.example?q=1', /with no path, query or hash/],
      ['https://user:pass@preview.example', /user name or password/],
    ] as const) {
      withEnv({ ...base, APP_ORIGINS: badOrigins }, () => {
        assert.throws(() => loadConfig(), pattern);
      });
    }

    const prodBase = {
      ...base,
      NODE_ENV: 'production',
      APP_BASE_URL: 'https://maple.example',
      EMAIL_FROM: 'MapleStack <noreply@maple.example>',
      RESEND_API_KEY: 're_test_key',
    };
    withEnv({ ...prodBase, PORT: 'abc' }, () => {
      assert.throws(() => loadConfig(), /PORT must be an integer/);
    });
    withEnv({ ...prodBase, TRUST_PROXY: 'true' }, () => {
      assert.throws(() => loadConfig(), /TRUST_PROXY must be 1 or 0/);
    });
    withEnv({ ...prodBase, APP_ORIGINS: 'http://preview.example' }, () => {
      assert.throws(
        () => loadConfig(),
        /APP_ORIGINS entries must use https in production/,
      );
    });
    withEnv(
      {
        ...prodBase,
        PORT: '8080',
        TRUST_PROXY: '1',
        APP_ORIGINS: 'https://preview.example:443',
      },
      () => {
        const config = loadConfig();
        assert.equal(config.port, 8080);
        assert.equal(config.trustProxy, true);
        assert.deepEqual(config.allowedOrigins, ['https://preview.example']);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('origin checks compare hosts with default ports and normalized APP_ORIGINS', async () => {
  const logs = captureConsole();
  const { app, cleanup } = setupApp({
    isProduction: true,
    secureCookies: true,
    allowedOrigins: ['https://preview.example'],
  });
  try {
    async function logout(host: string, origin: string): Promise<number> {
      const response = await app.request(
        'https://maple.example/api/auth/logout',
        {
          method: 'POST',
          headers: { host, origin },
        },
      );
      return response.status;
    }
    assert.equal(
      await logout('maple.example:443', 'https://maple.example'),
      200,
    );
    assert.equal(
      await logout('MAPLE.EXAMPLE:443', 'https://maple.example'),
      200,
    );
    assert.equal(
      await logout('maple.example', 'https://maple.example:443'),
      200,
    );
    assert.equal(
      await logout('maple.example:8443', 'https://maple.example:8443'),
      200,
    );
    assert.equal(
      await logout('maple.example', 'https://maple.example:8443'),
      403,
    );
    assert.equal(
      await logout('maple.example', 'https://maple.example.evil.example'),
      403,
    );
    assert.equal(
      await logout('internal.example', 'https://preview.example'),
      200,
    );
    assert.equal(
      await logout('internal.example', 'https://preview.example:443'),
      200,
    );
    assert.equal(
      await logout('internal.example', 'http://preview.example'),
      403,
    );
  } finally {
    logs.restore();
    cleanup();
  }
});

test('production static serving caches hashed assets and rejects missing files', async () => {
  const logs = captureConsole();
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-static-test-'));
  try {
    const dist = join(dir, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(
      join(dist, 'index.html'),
      '<!doctype html><meta name="app-base-url" content="__APP_BASE_URL__" /><title>MapleStack app shell</title>',
    );
    writeFileSync(
      join(dist, 'assets', 'app-abc123.js'),
      'console.log("asset");',
    );
    writeFileSync(join(dist, 'favicon.svg'), '<svg></svg>');
    const { app, cleanup } = setupApp(
      { isProduction: true, secureCookies: true, serveFrontend: true },
      { staticRoot: dist },
    );
    try {
      const asset = await app.request(`${BASE}/assets/app-abc123.js`);
      assert.equal(asset.status, 200);
      assert.equal(await asset.text(), 'console.log("asset");');
      assert.equal(
        asset.headers.get('cache-control'),
        'public, max-age=31536000, immutable',
      );

      const headAsset = await app.request(`${BASE}/assets/app-abc123.js`, {
        method: 'HEAD',
      });
      assert.equal(headAsset.status, 200);
      assert.equal(
        headAsset.headers.get('cache-control'),
        'public, max-age=31536000, immutable',
      );
      const headPage = await app.request(`${BASE}/`, { method: 'HEAD' });
      assert.equal(headPage.status, 200);
      assert.equal(headPage.headers.get('cache-control'), 'no-cache');

      const missingAsset = await app.request(`${BASE}/assets/missing-xyz.js`);
      assert.equal(missingAsset.status, 404);
      assert.equal(missingAsset.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(await missingAsset.text(), /MapleStack app shell/);

      for (const path of ['/assets', '/assets/']) {
        const assetsFolder = await app.request(`${BASE}${path}`);
        assert.equal(assetsFolder.status, 404, path);
        assert.equal(
          assetsFolder.headers.get('cache-control'),
          'no-store',
          path,
        );
      }

      for (const path of [
        '/',
        '/index.html',
        '/toplist',
        '/account/reset?token=secret',
      ]) {
        const page = await app.request(`${BASE}${path}`);
        assert.equal(page.status, 200, path);
        assert.equal(page.headers.get('cache-control'), 'no-cache', path);
        assert.match(await page.text(), /MapleStack app shell/, path);
      }

      const icon = await app.request(`${BASE}/favicon.svg`);
      assert.equal(icon.status, 200);
      assert.equal(icon.headers.get('cache-control'), 'no-cache');

      const pageHtml = await (await app.request(`${BASE}/`)).text();
      assert.match(
        pageHtml,
        /<meta name="app-base-url" content="http:\/\/localhost:3000" \/>/,
      );

      for (const path of [
        '/missing.js',
        '/robots.txt',
        '/sitemap.xml',
        '/images/missing.png',
      ]) {
        const missing = await app.request(`${BASE}${path}`);
        assert.equal(missing.status, 404, path);
        assert.equal(missing.headers.get('cache-control'), 'no-store', path);
        assert.doesNotMatch(await missing.text(), /MapleStack app shell/, path);
      }

      writeFileSync(
        join(dist, 'robots.txt'),
        'User-agent: *\nSitemap: __APP_BASE_URL__/sitemap.xml\n',
      );
      writeFileSync(
        join(dist, 'sitemap.xml'),
        '<?xml version="1.0"?><urlset><url><loc>__APP_BASE_URL__/</loc></url></urlset>',
      );
      const robots = await app.request(`${BASE}/robots.txt`);
      assert.equal(robots.status, 200);
      assert.equal(robots.headers.get('cache-control'), 'no-cache');
      assert.match(
        await robots.text(),
        /Sitemap: http:\/\/localhost:3000\/sitemap\.xml/,
      );
      const sitemap = await app.request(`${BASE}/sitemap.xml`);
      assert.equal(sitemap.status, 200);
      assert.match(
        await sitemap.text(),
        /<loc>http:\/\/localhost:3000\/<\/loc>/,
      );
      assert.ok(
        logs.info.every((line) => {
          const entry = JSON.parse(line);
          return (
            entry.msg === 'request' && !String(entry.path).includes('token')
          );
        }),
      );
    } finally {
      cleanup();
    }
  } finally {
    logs.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('request logs are structured, exclude secrets and errors include stacks', async () => {
  const logs = captureConsole();
  const { app, db, cleanup } = setupApp();
  try {
    const health = await app.request(`${BASE}/api/health`);
    assert.equal(health.status, 200);
    const requestId = health.headers.get('x-request-id');
    assert.match(requestId ?? '', /^[0-9a-f-]{36}$/);
    const healthLog = logs.info
      .map((line) => JSON.parse(line))
      .find((entry) => entry.requestId === requestId);
    assert.ok(healthLog);
    assert.equal(healthLog.msg, 'request');
    assert.equal(healthLog.method, 'GET');
    assert.equal(healthLog.path, '/api/health');
    assert.equal(healthLog.status, 200);
    assert.equal(typeof healthLog.durationMs, 'number');
    assert.ok(healthLog.durationMs >= 0);
    assert.equal(typeof healthLog.time, 'string');

    const client = createClient(app);
    const password = 'Log-Secret-Pass-2026';
    const registered = await register(
      client,
      'log-check@example.com',
      password,
      '198.51.100.170',
    );
    assert.equal(registered.status, 201);
    await settle();
    const forgot = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'log-check@example.com' },
      ip: '198.51.100.171',
    });
    assert.equal(forgot.status, 202);
    await settle();
    const allLogs = [...logs.info, ...logs.error].join('\n');
    assert.doesNotMatch(allLogs, /token=/);
    assert.doesNotMatch(allLogs, new RegExp(password));
    assert.doesNotMatch(allLogs, /log-check@example\.com/);
    assert.ok(
      logs.info.every((line) => JSON.parse(line).msg === 'request'),
      'request logs are JSON lines',
    );

    db.close();
    const failed = await app.request(`${BASE}/api/toplist`);
    assert.equal(failed.status, 500);
    const failedText = await failed.text();
    assert.deepEqual(JSON.parse(failedText), {
      error: 'Something went wrong. Try again.',
    });
    assert.doesNotMatch(failedText, /maplestack-api-test|test\.db|\bat\s/);
    const errorEntries = logs.error
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.msg === 'Request failed');
    assert.equal(errorEntries.length, 1);
    const errorEntry = errorEntries[0];
    assert.equal(errorEntry.status, 500);
    assert.equal(errorEntry.method, 'GET');
    assert.equal(errorEntry.path, '/api/toplist');
    assert.ok(errorEntry.requestId);
    assert.match(String(errorEntry.stack), /Error/);
    assert.match(String(errorEntry.stack), /\n\s+at /);
    assert.doesNotMatch(
      String(errorEntry.stack),
      /maplestack-api-test|test\.db/,
    );
  } finally {
    logs.restore();
    cleanup();
  }
});

interface OutboxTestRow {
  id: number;
  user_id: string;
  kind: 'confirm' | 'reset';
  recipient: string;
  token: string;
  created_at: number;
  expires_at: number;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
}

function outboxRows(db: ReturnType<typeof openDatabase>): OutboxTestRow[] {
  return db
    .prepare('SELECT * FROM email_outbox ORDER BY id')
    .all() as unknown as OutboxTestRow[];
}

test('email outbox retries with backoff, resumes on restart and drops stale mail', async () => {
  const logs = captureConsole();
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-outbox-test-'));
  const databasePath = join(dir, 'outbox.db');
  const config = makeConfig(databasePath);
  const failedAttempts: EmailMessage[] = [];
  const failing: Mailer = async (message) => {
    failedAttempts.push(message);
    throw new Error(`mail service down for ${message.to}`);
  };
  const first = createApp(config, {
    mailer: failing,
    outbox: { baseDelayMs: 60_000, maxDelayMs: 120_000 },
  });
  let second: ReturnType<typeof createApp> | null = null;
  let third: ReturnType<typeof createApp> | null = null;
  try {
    const client = createClient(first.app);
    const password = 'Correct-Horse-Battery-9';
    const registered = await client.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'outbox@example.com', password },
      ip: '198.51.100.180',
    });
    assert.equal(registered.status, 201);
    await settle();
    assert.equal(failedAttempts.length, 1);

    let rows = outboxRows(first.db);
    assert.equal(rows.length, 1);
    const firstConfirm = rows[0]!;
    assert.equal(firstConfirm.kind, 'confirm');
    assert.equal(firstConfirm.recipient, 'outbox@example.com');
    assert.equal(firstConfirm.attempts, 1);
    assert.equal(firstConfirm.last_error, 'mail service down for [email]');
    assert.equal(
      firstConfirm.expires_at - firstConfirm.created_at,
      24 * 60 * 60 * 1000,
    );
    const firstDelay = firstConfirm.next_attempt_at - firstConfirm.created_at;
    assert.ok(
      firstDelay >= 60_000 && firstDelay <= 61_000,
      `delay ${firstDelay}`,
    );

    const forgot = await client.request('/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'outbox@example.com' },
      ip: '198.51.100.181',
    });
    assert.equal(forgot.status, 202);
    await settle();
    rows = outboxRows(first.db);
    assert.deepEqual(
      rows.map((row) => row.kind),
      ['confirm', 'reset'],
    );
    const resetRow = rows[1]!;
    assert.equal(resetRow.expires_at - resetRow.created_at, 60 * 60 * 1000);

    const resent = await client.request('/api/auth/confirm/resend', {
      method: 'POST',
      body: { email: 'outbox@example.com' },
      ip: '198.51.100.182',
    });
    assert.equal(resent.status, 202);
    await settle();
    rows = outboxRows(first.db);
    assert.equal(rows.length, 2);
    const confirmRow = rows.find((row) => row.kind === 'confirm')!;
    assert.notEqual(confirmRow.token, firstConfirm.token);
    assert.equal(rows.find((row) => row.kind === 'reset')?.id, resetRow.id);

    // Backoff doubles each attempt and stops at the cap. Keep the reset row
    // out of the way so the counts below cover only the confirmation row.
    first.db
      .prepare('UPDATE email_outbox SET next_attempt_at = ? WHERE id = ?')
      .run(confirmRow.next_attempt_at + 10_000_000, resetRow.id);
    const now2 = confirmRow.next_attempt_at + 1;
    assert.equal(await first.outbox.runDue(now2), 1);
    rows = outboxRows(first.db);
    const secondAttempt = rows.find((row) => row.kind === 'confirm')!;
    assert.equal(secondAttempt.attempts, 2);
    assert.equal(secondAttempt.next_attempt_at - now2, 120_000);
    const now3 = secondAttempt.next_attempt_at + 1;
    assert.equal(await first.outbox.runDue(now3), 1);
    rows = outboxRows(first.db);
    const thirdAttempt = rows.find((row) => row.kind === 'confirm')!;
    assert.equal(thirdAttempt.attempts, 3);
    assert.equal(thirdAttempt.next_attempt_at - now3, 120_000);
    assert.equal(failedAttempts.length, 5);

    // Logs and stored errors never contain tokens, the password or the body.
    const captured = [...logs.info, ...logs.error].join('\n');
    for (const row of rows) {
      assert.ok(!captured.includes(row.token), 'log must not contain a token');
    }
    assert.ok(!captured.includes(firstConfirm.token));
    assert.doesNotMatch(captured, /token=/);
    assert.doesNotMatch(captured, new RegExp(password));
    assert.doesNotMatch(captured, /Confirm your email address/);
    assert.doesNotMatch(captured, /Reset your MapleStack password/);
    for (const line of [...logs.error]) {
      const entry = JSON.parse(line);
      assert.ok(!JSON.stringify(entry).includes('outbox@example.com'));
    }

    // Restart: a new process on the same database sends due mail from the outbox.
    const pendingConfirmToken = thirdAttempt.token;
    const pendingResetToken = rows.find((row) => row.kind === 'reset')!.token;
    first.outbox.stop();
    first.db.prepare('UPDATE email_outbox SET next_attempt_at = 1').run();
    first.db.close();

    const workingSent: EmailMessage[] = [];
    const working: Mailer = async (message) => {
      workingSent.push(message);
    };
    second = createApp(config, { mailer: working });
    await settle();
    assert.equal(workingSent.length, 2);
    assert.equal(outboxRows(second.db).length, 0);
    const confirmMail = latestEmail(
      workingSent,
      'outbox@example.com',
      'confirm',
    );
    assert.equal(
      extractToken(confirmMail.text, 'confirm'),
      pendingConfirmToken,
    );
    const resetMail = latestEmail(workingSent, 'outbox@example.com', 'reset');
    assert.equal(extractToken(resetMail.text, 'reset'), pendingResetToken);

    const secondClient = createClient(second.app);
    const confirmed = await confirmEmailWithToken(
      secondClient,
      pendingConfirmToken,
      '198.51.100.183',
    );
    assert.equal(confirmed.status, 200);
    const reset = await secondClient.request('/api/auth/password/reset', {
      method: 'POST',
      body: { token: pendingResetToken, password: 'Recovered-Pass-2026' },
      ip: '198.51.100.184',
    });
    assert.equal(reset.status, 200);
    second.outbox.stop();
    second.db.close();
    second = null;

    // Using a confirmation link removes its queued mail; expired mail is dropped.
    third = createApp(makeConfig(join(dir, 'expire.db')), {
      mailer: failing,
      outbox: { baseDelayMs: 60_000, maxDelayMs: 120_000 },
    });
    const thirdClient = createClient(third.app);
    const consumeRegistered = await thirdClient.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'consume@example.com', password },
      ip: '198.51.100.185',
    });
    assert.equal(consumeRegistered.status, 201);
    await settle();
    const consumeRow = outboxRows(third.db)[0]!;
    const consumed = await confirmEmailWithToken(
      thirdClient,
      consumeRow.token,
      '198.51.100.186',
    );
    assert.equal(consumed.status, 200);
    assert.equal(outboxRows(third.db).length, 0);

    const expireRegistered = await thirdClient.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'expire@example.com', password },
      ip: '198.51.100.187',
    });
    assert.equal(expireRegistered.status, 201);
    await settle();
    const expireRow = outboxRows(third.db)[0]!;
    third.db
      .prepare(
        'UPDATE email_outbox SET expires_at = 1, next_attempt_at = 1 WHERE id = ?',
      )
      .run(expireRow.id);
    const attemptsBefore = failedAttempts.length;
    assert.equal(await third.outbox.runDue(Date.now()), 0);
    assert.equal(outboxRows(third.db).length, 0);
    assert.equal(failedAttempts.length, attemptsBefore);
  } finally {
    first.outbox.stop();
    try {
      first.db.close();
    } catch {
      // The database may already be closed.
    }
    second?.outbox.stop();
    try {
      second?.db.close();
    } catch {
      // The database may already be closed.
    }
    third?.outbox.stop();
    try {
      third?.db.close();
    } catch {
      // The database may already be closed.
    }
    logs.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});
