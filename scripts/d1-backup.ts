import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

type D1Target = 'production' | 'preview' | 'local';

const D1_BINDINGS: Record<Exclude<D1Target, 'local'>, string> = {
  production: 'DB_PRODUCTION',
  preview: 'DB_PREVIEW',
};

const USAGE =
  'Usage: npm run backup:d1 -- [--env production|preview] [--local] [--output <file.sql>]';

function timestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function shownPath(path: string): string {
  const localPath = relative(process.cwd(), path);
  return localPath && !localPath.startsWith('..') ? localPath : path;
}

function parseTarget(value: string): Exclude<D1Target, 'local'> {
  if (value === 'production' || value === 'preview') return value;
  throw new Error(`Unknown environment: ${value}. Use production or preview.`);
}

function run(): void {
  const args = process.argv.slice(2);
  let local = false;
  let explicitEnv = false;
  let target: D1Target = 'production';
  let requestedOutput: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      return;
    }
    if (arg === '--local') {
      local = true;
      continue;
    }
    if (arg === '--env') {
      const value = args[index + 1];
      if (!value) throw new Error('--env needs production or preview.');
      target = parseTarget(value);
      explicitEnv = true;
      index += 1;
      continue;
    }
    if (arg.startsWith('--env=')) {
      target = parseTarget(arg.slice('--env='.length));
      explicitEnv = true;
      continue;
    }
    if (arg === '--output') {
      const value = args[index + 1];
      if (!value) throw new Error('--output needs a file path.');
      requestedOutput = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--output=')) {
      requestedOutput = arg.slice('--output='.length);
      if (!requestedOutput) throw new Error('--output needs a file path.');
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (local) {
    if (explicitEnv) throw new Error('Use either --local or --env, not both.');
    target = 'local';
  }

  const wranglerBin = resolve('node_modules/wrangler/bin/wrangler.js');
  if (!existsSync(wranglerBin)) {
    throw new Error(
      'Wrangler is not installed. Run npm ci before backing up D1.',
    );
  }

  let configPath: string;
  let wranglerArgs: string[];
  if (target === 'local') {
    configPath = resolve('wrangler.local.jsonc');
    if (!existsSync(configPath)) {
      throw new Error(`Wrangler config not found: ${configPath}`);
    }
    wranglerArgs = ['d1', 'export', 'DB', '--local'];
  } else {
    if (!process.env.CLOUDFLARE_API_TOKEN?.trim()) {
      throw new Error(
        'CLOUDFLARE_API_TOKEN is required for remote D1 export. Add it to the environment or repository Actions secrets.',
      );
    }
    configPath = resolve('wrangler.d1.jsonc');
    if (!existsSync(configPath)) {
      throw new Error(`Wrangler config not found: ${configPath}`);
    }
    wranglerArgs = ['d1', 'export', D1_BINDINGS[target], '--remote'];
  }

  const backupDir = resolve(process.env.D1_BACKUP_DIR?.trim() || 'backups/d1');
  const targetPath = requestedOutput
    ? resolve(requestedOutput)
    : join(backupDir, `maplestack-${target}-${timestamp(new Date())}.sql`);

  if (existsSync(targetPath)) {
    throw new Error(`Backup target already exists: ${targetPath}`);
  }

  mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 });
  // Keep the SQL dump private from the moment Wrangler creates it. D1 exports
  // can contain emails, session hashes and pending one-time email tokens.
  process.umask(0o077);
  const tempPath = `${targetPath}.tmp-${process.pid}.sql`;
  rmSync(tempPath, { force: true });

  try {
    const result = spawnSync(
      process.execPath,
      [
        wranglerBin,
        ...wranglerArgs,
        '--config',
        configPath,
        '--skip-confirmation',
        '--output',
        tempPath,
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          CI: '1',
          WRANGLER_SEND_METRICS: 'false',
        },
        encoding: 'utf8',
        timeout: 300_000,
      },
    );

    if (result.error) {
      throw new Error(`Could not run Wrangler: ${result.error.message}`);
    }
    if (result.status !== 0) {
      const output = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.trim();
      const detail = output || `exit code ${result.status ?? 'unknown'}`;
      throw new Error(`Wrangler D1 export failed: ${detail}`);
    }
    if (!existsSync(tempPath) || statSync(tempPath).size === 0) {
      throw new Error('Wrangler finished without writing a backup file.');
    }

    chmodSync(tempPath, 0o600);
    renameSync(tempPath, targetPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }

  const size = statSync(targetPath).size;
  const shownTarget = shownPath(targetPath);
  console.log(
    `[backup:d1] Wrote ${shownTarget} (${formatBytes(size)}, mode 600).`,
  );
  console.log(
    `[backup:d1] Verify it with: npm run backup:d1:check -- ${shownTarget}`,
  );
}

try {
  run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[backup:d1] ERROR: ${message}`);
  process.exitCode = 1;
}
