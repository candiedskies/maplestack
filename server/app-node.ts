import { resolve } from 'node:path';
import type { Hono } from 'hono';
import {
  createAppWithDatabase,
  formatWait,
  type CreateAppOptions,
} from './app.ts';
import type { AppEnv } from './app-env.ts';
import type { AppConfig } from './config-shared.ts';
import { openDatabase, type NodeDatabase } from './db.ts';
import type { ProjectDiscovery } from './github-discovery.ts';
import type { ProjectStatsRefresher } from './github-stats.ts';
import { registerNodeFrontend } from './node-frontend.ts';
import type { Outbox } from './outbox.ts';

export { formatWait };

export interface NodeCreateAppOptions extends CreateAppOptions {
  staticRoot?: string;
}

export function createApp(
  config: AppConfig,
  options: NodeCreateAppOptions = {},
): {
  app: Hono<AppEnv>;
  db: NodeDatabase;
  outbox: Outbox;
  discovery: ProjectDiscovery;
  stats: ProjectStatsRefresher;
} {
  const db = openDatabase(config.databasePath);
  const registerFrontend = config.serveFrontend
    ? (app: Hono<AppEnv>, frontendConfig: AppConfig) =>
        registerNodeFrontend(
          app,
          frontendConfig,
          resolve(options.staticRoot ?? 'dist'),
        )
    : undefined;
  const { app, outbox, discovery, stats } = createAppWithDatabase(config, db, {
    ...options,
    registerFrontend,
  });
  return { app, db, outbox, discovery, stats };
}
