import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_TABLES } from './backup-tables.ts';

function newestBackup(backupDir: string): string | null {
  if (!existsSync(backupDir)) return null;
  const backups = readdirSync(backupDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.sql') &&
        !entry.name.includes('.tmp-'),
    )
    .map((entry) => {
      const path = join(backupDir, entry.name);
      return { path, modified: statSync(path).mtimeMs };
    })
    .sort((a, b) => b.modified - a.modified);
  return backups[0]?.path ?? null;
}

function run(): void {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      'Usage: npm run backup:d1:check -- [path/to/backup.sql] (defaults to the newest file in D1_BACKUP_DIR or backups/d1)',
    );
    return;
  }
  const unknown = args.find((arg) => arg.startsWith('-'));
  if (unknown) throw new Error(`Unknown argument: ${unknown}`);
  if (args.length > 1) {
    throw new Error('Pass at most one backup path.');
  }

  const backupDir = resolve(process.env.D1_BACKUP_DIR?.trim() || 'backups/d1');
  const requested = args[0]?.trim();
  const backupPath = requested ? resolve(requested) : newestBackup(backupDir);

  if (!backupPath) {
    throw new Error(
      `No D1 backup file found in ${backupDir}. Pass a path or run npm run backup:d1 first.`,
    );
  }
  if (!existsSync(backupPath)) {
    throw new Error(`D1 backup file not found: ${backupPath}`);
  }

  const sql = readFileSync(backupPath, 'utf8');
  if (!sql.trim()) {
    throw new Error('D1 backup file is empty.');
  }

  // Import the dump into a fresh temporary SQLite database. This checks that
  // the exported schema and rows can be restored together, not just parsed.
  const restoreDir = mkdtempSync(join(tmpdir(), 'maplestack-d1-restore-'));
  try {
    const restoredPath = join(restoreDir, 'restored.db');
    const db = new DatabaseSync(restoredPath);
    try {
      db.exec('PRAGMA busy_timeout = 5000;');
      db.exec(sql);

      const integrity = db
        .prepare('PRAGMA integrity_check')
        .all() as unknown as Record<string, unknown>[];
      const integrityValues = integrity.map((row) =>
        String(Object.values(row)[0]),
      );
      if (integrityValues.length !== 1 || integrityValues[0] !== 'ok') {
        throw new Error(
          `Integrity check failed: ${integrityValues.join(', ') || 'no result'}`,
        );
      }

      const violations = db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new Error(
          `Foreign key check found ${violations.length} violation(s).`,
        );
      }

      const tables = new Set(
        (
          db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all() as unknown as { name: string }[]
        ).map((row) => row.name),
      );
      const missing = BACKUP_TABLES.filter((table) => !tables.has(table));
      if (missing.length > 0) {
        throw new Error(`Missing required tables: ${missing.join(', ')}`);
      }

      const counts: string[] = [];
      for (const table of BACKUP_TABLES) {
        const row = db
          .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
          .get() as { count: number } | undefined;
        counts.push(`  ${table}: ${Number(row?.count ?? 0)}`);
      }

      const localPath = relative(process.cwd(), backupPath);
      const shownPath =
        localPath && !localPath.startsWith('..') ? localPath : backupPath;
      console.log(
        `[d1-restore-check] Restored ${shownPath} to a temporary SQLite database.`,
      );
      console.log('[d1-restore-check] integrity_check: ok');
      console.log('[d1-restore-check] foreign_key_check: 0 violations');
      console.log(
        `[d1-restore-check] Required tables: ${BACKUP_TABLES.length} present`,
      );
      console.log('[d1-restore-check] Table counts:');
      console.log(counts.join('\n'));
    } finally {
      db.close();
    }
  } finally {
    rmSync(restoreDir, { recursive: true, force: true });
  }

  console.log('[d1-restore-check] Backup is readable and complete.');
}

try {
  run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[d1-restore-check] ERROR: ${message}`);
  process.exitCode = 1;
}
