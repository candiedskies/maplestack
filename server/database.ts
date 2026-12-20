export type SqlValue = string | number | null;

export interface DbStatement {
  sql: string;
  params: SqlValue[];
}

export interface DbRunResult {
  changes: number;
  lastRowId?: number;
}

export interface AppDatabase {
  get<T>(sql: string, ...params: SqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
  run(sql: string, ...params: SqlValue[]): Promise<DbRunResult>;
  batch(statements: DbStatement[]): Promise<DbRunResult[]>;
  exec(sql: string): Promise<void>;
}

export function stmt(sql: string, ...params: SqlValue[]): DbStatement {
  return { sql, params };
}

export function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unique constraint/i.test(message);
}
