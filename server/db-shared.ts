import { TOP_LIST_SEEDS } from '../src/data/servers.ts';
import type {
  AccountServer,
  CoverKey,
  PublicServer,
  ServerEra,
} from '../src/types.ts';
import { stmt, type AppDatabase, type DbStatement } from './database.ts';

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

export const SERVERS_TABLE_BODY = `(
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

export const SCHEMA = `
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

CREATE TABLE IF NOT EXISTS project_candidates (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  repo_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  version TEXT NOT NULL,
  summary TEXT NOT NULL,
  why TEXT NOT NULL,
  good_for TEXT NOT NULL,
  tags TEXT NOT NULL,
  topics TEXT NOT NULL,
  language TEXT NOT NULL,
  license TEXT,
  stars INTEGER NOT NULL DEFAULT 0,
  forks INTEGER NOT NULL DEFAULT 0,
  issues INTEGER NOT NULL DEFAULT 0,
  homepage TEXT,
  repo_created_at TEXT NOT NULL,
  pushed_at TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  discovered_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_candidates_status ON project_candidates(status, discovered_at);

CREATE TABLE IF NOT EXISTS project_stats (
  repo_key TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  stars INTEGER NOT NULL DEFAULT 0,
  forks INTEGER NOT NULL DEFAULT 0,
  issues INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL,
  license TEXT,
  homepage TEXT,
  repo_created_at TEXT NOT NULL,
  pushed_at TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER NOT NULL
);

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

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT NOT NULL,
  hit_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_bucket ON rate_limits(bucket_key, hit_at);
CREATE INDEX IF NOT EXISTS idx_rate_limits_time ON rate_limits(hit_at);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function seedServerStatements(now: number): DbStatement[] {
  return TOP_LIST_SEEDS.map((seed) =>
    stmt(
      `INSERT OR IGNORE INTO servers (
        id, name, website, version, era, rates, description, tags,
        online, online_note, votes, since,
        listed_year, cover, sort_order, owner_user_id, is_seed,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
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
    ),
  );
}

export async function pruneTracking(
  db: AppDatabase,
  now: number,
): Promise<void> {
  const cutoff = now - 48 * 60 * 60 * 1000;
  await db.batch([
    stmt('DELETE FROM votes WHERE created_at < ?', cutoff),
    stmt('DELETE FROM view_seen WHERE day < ?', utcDay(cutoff)),
  ]);
}

export async function pruneExpiredSessions(
  db: AppDatabase,
  now: number,
): Promise<void> {
  await db.run('DELETE FROM sessions WHERE expires_at <= ?', now);
}

export async function pruneExpiredAuthTokens(
  db: AppDatabase,
  now: number,
): Promise<void> {
  await db.run('DELETE FROM auth_tokens WHERE expires_at <= ?', now);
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
