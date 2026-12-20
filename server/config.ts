import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface AppConfig {
  isProduction: boolean;
  port: number;
  host: string;
  databasePath: string;
  appSecret: string;
  trustProxy: boolean;
  allowedOrigins: string[];
  secureCookies: boolean;
  serveFrontend: boolean;
  sessionCookieName: string;
  voterCookieName: string;
  sessionTtlMs: number;
  resendApiKey: string;
  emailFrom: string;
  appBaseUrl: string;
  adminEmails: string[];
}

export function isAdminEmail(email: string, config: AppConfig): boolean {
  return config.adminEmails.includes(email.trim().toLowerCase());
}

function loadAdminEmails(raw: string | undefined): string[] {
  const values = (raw ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  for (const value of values) {
    if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new Error(
        'ADMIN_EMAILS must be a comma-separated list of valid email addresses.',
      );
    }
  }
  return [...new Set(values)];
}

function loadPort(raw: string | undefined, isProduction: boolean): number {
  const value = raw?.trim();
  if (!value) return isProduction ? 3000 : 8787;
  if (!/^\d+$/.test(value)) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  return port;
}

function loadTrustProxy(
  raw: string | undefined,
  isProduction: boolean,
  isLoopback: boolean,
): boolean {
  if (raw === undefined) return !isProduction && isLoopback;
  const value = raw.trim();
  if (value === '1') return true;
  if (value === '0') return false;
  throw new Error('TRUST_PROXY must be 1 or 0.');
}

function loadAllowedOrigins(
  raw: string | undefined,
  isProduction: boolean,
): string[] {
  const origins = new Set<string>();
  for (const entry of (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)) {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(
        'APP_ORIGINS must be a comma-separated list of origins, for example https://maplestack.example.',
      );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(
        'APP_ORIGINS entries must start with http:// or https://.',
      );
    }
    if (url.username || url.password) {
      throw new Error(
        'APP_ORIGINS entries must not include a user name or password.',
      );
    }
    if (
      (url.pathname !== '/' && url.pathname !== '') ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        'APP_ORIGINS entries must be origins, like https://maplestack.example, with no path, query or hash.',
      );
    }
    if (isProduction && url.protocol !== 'https:') {
      throw new Error('APP_ORIGINS entries must use https in production.');
    }
    // url.origin lowercases the host and removes default ports like :443.
    origins.add(url.origin);
  }
  return [...origins];
}

function readDevSecret(path: string): string {
  try {
    if (existsSync(path)) {
      const existing = readFileSync(path, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const generated = randomBytes(48).toString('hex');
    writeFileSync(path, `${generated}\n`, { mode: 0o600 });
    return generated;
  } catch {
    console.warn(
      '[config] Could not save a dev secret file. Using a temporary secret for this run.',
    );
    return randomBytes(48).toString('hex');
  }
}

function loadAppBaseUrl(
  raw: string | undefined,
  isProduction: boolean,
): string {
  const value = raw?.trim() || (isProduction ? '' : 'http://localhost:3000');
  if (!value) {
    throw new Error(
      'APP_BASE_URL is required in production. Set it to the public site origin, for example https://maplestack.example.',
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('APP_BASE_URL must be a valid web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('APP_BASE_URL must start with http:// or https://.');
  }
  if (isProduction && url.protocol !== 'https:') {
    throw new Error('APP_BASE_URL must use https in production.');
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error(
      'APP_BASE_URL must be a site origin, like https://maplestack.example, with no path or query.',
    );
  }
  return url.origin;
}

function loadAppSecret(
  envSecret: string | undefined,
  isProduction: boolean,
  databasePath: string,
): string {
  const provided = envSecret?.trim();
  if (provided) {
    if (provided.length < 32) {
      throw new Error('APP_SECRET must be at least 32 characters long.');
    }
    return provided;
  }
  if (isProduction) {
    throw new Error(
      'APP_SECRET is required in production. Set a random value of at least 32 characters.',
    );
  }
  return readDevSecret(resolve(dirname(databasePath), '.dev-secret'));
}

export function loadConfig(): AppConfig {
  const env = process.env;
  const isProduction = env.NODE_ENV === 'production';
  const port = loadPort(env.PORT, isProduction);
  const host = env.HOST?.trim() || (isProduction ? '0.0.0.0' : '127.0.0.1');
  const databasePath = resolve(
    env.DATABASE_PATH?.trim() || 'data/maplestack.db',
  );
  const appSecret = loadAppSecret(env.APP_SECRET, isProduction, databasePath);
  const isLoopback =
    host === '127.0.0.1' || host === 'localhost' || host === '::1';
  // In dev the API binds to loopback and only the Vite proxy can reach it.
  const trustProxy = loadTrustProxy(env.TRUST_PROXY, isProduction, isLoopback);
  const allowedOrigins = loadAllowedOrigins(env.APP_ORIGINS, isProduction);
  const adminEmails = loadAdminEmails(env.ADMIN_EMAILS);
  const cookiePrefix = isProduction ? '__Host-' : '';
  const appBaseUrl = loadAppBaseUrl(env.APP_BASE_URL, isProduction);
  const resendApiKey = env.RESEND_API_KEY?.trim() || '';
  if (isProduction && !resendApiKey) {
    throw new Error(
      'RESEND_API_KEY is required in production. Create a Resend API key and verify your sending domain.',
    );
  }
  const emailFrom =
    env.EMAIL_FROM?.trim() ||
    (isProduction ? '' : 'MapleStack <noreply@localhost>');
  if (!emailFrom) {
    throw new Error(
      'EMAIL_FROM is required in production. Use an address on your verified sending domain, for example MapleStack <noreply@maplestack.example>.',
    );
  }
  if (
    !/^[^\s@]+@[^\s@]+$/.test(
      emailFrom.replace(/^.*</, '').replace(/>$/, '').trim(),
    )
  ) {
    throw new Error('EMAIL_FROM must include a valid email address.');
  }

  return {
    isProduction,
    port,
    host,
    databasePath,
    appSecret,
    trustProxy,
    allowedOrigins,
    secureCookies: isProduction,
    serveFrontend: isProduction,
    sessionCookieName: `${cookiePrefix}maplestack_session`,
    voterCookieName: `${cookiePrefix}maplestack_voter`,
    sessionTtlMs: 14 * 24 * 60 * 60 * 1000,
    resendApiKey,
    emailFrom,
    appBaseUrl,
    adminEmails,
  };
}
