import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { isIP } from 'node:net';
import { hash, verify } from '@node-rs/argon2';
import { getConnInfo } from '@hono/node-server/conninfo';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AppConfig } from './config.ts';

const ARGON_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

const VOTER_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
const DUMMY_PASSWORD = 'not-a-real-password-used-for-timing-only';

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface Security {
  hashPassword(password: string): Promise<string>;
  verifyPassword(storedHash: string | null, password: string): Promise<boolean>;
  createSessionToken(): string;
  hashSessionToken(token: string): string;
  getSessionToken(c: Context): string | undefined;
  setSessionCookie(c: Context, token: string): void;
  clearSessionCookie(c: Context): void;
  ensureVoter(c: Context): { voterHash: string };
  getIpHash(c: Context): string;
  emailFingerprint(email: string): string;
  isAllowedOrigin(origin: string, host: string): boolean;
  rateLimit(key: string, limit: number, windowMs: number): RateLimitResult;
}

function normalizeHostForProtocol(host: string, protocol: string): string {
  const value = host.trim().toLowerCase();
  if (protocol === 'https:' && value.endsWith(':443'))
    return value.slice(0, -4);
  if (protocol === 'http:' && value.endsWith(':80')) return value.slice(0, -3);
  return value;
}

function deriveKey(secret: string, label: string): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(secret, 'utf8'),
      Buffer.from('maplestack-backend-v1'),
      Buffer.from(label),
      32,
    ),
  );
}

export function createSecurity(config: AppConfig): Security {
  const voterKey = deriveKey(config.appSecret, 'voter-cookie');
  const ipKey = deriveKey(config.appSecret, 'ip-hash');
  const emailKey = deriveKey(config.appSecret, 'email-hash');
  let dummyHash: Promise<string> | null = null;

  async function getDummyHash(): Promise<string> {
    dummyHash ??= hash(DUMMY_PASSWORD, ARGON_OPTIONS);
    return dummyHash;
  }

  function signVoterId(id: string): string {
    return createHmac('sha256', voterKey).update(id).digest('base64url');
  }

  function verifyVoterValue(value: string): string | null {
    const separator = value.indexOf('.');
    if (separator <= 0) return null;
    const id = value.slice(0, separator);
    const signature = value.slice(separator + 1);
    if (!/^[a-f0-9]{32}$/.test(id) || !signature) return null;
    const expected = signVoterId(id);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return id;
  }

  const buckets = new Map<string, number[]>();

  function rateLimit(
    key: string,
    limit: number,
    windowMs: number,
  ): RateLimitResult {
    const now = Date.now();
    const cutoff = now - windowMs;
    const hits = (buckets.get(key) ?? []).filter((time) => time > cutoff);
    if (hits.length >= limit) {
      buckets.set(key, hits);
      const oldest = hits[0] ?? now;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((oldest + windowMs - now) / 1000),
        ),
      };
    }
    hits.push(now);
    buckets.set(key, hits);

    if (buckets.size > 5000) {
      for (const [bucketKey, bucketHits] of buckets) {
        const last = bucketHits[bucketHits.length - 1] ?? 0;
        if (last <= now - 24 * 60 * 60 * 1000) buckets.delete(bucketKey);
      }
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }

  return {
    hashPassword(password) {
      return hash(password, ARGON_OPTIONS);
    },

    async verifyPassword(storedHash, password) {
      try {
        const encoded = storedHash ?? (await getDummyHash());
        const ok = await verify(encoded, password);
        return storedHash !== null && ok;
      } catch {
        return false;
      }
    },

    createSessionToken() {
      return randomBytes(32).toString('base64url');
    },

    hashSessionToken(token) {
      return createHash('sha256').update(token).digest('hex');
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

    ensureVoter(c) {
      const raw = getCookie(c, config.voterCookieName);
      let id = raw ? verifyVoterValue(raw) : null;
      if (!id) {
        id = randomBytes(16).toString('hex');
        setCookie(c, config.voterCookieName, `${id}.${signVoterId(id)}`, {
          httpOnly: true,
          secure: config.secureCookies,
          sameSite: 'Lax',
          path: '/',
          maxAge: VOTER_COOKIE_MAX_AGE,
        });
      }
      return {
        voterHash: createHmac('sha256', voterKey)
          .update(`voter:${id}`)
          .digest('hex'),
      };
    },

    getIpHash(c) {
      let ip = 'unknown';
      if (config.trustProxy) {
        const forwarded = c.req.header('x-forwarded-for');
        if (forwarded) {
          // Use the rightmost valid address: the trusted proxy appends it.
          // A client-supplied prefix cannot spoof the rate-limit key.
          const parts = forwarded.split(',');
          for (let index = parts.length - 1; index >= 0; index -= 1) {
            const candidate = parts[index].trim();
            if (candidate && isIP(candidate)) {
              ip = candidate;
              break;
            }
          }
        }
      }
      if (ip === 'unknown') {
        try {
          ip = getConnInfo(c).remote.address || 'unknown';
        } catch {
          ip = 'unknown';
        }
      }
      return createHmac('sha256', ipKey).update(ip).digest('hex');
    },

    emailFingerprint(email) {
      return createHmac('sha256', emailKey)
        .update(email.trim().toLowerCase())
        .digest('hex');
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

    rateLimit,
  };
}
