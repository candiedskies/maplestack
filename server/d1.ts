import {
  type AppDatabase,
  type DbRunResult,
  type DbStatement,
  type SqlValue,
} from './database.ts';
import { SCHEMA, seedServerStatements } from './db-shared.ts';

export interface D1ResultLike {
  meta?: { changes?: number; last_row_id?: number };
}

export interface D1PreparedLike {
  bind(...values: SqlValue[]): D1PreparedLike;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results?: T[] }>;
  run(): Promise<D1ResultLike>;
}

export interface D1Like {
  prepare(sql: string): D1PreparedLike;
  batch(statements: D1PreparedLike[]): Promise<D1ResultLike[]>;
  exec(sql: string): Promise<unknown>;
}

function normalizeResult(result: D1ResultLike | undefined): DbRunResult {
  return {
    changes: Number(result?.meta?.changes ?? 0),
    lastRowId:
      result?.meta?.last_row_id === undefined
        ? undefined
        : Number(result.meta.last_row_id),
  };
}

export function createD1Database(d1: D1Like): AppDatabase {
  return {
    async get<T>(sql: string, ...params: SqlValue[]): Promise<T | undefined> {
      const row = await d1
        .prepare(sql)
        .bind(...params)
        .first<T>();
      return row ?? undefined;
    },
    async all<T>(sql: string, ...params: SqlValue[]): Promise<T[]> {
      const result = await d1
        .prepare(sql)
        .bind(...params)
        .all<T>();
      return result.results ?? [];
    },
    async run(sql: string, ...params: SqlValue[]): Promise<DbRunResult> {
      return normalizeResult(
        await d1
          .prepare(sql)
          .bind(...params)
          .run(),
      );
    },
    async batch(statements: DbStatement[]): Promise<DbRunResult[]> {
      if (statements.length === 0) return [];
      const prepared = statements.map((entry) =>
        d1.prepare(entry.sql).bind(...entry.params),
      );
      const results = await d1.batch(prepared);
      return results.map((result) => normalizeResult(result));
    },
    async exec(sql: string): Promise<void> {
      await d1.exec(sql);
    },
  };
}

const readyDatabases = new WeakMap<object, Promise<void>>();

async function initializeD1(d1: D1Like): Promise<void> {
  // D1 has no per-isolate setup hook, so every cold isolate calls this. Skip
  // the DDL batch when the schema already exists to avoid extra D1 work.
  const schemaReady = await d1
    .prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('site_settings', 'project_candidates', 'project_stats')",
    )
    .first<{ count: number }>();
  if (Number(schemaReady?.count ?? 0) < 3) {
    const schemaStatements = SCHEMA.split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    await d1.batch(schemaStatements.map((statement) => d1.prepare(statement)));
  }
  const existing = await d1
    .prepare('SELECT 1 AS found FROM servers LIMIT 1')
    .first<{ found: number }>();
  if (!existing) {
    await createD1Database(d1).batch(seedServerStatements(Date.now()));
  }
}

export function ensureD1Ready(d1: D1Like): Promise<void> {
  let ready = readyDatabases.get(d1);
  if (!ready) {
    ready = initializeD1(d1).catch((error) => {
      readyDatabases.delete(d1);
      throw error;
    });
    readyDatabases.set(d1, ready);
  }
  return ready;
}

function randomHex(bytes: number): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export async function resolveAppSecret(
  db: AppDatabase,
  envSecret: string | undefined,
): Promise<string> {
  const provided = envSecret?.trim();
  if (provided) return provided;
  await db.run(
    "INSERT OR IGNORE INTO site_settings (key, value) VALUES ('app_secret', ?)",
    randomHex(32),
  );
  const row = await db.get<{ value: string }>(
    "SELECT value FROM site_settings WHERE key = 'app_secret'",
  );
  if (!row?.value) {
    throw new Error('Could not load the site secret.');
  }
  return row.value;
}
