import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const CORE_TABLES = [
  'users',
  'sessions',
  'auth_tokens',
  'servers',
  'votes',
  'voter_totals',
  'daily_stats',
  'view_seen',
  'saved_items',
  'launch_progress',
  'submissions',
  'email_outbox',
] as const;

function newestBackup(backupDir: string): string | null {
  if (!existsSync(backupDir)) return null;
  const backups = readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.db'))
    .map((entry) => {
      const path = join(backupDir, entry.name);
      return { path, modified: statSync(path).mtimeMs };
    })
    .sort((a, b) => b.modified - a.modified);
  return backups[0]?.path ?? null;
}

function run(): void {
  const requested = process.argv[2]?.trim();
  const backupDir = resolve(process.env.BACKUP_DIR?.trim() || 'backups');
  const backupPath = requested ? resolve(requested) : newestBackup(backupDir);

  if (!backupPath) {
    throw new Error(
      `No backup file found in ${backupDir}. Pass a path or run npm run backup first.`,
    );
  }
  if (!existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }

  // Copy the single backup file into a temporary folder and open that copy.
  // This checks that the file can restore on its own without WAL side files.
  const restoreDir = mkdtempSync(join(tmpdir(), 'maplestack-restore-'));
  try {
    const restoredPath = join(restoreDir, 'restored.db');
    copyFileSync(backupPath, restoredPath);
    const db = new DatabaseSync(restoredPath);
    try {
      db.exec('PRAGMA busy_timeout = 5000;');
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
      const missing = CORE_TABLES.filter((table) => !tables.has(table));
      if (missing.length > 0) {
        throw new Error(`Missing core tables: ${missing.join(', ')}`);
      }

      const counts: string[] = [];
      for (const table of CORE_TABLES) {
        const row = db
          .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
          .get() as { count: number } | undefined;
        counts.push(`  ${table}: ${Number(row?.count ?? 0)}`);
      }

      const localPath = relative(process.cwd(), backupPath);
      const shownPath =
        localPath && !localPath.startsWith('..') ? localPath : backupPath;
      console.log(`[restore-check] Restored ${shownPath} to a temporary path.`);
      console.log('[restore-check] integrity_check: ok');
      console.log('[restore-check] foreign_key_check: 0 violations');
      console.log('[restore-check] Core table counts:');
      console.log(counts.join('\n'));
    } finally {
      db.close();
    }
  } finally {
    rmSync(restoreDir, { recursive: true, force: true });
  }

  console.log('[restore-check] Backup is readable and complete.');
}

try {
  run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[restore-check] ERROR: ${message}`);
  process.exitCode = 1;
}
