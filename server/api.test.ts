import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp, formatWait } from './app.ts';
import { loadConfig, type AppConfig } from './config.ts';
import type { EmailMessage, Mailer } from './email.ts';
import type { TxtResolver } from './verify.ts';

const SEED_COUNT = 9;
const SECRET = 'test-app-secret-0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = 'http://localhost:8787';

interface TestApp {
  app: { request(input: string, init?: RequestInit): Response | Promise<Response> };
  db: ReturnType<typeof createApp>['db'];
  sent: EmailMessage[];
  cleanup: () => void;
}

interface SetupOptions {
  txtResolver?: TxtResolver;
  mailer?: Mailer;
}

function setupApp(
  overrides: Partial<AppConfig> = {},
  options: SetupOptions = {},
): TestApp {
  const dir = mkdtempSync(join(tmpdir(), 'maplestack-api-test-'));
  const config: AppConfig = {
    isProduction: false,
    port: 8787,
    host: '127.0.0.1',
    databasePath: join(dir, 'test.db'),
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
    ...overrides,
  };
  const sent: EmailMessage[] = [];
  const mailer: Mailer =
    options.mailer ??
    (async (message) => {
      sent.push(message);
    });
  const { app, db } = createApp(config, {
    txtResolver: options.txtResolver,
    mailer,
  });
  return {
    app,
    db,
    sent,
    cleanup: () => {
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
  votes: number;
  verified: boolean;
  isCustom: boolean;
}

interface OwnerStateShape {
  user: { email: string };
  owned: (PublicServerShape & {
    claim: { recordName: string; recordValue: string } | null;
  })[];
  available: (PublicServerShape & {
    claim: { recordName: string; recordValue: string } | null;
  })[];
}

interface AnalyticsShape {
  days: number;
  totals: { views: number; clicks: number; votes: number; clickRate: number };
  series: { day: string; views: number; clicks: number; votes: number }[];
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
    new RegExp(`/owners/${kind}\\?token=([A-Za-z0-9_-]+)`),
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
        message.to === to && message.text.includes(`/owners/${kind}?token=`),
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
        body: { email: 'type@example.com', password: 'Correct-Horse-Battery-9' },
        contentType,
        ip: `198.51.100.${contentType.length + 40}`,
      });
      assert.equal(bad.status, 415, `rejects ${contentType}`);
      assert.equal((await readJson<{ error: string }>(bad)).error, 'Send a JSON request body.');
    }

    const invalidJson = await client.request('/api/auth/register', {
      method: 'POST',
      rawBody: '{',
      ip: '198.51.100.61',
    });
    assert.equal(invalidJson.status, 400);

    const withCharset = await client.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'charset@example.com', password: 'Correct-Horse-Battery-9' },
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
    const blockedBody = await readJson<{ error: string; retryAfterSeconds: number }>(blocked);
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

test('owner accounts: email confirmation, login, logout and state guards', async () => {
  const { app, sent, cleanup } = setupApp();
  try {
    const client = createClient(app, BASE, '198.51.100.21');

    const stateProbe = await client.request('/api/owner/state');
    assert.equal(stateProbe.status, 401);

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
    assert.match(confirmMail.subject, /Confirm your MapleStack owner account/);
    assert.match(
      confirmMail.text,
      /http:\/\/localhost:3000\/owners\/confirm\?token=[A-Za-z0-9_-]{43}/,
    );
    assert.match(confirmMail.text, /works once and expires in 24 hours/);
    assert.match(confirmMail.html ?? '', /Confirm your email/);
    const confirmToken = extractToken(confirmMail.text, 'confirm');

    const blockedLogin = await client.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'owner1@example.com', password: 'Correct-Horse-Battery-9' },
      ip: '198.51.100.28',
    });
    assert.equal(blockedLogin.status, 403);
    assert.equal(
      (await readJson<{ code: string }>(blockedLogin)).code,
      'email_unconfirmed',
    );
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

    const state = await client.request('/api/owner/state');
    assert.equal(state.status, 200);
    const stateBody = await readJson<OwnerStateShape>(state);
    assert.equal(stateBody.user.email, 'owner1@example.com');
    assert.deepEqual(stateBody.owned, []);
    assert.equal(stateBody.available.length, SEED_COUNT);

    const logout = await client.request('/api/auth/logout', { method: 'POST' });
    assert.equal(logout.status, 200);
    assert.equal((await client.request('/api/owner/state')).status, 401);

    const wrongPassword = await client.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'owner1@example.com', password: 'Not-The-Password-1' },
      ip: '198.51.100.26',
    });
    assert.equal(wrongPassword.status, 401);

    const login = await client.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'OWNER1@example.com', password: 'Correct-Horse-Battery-9' },
      ip: '198.51.100.27',
    });
    assert.equal(login.status, 200);
    assert.ok(client.cookies.has('maplestack_session'));
    assert.equal((await client.request('/api/owner/state')).status, 200);
  } finally {
    cleanup();
  }
});

test('listings, DNS verification, analytics, votes and ownership boundaries', async () => {
  let txtValue: string | null = null;
  let resolveHook: (() => void) | null = null;
  let lastRecordName: string | null = null;
  const resolver: TxtResolver = async (recordName) => {
    lastRecordName = recordName;
    resolveHook?.();
    if (!txtValue) throw new Error('TXT not found');
    return [[txtValue.slice(0, 12), txtValue.slice(12)]];
  };

  const { app, db, sent, cleanup } = setupApp({}, { txtResolver: resolver });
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
      body: listingDraft(1),
    });
    assert.equal(firstListing.status, 201);
    const firstBody = await readJson<{
      server: PublicServerShape & {
        claim: { hostname: string; recordName: string; recordValue: string };
      };
    }>(firstListing);
    const customServer = firstBody.server;
    assert.equal(customServer.isCustom, true);
    assert.equal(customServer.verified, false);
    assert.equal(customServer.claim.recordName, '_maplestack.maple-test-1.example');
    assert.match(customServer.claim.recordValue, /^maplestack-verify=[a-f0-9]{32}$/);

    const duplicate = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(1),
    });
    assert.equal(duplicate.status, 409);

    const analyticsLocked = await owner.request(
      `/api/owner/servers/${customServer.id}/analytics?days=7`,
    );
    assert.equal(analyticsLocked.status, 403);
    assert.equal(
      (await readJson<{ code: string }>(analyticsLocked)).code,
      'verification_required',
    );

    let state = await readJson<OwnerStateShape>(
      await owner.request('/api/owner/state'),
    );
    assert.equal(state.owned.length, 1);
    const seed = state.available[0];
    assert.ok(seed);

    const claim = await owner.request(`/api/owner/servers/${seed.id}/claim`, {
      method: 'POST',
    });
    assert.equal(claim.status, 200);
    const claimBody = await readJson<{
      claim: { hostname: string; recordName: string; recordValue: string };
    }>(claim);
    assert.equal(claimBody.claim.recordName, `_maplestack.${new URL(seed.website).hostname}`);

    txtValue = null;
    const notReady = await owner.request(`/api/owner/servers/${seed.id}/verify`, {
      method: 'POST',
    });
    assert.equal(notReady.status, 400);
    assert.equal(lastRecordName, claimBody.claim.recordName);
    assert.match(
      (await readJson<{ error: string }>(notReady)).error,
      /_maplestack\./,
    );

    txtValue = claimBody.claim.recordValue;
    resolveHook = null;
    const verified = await owner.request(`/api/owner/servers/${seed.id}/verify`, {
      method: 'POST',
    });
    assert.equal(verified.status, 200);
    assert.deepEqual(await readJson(verified), {
      verified: true,
      serverId: seed.id,
    });
    txtValue = null;

    state = await readJson<OwnerStateShape>(
      await owner.request('/api/owner/state'),
    );
    const ownedSeed = state.owned.find((item) => item.id === seed.id);
    assert.ok(ownedSeed);
    assert.equal(ownedSeed.verified, true);
    assert.equal(ownedSeed.claim, null);
    assert.ok(!state.available.some((item) => item.id === seed.id));

    const emptyAnalytics = await owner.request(
      `/api/owner/servers/${seed.id}/analytics?days=7`,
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

    const badDays = await owner.request(
      `/api/owner/servers/${seed.id}/analytics?days=10`,
    );
    assert.equal(badDays.status, 400);

    // A visitor views the list, clicks out to the server and votes once.
    const visitor = createClient(app, BASE, '198.51.100.40');
    const listBefore = await readJson<{ servers: PublicServerShape[] }>(
      await visitor.request('/api/toplist'),
    );
    const votesBefore = listBefore.servers.find((item) => item.id === seed.id)?.votes ?? 0;

    const view = await visitor.request('/api/toplist/view', { method: 'POST' });
    assert.equal(view.status, 200);
    const click = await visitor.request(`/api/go/${seed.id}`);
    assert.equal(click.status, 302);
    assert.ok(click.headers.get('location')?.startsWith('http'));

    const vote = await visitor.request(`/api/servers/${seed.id}/vote`, {
      method: 'POST',
    });
    assert.equal(vote.status, 200);
    const voteBody = await readJson<{ votes: number; myVotes: number }>(vote);
    assert.equal(voteBody.votes, votesBefore + 1);
    assert.equal(voteBody.myVotes, 1);

    const repeatVote = await visitor.request(`/api/servers/${seed.id}/vote`, {
      method: 'POST',
    });
    assert.equal(repeatVote.status, 429);
    const repeatBody = await readJson<{ error: string; code: string }>(repeatVote);
    assert.equal(repeatBody.code, 'cooldown');
    assert.match(repeatBody.error, /Try again in 24h\.$/);
    assert.doesNotMatch(repeatBody.error, /60m/);

    const analytics = await owner.request(
      `/api/owner/servers/${seed.id}/analytics?days=7`,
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

    // A second owner cannot read, claim, verify or delete the first owner's listing.
    const other = createClient(app, BASE, '198.51.100.41');
    await registerConfirmed(
      other,
      sent,
      'owner2@example.com',
      'Another-Long-Pass-42',
      '198.51.100.42',
    );
    const user2 = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('owner2@example.com') as { id: string };

    assert.equal(
      (await other.request(`/api/owner/servers/${seed.id}/claim`, { method: 'POST' }))
        .status,
      409,
    );
    assert.equal(
      (await other.request(`/api/owner/servers/${seed.id}/verify`, { method: 'POST' }))
        .status,
      403,
    );
    assert.equal(
      (await other.request(`/api/owner/servers/${seed.id}/analytics?days=30`)).status,
      403,
    );
    assert.equal(
      (await other.request(`/api/owner/servers/${seed.id}`, { method: 'DELETE' })).status,
      403,
    );
    const otherState = await readJson<OwnerStateShape>(
      await other.request('/api/owner/state'),
    );
    assert.equal(otherState.owned.length, 0);
    assert.ok(!otherState.available.some((item) => item.id === seed.id));

    // Pending listing cap: five unverified listings are allowed, a sixth is not.
    for (let index = 2; index <= 5; index += 1) {
      const added = await owner.request('/api/servers', {
        method: 'POST',
        body: listingDraft(index),
      });
      assert.equal(added.status, 201);
    }
    const sixth = await owner.request('/api/servers', {
      method: 'POST',
      body: listingDraft(6),
    });
    assert.equal(sixth.status, 409);
    assert.match(
      (await readJson<{ error: string }>(sixth)).error,
      /Verify or remove your pending listings/,
    );

    state = await readJson<OwnerStateShape>(
      await owner.request('/api/owner/state'),
    );
    assert.equal(state.owned.length, 6);
    assert.equal(
      state.owned.filter((item) => !item.verified).length,
      5,
    );
    const pending = state.owned.find((item) => item.id === customServer.id);
    assert.ok(pending?.claim);

    // Verification conflict if another owner takes the listing during the DNS lookup.
    const raceServer = state.owned.find(
      (item) => item.id !== seed.id && item.id !== customServer.id,
    );
    assert.ok(raceServer?.claim);
    txtValue = raceServer.claim.recordValue;
    resolveHook = () => {
      db.prepare('UPDATE servers SET owner_user_id = ? WHERE id = ?').run(
        user2.id,
        raceServer.id,
      );
    };
    const conflict = await owner.request(
      `/api/owner/servers/${raceServer.id}/verify`,
      { method: 'POST' },
    );
    assert.equal(conflict.status, 409);
    assert.match(
      (await readJson<{ error: string }>(conflict)).error,
      /already has an owner/,
    );
    resolveHook = null;
    txtValue = null;

    // Verification conflict if the listing disappears during the DNS lookup.
    txtValue = pending.claim?.recordValue ?? null;
    resolveHook = () => {
      db.prepare('DELETE FROM servers WHERE id = ?').run(customServer.id);
    };
    const missingDuringVerify = await owner.request(
      `/api/owner/servers/${customServer.id}/verify`,
      { method: 'POST' },
    );
    assert.equal(missingDuringVerify.status, 404);
    resolveHook = null;
    txtValue = null;

    // A stored URL with an unsafe scheme is never used for a redirect.
    const remaining = (
      await readJson<OwnerStateShape>(await owner.request('/api/owner/state'))
    ).owned.find((item) => item.id !== seed.id);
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
      (await owner.request(`/api/owner/servers/${remaining.id}`, { method: 'DELETE' }))
        .status,
      200,
    );
    const deleteSeed = await owner.request(`/api/owner/servers/${seed.id}`, {
      method: 'DELETE',
    });
    assert.equal(deleteSeed.status, 400);
  } finally {
    cleanup();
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
      { method: 'POST', body: { email: 'verified@example.com' }, ip: '198.51.100.69' },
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
    assert.equal((await otherDevice.request('/api/owner/state')).status, 200);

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
    const firstResetMail = latestEmail(sent, 'reset-owner@example.com', 'reset');
    assert.match(firstResetMail.subject, /Reset your MapleStack password/);
    assert.match(
      firstResetMail.text,
      /http:\/\/localhost:3000\/owners\/reset\?token=[A-Za-z0-9_-]{43}/,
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
    assert.equal((await client.request('/api/owner/state')).status, 200);

    // Old sessions on other devices are signed out.
    assert.equal((await otherDevice.request('/api/owner/state')).status, 401);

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
      body: { email: 'reset-owner@example.com', password: 'Fresh-Password-2026' },
      ip: '198.51.100.98',
    });
    assert.equal(freshLoginResponse.status, 200);
    assert.equal((await freshLogin.request('/api/owner/state')).status, 200);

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
    assert.equal((await unconfirmed.request('/api/owner/state')).status, 200);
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
        assert.throws(() => loadConfig(), /APP_BASE_URL is required in production/);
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
        assert.throws(() => loadConfig(), /RESEND_API_KEY is required in production/);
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
        assert.throws(() => loadConfig(), /EMAIL_FROM is required in production/);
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
        body: { email: 'prod@example.com', password: 'Correct-Horse-Battery-9' },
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
        /https:\/\/maple\.example\/owners\/confirm\?token=[A-Za-z0-9_-]{43}/,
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
      assert.equal((await client.request('/api/owner/state')).status, 200);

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
      const client = createClient(trusted.app, 'https://internal.example', undefined);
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
