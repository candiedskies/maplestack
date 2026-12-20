import { serve } from '@hono/node-server';
import { createApp } from './app-node.ts';
import { loadConfig, type AppConfig } from './config.ts';

let config: AppConfig;
try {
  config = loadConfig();
} catch (error) {
  console.error(
    `[config] ERROR: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
const { app, db, outbox } = createApp(config);
if (!config.resendApiKey && !config.isProduction) {
  console.log(
    '[email] RESEND_API_KEY is not set. Development emails print in this log.',
  );
}

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    const mode = config.isProduction ? 'production' : 'development';
    console.log(
      `[maplestack] Server listening on http://${info.address}:${info.port} (${mode})`,
    );
  },
);

let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`[maplestack] ${signal} received. Shutting down.`);
  outbox.stop();
  server.close(() => {
    try {
      db.close();
    } catch {
      // The database may already be closed.
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
