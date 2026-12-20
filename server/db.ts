import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TOP_LIST_SEEDS } from '../src/data/servers.ts';
import type {
  AppDatabase,
  DbRunResult,
  DbStatement,
  SqlValue,
} from './database.ts';
import {
  SCHEMA,
  SERVERS_TABLE_BODY,
  type ServerRow,
  type UserRow,
} from './db-shared.ts';

export type { ServerRow, UserRow };

function withRawTransaction<T>(db: DatabaseSync, fn: () => T): T {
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
  const columns = db.prepare('PRAGMA table_info(servers)').all() as unknown as {
    name: string;
  }[];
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

  withRawTransaction(db, () => {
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

export class NodeDatabase implements AppDatabase {
  private readonly raw: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    }
    this.raw = new DatabaseSync(path);
    if (path !== ':memory:') {
      try {
        chmodSync(path, 0o600);
      } catch {
        // File permissions are best effort on some hosts.
      }
    }
    this.raw.exec(
      'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;',
    );
    this.raw.exec(SCHEMA);
    const userColumns = this.raw
      .prepare('PRAGMA table_info(users)')
      .all() as unknown as { name: string }[];
    if (!userColumns.some((column) => column.name === 'email_verified_at')) {
      // Accounts created before email confirmation existed are grandfathered in,
      // so adding this check does not lock out current owners.
      withRawTransaction(this.raw, () => {
        this.raw.exec('ALTER TABLE users ADD COLUMN email_verified_at INTEGER');
        this.raw
          .prepare(
            'UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL',
          )
          .run();
      });
    }
    migrateServersTable(this.raw);
    insertSeedServers(this.raw);
  }

  prepare(sql: string) {
    return this.raw.prepare(sql);
  }

  close(): void {
    this.raw.close();
  }

  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  async get<T>(sql: string, ...params: SqlValue[]): Promise<T | undefined> {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  async all<T>(sql: string, ...params: SqlValue[]): Promise<T[]> {
    return this.raw.prepare(sql).all(...params) as unknown as T[];
  }

  async run(sql: string, ...params: SqlValue[]): Promise<DbRunResult> {
    const result = this.raw.prepare(sql).run(...params);
    return {
      changes: Number(result.changes),
      lastRowId: Number(result.lastInsertRowid),
    };
  }

  async batch(statements: DbStatement[]): Promise<DbRunResult[]> {
    if (statements.length === 0) return [];
    return withRawTransaction(this.raw, () =>
      statements.map((entry) => {
        const result = this.raw.prepare(entry.sql).run(...entry.params);
        return {
          changes: Number(result.changes),
          lastRowId: Number(result.lastInsertRowid),
        };
      }),
    );
  }
}

export function openDatabase(path: string): NodeDatabase {
  return new NodeDatabase(path);
}
