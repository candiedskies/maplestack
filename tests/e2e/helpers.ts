import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type BrowserContext } from '@playwright/test';

export const BASE_URL = 'http://127.0.0.1:4173';
export const E2E_MAIL_SINK = join(tmpdir(), 'maplestack-e2e', 'emails.jsonl');
export const E2E_DATABASE_PATH = join(tmpdir(), 'maplestack-e2e', 'e2e.db');

export const OWNER_EMAIL = 'owner@example.com';
export const OWNER_PASSWORD = 'Correct-Horse-Battery-9';
export const STAFF_EMAIL = 'staff@example.com';
export const STAFF_PASSWORD = 'Another-Long-Pass-42';

export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export function readEmails(): SentEmail[] {
  try {
    return readFileSync(E2E_MAIL_SINK, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as SentEmail);
  } catch {
    return [];
  }
}

export async function waitForEmail(
  to: string,
  kind: 'confirm' | 'reset' = 'confirm',
): Promise<SentEmail> {
  const deadline = Date.now() + 10_000;
  const marker = `/account/${kind}?token=`;
  while (Date.now() < deadline) {
    const match = [...readEmails()]
      .reverse()
      .find((message) => message.to === to && message.text.includes(marker));
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No ${kind} email arrived for ${to}.`);
}

export function extractAuthLink(
  message: SentEmail,
  kind: 'confirm' | 'reset',
): string {
  const match = message.text.match(
    new RegExp(`(?:https?://[^\\s]+)?/account/${kind}\\?token=[A-Za-z0-9_-]+`),
  );
  expect(match, `expected an ${kind} link in the email`).not.toBeNull();
  const link = match?.[0] ?? '';
  return link.startsWith('http') ? link : `${BASE_URL}${link}`;
}

export function seedStatsRefreshRateLimitError(): void {
  const db = new DatabaseSync(E2E_DATABASE_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const setSetting = db.prepare(
      'INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)',
    );
    setSetting.run('stats_last_attempt_at', String(Date.now()));
    // Old saved summaries have the rate-limit error but no rateLimited flag.
    setSetting.run(
      'stats_last_scan',
      JSON.stringify({
        at: '2026-12-20T12:00:00.000Z',
        status: 'error',
        considered: 20,
        refreshed: 0,
        failed: 4,
        error:
          'GitHub rate limit reached. Try again later or set GITHUB_TOKEN.',
      }),
    );
  } finally {
    db.close();
  }
}

export async function registerAndConfirmViaApi(
  context: BrowserContext,
  email: string,
  password: string,
): Promise<void> {
  const headers = { Origin: BASE_URL };
  const registered = await context.request.post(
    `${BASE_URL}/api/auth/register`,
    { data: { email, password }, headers },
  );
  expect(registered.status()).toBe(201);
  const mail = await waitForEmail(email, 'confirm');
  const token = new URL(extractAuthLink(mail, 'confirm')).searchParams.get(
    'token',
  );
  const confirmed = await context.request.post(`${BASE_URL}/api/auth/confirm`, {
    data: { token },
    headers,
  });
  expect(confirmed.status()).toBe(200);
}
