import {
  chmodSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function timestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function run(): void {
  const sourcePath = resolve(
    process.env.DATABASE_PATH?.trim() || 'data/maplestack.db',
  );
  const backupDir = resolve(process.env.BACKUP_DIR?.trim() || 'backups');
  const requested = process.argv[2]?.trim();
  const targetPath = requested
    ? resolve(requested)
    : join(backupDir, `maplestack-${timestamp(new Date())}.db`);

  if (!existsSync(sourcePath)) {
    throw new Error(`Database file not found: ${sourcePath}`);
  }
  if (existsSync(targetPath)) {
    throw new Error(`Backup target already exists: ${targetPath}`);
  }

  mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 });
  const tempPath = `${targetPath}.tmp-${process.pid}`;
  rmSync(tempPath, { force: true });

  // Keep the backup file private from the moment SQLite creates it.
  process.umask(0o077);

  // VACUUM INTO writes a transactionally consistent copy of the database
  // through SQLite, so it is safe while the app is running in WAL mode.
  try {
    const source = new DatabaseSync(sourcePath);
    try {
      source.exec('PRAGMA busy_timeout = 5000;');
      source.prepare('VACUUM INTO ?').run(tempPath);
    } finally {
      source.close();
    }
    chmodSync(tempPath, 0o600);
    renameSync(tempPath, targetPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }

  const size = statSync(targetPath).size;
  const localTarget = relative(process.cwd(), targetPath);
  const shownTarget =
    localTarget && !localTarget.startsWith('..') ? localTarget : targetPath;
  console.log(`[backup] Wrote ${shownTarget} (${formatBytes(size)}).`);
  console.log(
    `[backup] Verify it with: npm run backup:check -- ${shownTarget}`,
  );
}

try {
  run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[backup] ERROR: ${message}`);
  process.exitCode = 1;
}
