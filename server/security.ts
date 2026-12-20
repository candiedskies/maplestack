import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AppConfig } from './config-shared.ts';
import { stmt, type AppDatabase } from './database.ts';

const VOTER_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
const DUMMY_PASSWORD = 'not-a-real-password-used-for-timing-only';
// Cloudflare Workers Web Crypto rejects PBKDF2 iteration counts above 100,000.
const PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface Security {
  hashPassword(password: string): Promise<string>;
  verifyPassword(storedHash: string | null, password: string): Promise<boolean>;
  createSessionToken(): string;
  hashSessionToken(token: string): Promise<string>;
  getSessionToken(c: Context): string | undefined;
  setSessionCookie(c: Context, token: string): void;
  clearSessionCookie(c: Context): void;
  ensureVoter(c: Context): Promise<{ voterHash: string }>;
  getIpHash(c: Context): Promise<string>;
  emailFingerprint(email: string): Promise<string>;
  isAllowedOrigin(origin: string, host: string): boolean;
  rateLimit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult>;
}

function normalizeHostForProtocol(host: string, protocol: string): string {
  const value = host.trim().toLowerCase();
  if (protocol === 'https:' && value.endsWith(':443'))
    return value.slice(0, -4);
  if (protocol === 'http:' && value.endsWith(':80')) return value.slice(0, -3);
  return value;
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlToBytes(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return diff === 0;
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

function isIPv4(value: string): boolean {
  const parts = value.split('.');
  return (
    parts.length === 4 &&
    parts.every(
      (part) =>
        /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255,
    )
  );
}

function isIPv6(value: string): boolean {
  if (!value.includes(':')) return false;
  const withoutZone = value.split('%')[0] ?? value;
  const doubleColon = withoutZone.indexOf('::');
  if (doubleColon !== -1 && withoutZone.indexOf('::', doubleColon + 1) !== -1) {
    return false;
  }
  const left =
    doubleColon === -1 ? withoutZone : withoutZone.slice(0, doubleColon);
  const right = doubleColon === -1 ? null : withoutZone.slice(doubleColon + 2);
  const leftGroups = left ? left.split(':') : [];
  const rightGroups = right ? right.split(':') : [];
  const groups = [...leftGroups, ...rightGroups];
  let count = 0;
  let hasIPv4 = false;
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index] ?? '';
    if (group.includes('.')) {
      if (hasIPv4 || index !== groups.length - 1 || !isIPv4(group)) {
        return false;
      }
      hasIPv4 = true;
      count += 2;
    } else {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return false;
      count += 1;
    }
  }
  if (doubleColon === -1) return count === 8;
  return count <= 7;
}

function isIp(value: string): boolean {
  return isIPv4(value) || isIPv6(value);
}

async function pbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const saltCopy = new Uint8Array(salt.length);
  saltCopy.set(salt);
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations,
      hash: 'SHA-256',
    },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function parsePasswordHash(
  storedHash: string,
): { iterations: number; salt: Uint8Array; hash: Uint8Array } | null {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return null;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) return null;
  const salt = base64UrlToBytes(parts[2] ?? '');
  const hash = base64UrlToBytes(parts[3] ?? '');
  if (!salt || !hash || hash.length !== 32) return null;
  return { iterations, salt, hash };
}

export function createSecurity(config: AppConfig, db: AppDatabase): Security {
  const hmacKeyPromise = crypto.subtle.importKey(
    'raw',
    encoder.encode(config.appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  let dummyHash: Promise<string> | null = null;

  async function hmac(label: string, data: string): Promise<Uint8Array> {
    const key = await hmacKeyPromise;
    const signature = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(`maplestack-backend-v1:${label}:${data}`),
    );
    return new Uint8Array(signature);
  }

  async function hmacHex(label: string, data: string): Promise<string> {
    return bytesToHex(await hmac(label, data));
  }

  function getDummyHash(): Promise<string> {
    dummyHash ??= hashPassword(DUMMY_PASSWORD);
    return dummyHash;
  }

  async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
    return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(hash)}`;
  }

  async function verifyPassword(
    storedHash: string | null,
    password: string,
  ): Promise<boolean> {
    try {
      const encoded = storedHash ?? (await getDummyHash());
      const parsed = parsePasswordHash(encoded);
      if (!parsed) {
        // Still spend one derivation for unknown hashes when no real hash is
        // present, so a missing account is not faster than a wrong password.
        if (!storedHash) {
          await pbkdf2(password, randomBytes(16), PBKDF2_ITERATIONS);
        }
        return false;
      }
      const candidate = await pbkdf2(password, parsed.salt, parsed.iterations);
      return (
        storedHash !== null && timingSafeEqualBytes(candidate, parsed.hash)
      );
    } catch {
      return false;
    }
  }

  async function signVoterId(id: string): Promise<string> {
    return bytesToBase64Url(await hmac('voter-cookie', id));
  }

  async function verifyVoterValue(value: string): Promise<string | null> {
    const separator = value.indexOf('.');
    if (separator <= 0) return null;
    const id = value.slice(0, separator);
    const signature = value.slice(separator + 1);
    if (!/^[a-f0-9]{32}$/.test(id) || !signature) return null;
    const expectedBytes = base64UrlToBytes(await signVoterId(id));
    const providedBytes = base64UrlToBytes(signature);
    if (!expectedBytes || !providedBytes) return null;
    return timingSafeEqualBytes(expectedBytes, providedBytes) ? id : null;
  }

  return {
    hashPassword,

    verifyPassword,

    createSessionToken() {
      return bytesToBase64Url(randomBytes(32));
    },

    async hashSessionToken(token) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(token),
      );
      return bytesToHex(new Uint8Array(digest));
    },

    getSessionToken(c) {
      return getCookie(c, config.sessionCookieName);
    },

    setSessionCookie(c, token) {
      setCookie(c, config.sessionCookieName, token, {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: 'Lax',
        path: '/',
        maxAge: Math.floor(config.sessionTtlMs / 1000),
      });
    },

    clearSessionCookie(c) {
      deleteCookie(c, config.sessionCookieName, {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: 'Lax',
        path: '/',
      });
    },

    async ensureVoter(c) {
      const raw = getCookie(c, config.voterCookieName);
      let id = raw ? await verifyVoterValue(raw) : null;
      if (!id) {
        id = bytesToHex(randomBytes(16));
        const signature = await signVoterId(id);
        setCookie(c, config.voterCookieName, `${id}.${signature}`, {
          httpOnly: true,
          secure: config.secureCookies,
          sameSite: 'Lax',
          path: '/',
          maxAge: VOTER_COOKIE_MAX_AGE,
        });
      }
      return {
        voterHash: await hmacHex('voter-hash', `voter:${id}`),
      };
    },

    async getIpHash(c) {
      let ip = 'unknown';
      // Cloudflare Workers set CF-Connecting-IP to the real client address.
      const connectingIp = c.req.header('cf-connecting-ip')?.trim();
      if (connectingIp && isIp(connectingIp)) {
        ip = connectingIp;
      } else if (config.trustProxy) {
        const forwarded = c.req.header('x-forwarded-for');
        if (forwarded) {
          // Use the rightmost valid address: the trusted proxy appends it.
          // A client-supplied prefix cannot spoof the rate-limit key.
          const parts = forwarded.split(',');
          for (let index = parts.length - 1; index >= 0; index -= 1) {
            const candidate = parts[index]?.trim() ?? '';
            if (candidate && isIp(candidate)) {
              ip = candidate;
              break;
            }
          }
        }
      }
      if (ip === 'unknown') {
        const realIp = c.req.header('x-real-ip')?.trim();
        if (realIp && isIp(realIp)) ip = realIp;
      }
      return hmacHex('ip-hash', ip);
    },

    async emailFingerprint(email) {
      return hmacHex('email-hash', email.trim().toLowerCase());
    },

    isAllowedOrigin(origin, host) {
      try {
        const url = new URL(origin);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
        if (config.allowedOrigins.includes(url.origin)) return true;
        if (!host) return false;
        if (
          normalizeHostForProtocol(url.host, url.protocol) !==
          normalizeHostForProtocol(host, url.protocol)
        ) {
          return false;
        }
        // In production the site runs over HTTPS. An http:// origin on the
        // same host is a different origin and must not pass the CSRF check.
        return !config.secureCookies || url.protocol === 'https:';
      } catch {
        return false;
      }
    },

    async rateLimit(key, limit, windowMs) {
      const now = Date.now();
      const cutoff = now - windowMs;
      const [insert] = await db.batch([
        stmt(
          `INSERT INTO rate_limits (bucket_key, hit_at)
           SELECT ?, ?
           WHERE (
             SELECT COUNT(*) FROM rate_limits
             WHERE bucket_key = ? AND hit_at > ?
           ) < ?`,
          key,
          now,
          key,
          cutoff,
          limit,
        ),
        stmt(
          'DELETE FROM rate_limits WHERE hit_at <= ?',
          now - 24 * 60 * 60 * 1000,
        ),
      ]);
      if ((insert?.changes ?? 0) > 0) {
        return { allowed: true, retryAfterSeconds: 0 };
      }
      const oldestRow = await db.get<{ oldest: number | null }>(
        'SELECT MIN(hit_at) AS oldest FROM rate_limits WHERE bucket_key = ? AND hit_at > ?',
        key,
        cutoff,
      );
      const oldest = Number(oldestRow?.oldest ?? now);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((oldest + windowMs - now) / 1000),
        ),
      };
    },
  };
}
