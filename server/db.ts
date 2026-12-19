import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TOP_LIST_SEEDS } from '../src/data/servers.ts';
import type {
  AccountServer,
  CoverKey,
  PublicServer,
  ServerEra,
} from '../src/types.ts';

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
  since: string | null;
  listed_year: number;
  cover: CoverKey;
  sort_order: number;
  owner_user_id: string | null;
  is_seed: number;
  hidden_at: number | null;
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

const SERVERS_TABLE_BODY = `(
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
  since TEXT,
  listed_year INTEGER NOT NULL,
  cover TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  is_seed INTEGER NOT NULL DEFAULT 0 CHECK (is_seed IN (0, 1)),
  hidden_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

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

CREATE TABLE IF NOT EXISTS servers ${SERVERS_TABLE_BODY};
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

CREATE TABLE IF NOT EXISTS saved_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'resource')),
  item_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, item_key)
);

CREATE TABLE IF NOT EXISTS launch_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, step_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'resource')),
  target_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  staff_note TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_pending_target
  ON submissions(kind, target_key) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('confirm', 'reset')),
  recipient TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON email_outbox(next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_email_outbox_user ON email_outbox(user_id, kind);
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

function migrateServersTable(db: DatabaseSync): void {
  const columns = db
    .prepare('PRAGMA table_info(servers)')
    .all() as unknown as { name: string }[];
  const hasVerified = columns.some((column) => column.name === 'verified');
  const hasHiddenAt = columns.some((column) => column.name === 'hidden_at');
  if (!hasVerified && hasHiddenAt) return;

  // SQLite refuses to drop verified because it has a CHECK constraint, so
  // rebuild the table and keep every existing listing and owner link.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DROP TABLE IF EXISTS servers_new');
      db.exec(`CREATE TABLE servers_new ${SERVERS_TABLE_BODY}`);
      db.exec(`
        INSERT INTO servers_new (
          id, name, website, version, era, rates, description, tags,
          online, online_note, votes, since, listed_year, cover, sort_order,
          owner_user_id, is_seed, hidden_at, created_at, updated_at
        )
        SELECT
          id, name, website, version, era, rates, description, tags,
          online, online_note, votes, since, listed_year, cover, sort_order,
          owner_user_id, is_seed, NULL, created_at, updated_at
        FROM servers
      `);
      db.exec('DROP TABLE IF EXISTS claims');
      db.exec('DROP TABLE servers');
      db.exec('ALTER TABLE servers_new RENAME TO servers');
      db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_servers_website ON servers(lower(website));',
      );
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_servers_owner ON servers(owner_user_id);',
      );
      const violations = db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new Error('Servers table migration failed foreign key check.');
      }
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // The transaction may already be closed.
      }
      throw error;
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function insertSeedServers(db: DatabaseSync): void {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO servers (
      id, name, website, version, era, rates, description, tags,
      online, online_note, votes, since,
      listed_year, cover, sort_order, owner_user_id, is_seed,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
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
  migrateServersTable(db);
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
    since: row.since ?? undefined,
    listedYear: Number(row.listed_year),
    cover: row.cover,
    order: Number(row.sort_order),
    isCustom: row.is_seed === 0,
  };
}

export function rowToAccountServer(row: ServerRow): AccountServer {
  return {
    ...rowToPublicServer(row),
    hidden: row.hidden_at !== null,
  };
}
