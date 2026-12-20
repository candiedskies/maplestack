import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isAdminEmail, parseConfig, type AppConfig } from './config-shared.ts';

export { isAdminEmail, type AppConfig };

function readDevSecret(path: string): string {
  try {
    if (existsSync(path)) {
      const existing = readFileSync(path, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const generated = randomBytes(48).toString('hex');
    writeFileSync(path, `${generated}\n`, { mode: 0o600 });
    return generated;
  } catch {
    console.warn(
      '[config] Could not save a dev secret file. Using a temporary secret for this run.',
    );
    return randomBytes(48).toString('hex');
  }
}

export function loadConfig(): AppConfig {
  const env = process.env;
  const isProduction = env.NODE_ENV === 'production';
  const databasePath = resolve(
    env.DATABASE_PATH?.trim() || 'data/maplestack.db',
  );
  let appSecret = env.APP_SECRET?.trim();
  if (!appSecret && !isProduction) {
    appSecret = readDevSecret(resolve(dirname(databasePath), '.dev-secret'));
  }
  return parseConfig({
    ...env,
    DATABASE_PATH: databasePath,
    APP_SECRET: appSecret,
  });
}
