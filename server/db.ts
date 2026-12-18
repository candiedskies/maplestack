import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TOP_LIST_SEEDS } from '../src/data/servers.ts';
import type { CoverKey, PublicServer, ServerEra } from '../src/types.ts';

export interface ServerRow {
  id: string;
  name: string;
  website: string;
  version: string;
  era: ServerEra;
  rates: string | null;
  description: string;
  tags: string;
  online: number | null;
  online_note: string | null;
  votes: number;
  verified: number;
  since: string | null;
  listed_year: number;
  cover: CoverKey;
  sort_order: number;
  owner_user_id: string | null;
  is_seed: number;
  created_at: number;
  updated_at: number;
}

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: number;
  email_verified_at: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  email_verified_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('confirm', 'reset')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires ON auth_tokens(expires_at);

CREATE TABLE IF NOT EXISTS servers (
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_servers_website ON servers(lower(website));
CREATE INDEX IF NOT EXISTS idx_servers_owner ON servers(owner_user_id);

CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  voter_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_votes_dedupe ON votes(server_id, voter_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_votes_ip_server ON votes(server_id, ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_votes_ip_time ON votes(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_votes_time ON votes(created_at);

CREATE TABLE IF NOT EXISTS voter_totals (
  voter_hash TEXT PRIMARY KEY,
  votes INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_stats (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  votes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (server_id, day)
);

CREATE TABLE IF NOT EXISTS view_seen (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  visitor_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (server_id, visitor_hash, day)
);
CREATE INDEX IF NOT EXISTS idx_view_seen_day ON view_seen(day);

CREATE TABLE IF NOT EXISTS claims (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id)
);
`;

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // The transaction may already be closed.
    }
    throw error;
  }
}

function insertSeedServers(db: DatabaseSync): void {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO servers (
      id, name, website, version, era, rates, description, tags,
      online, online_note, votes, verified, since,
      listed_year, cover, sort_order, owner_user_id, is_seed,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
  `);
  const now = Date.now();

  withTransaction(db, () => {
    for (const seed of TOP_LIST_SEEDS) {
      insert.run(
        seed.id,
        seed.name,
        seed.website,
        seed.version,
        seed.era,
        seed.rates ?? null,
        seed.description,
        JSON.stringify(seed.tags),
        seed.online,
        seed.onlineNote ?? null,
        seed.votes,
        seed.verified ? 1 : 0,
        seed.since ?? null,
        seed.listedYear,
        seed.cover,
        seed.order,
        now,
        now,
      );
    }
  });
}

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(path);
  if (path !== ':memory:') {
    try {
      chmodSync(path, 0o600);
    } catch {
      // File permissions are best effort on some hosts.
    }
  }
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;',
  );
  db.exec(SCHEMA);
  const userColumns = db
    .prepare('PRAGMA table_info(users)')
    .all() as unknown as { name: string }[];
  if (!userColumns.some((column) => column.name === 'email_verified_at')) {
    // Accounts created before email confirmation existed are grandfathered in,
    // so adding this check does not lock out current owners.
    withTransaction(db, () => {
      db.exec('ALTER TABLE users ADD COLUMN email_verified_at INTEGER');
      db.prepare(
        'UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL',
      ).run();
    });
  }
  insertSeedServers(db);
  return db;
}

export function pruneTracking(db: DatabaseSync, now: number): void {
  const cutoff = now - 48 * 60 * 60 * 1000;
  db.prepare('DELETE FROM votes WHERE created_at < ?').run(cutoff);
  db.prepare('DELETE FROM view_seen WHERE day < ?').run(utcDay(cutoff));
}

export function pruneExpiredSessions(db: DatabaseSync, now: number): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
}

export function pruneExpiredAuthTokens(db: DatabaseSync, now: number): void {
  db.prepare('DELETE FROM auth_tokens WHERE expires_at <= ?').run(now);
}

function parseTags(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((tag): tag is string => typeof tag === 'string')
      : [];
  } catch {
    return [];
  }
}

export function rowToPublicServer(row: ServerRow): PublicServer {
  return {
    id: row.id,
    name: row.name,
    website: row.website,
    version: row.version,
    era: row.era,
    rates: row.rates ?? undefined,
    description: row.description,
    tags: parseTags(row.tags),
    online: row.online === null ? null : Number(row.online),
    onlineNote: row.online_note ?? undefined,
    votes: Number(row.votes),
    verified: row.verified === 1,
    since: row.since ?? undefined,
    listedYear: Number(row.listed_year),
    cover: row.cover,
    order: Number(row.sort_order),
    isCustom: row.is_seed === 0,
  };
}

