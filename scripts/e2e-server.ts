import { appendFileSync, mkdirSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import type { Mailer } from '../server/email.ts';

// Runs the real app with development cookies and headers, serves the built
// frontend, and captures every email in a local file instead of calling Resend.
const mailSinkPath =
  process.env.E2E_MAIL_SINK ?? join(tmpdir(), 'maplestack-e2e', 'emails.jsonl');
const e2eDir = dirname(mailSinkPath);

const config = loadConfig();
if (!config.databasePath.startsWith(e2eDir)) {
  throw new Error(
    'E2E DATABASE_PATH must be inside the temporary E2E directory.',
  );
}

mkdirSync(e2eDir, { recursive: true });
rmSync(mailSinkPath, { force: true });
for (const suffix of ['', '-wal', '-shm']) {
  rmSync(`${config.databasePath}${suffix}`, { force: true });
}
config.serveFrontend = true;

const mailer: Mailer = async (message) => {
  appendFileSync(mailSinkPath, `${JSON.stringify(message)}\n`);
};

const { app, db, outbox } = createApp(config, {
  mailer,
  staticRoot: resolve('dist'),
});
const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    console.log(
      `[e2e] Server listening on http://${info.address}:${info.port}`,
    );
  },
);

let closing = false;
function cleanup(): void {
  try {
    db.close();
  } catch {
    // The database may already be closed.
  }
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${config.databasePath}${suffix}`, { force: true });
  }
  rmSync(mailSinkPath, { force: true });
  try {
    rmdirSync(e2eDir);
  } catch {
    // Leave the directory when it still holds other files.
  }
}

function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`[e2e] ${signal} received. Shutting down.`);
  outbox.stop();
  server.close(() => {
    cleanup();
    process.exit(0);
  });
  setTimeout(() => {
    cleanup();
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
