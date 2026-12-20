import { createAppWithDatabase } from './app.ts';
import type { AppConfig } from './config-shared.ts';
import {
  createD1Database,
  ensureD1Ready,
  resolveAppSecret,
  type D1Like,
} from './d1.ts';
import { createMailer } from './email.ts';
import { logError } from './log.ts';
import { loadWorkerConfig, type WorkerConfigEnv } from './worker-config.ts';

interface WorkerEnv extends WorkerConfigEnv {
  DB: D1Like;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
  props: unknown;
}

function unavailable(error: unknown): Response {
  logError({
    msg: 'Worker request failed before routing',
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return new Response(
    JSON.stringify({ error: 'Something went wrong. Try again.' }),
    {
      status: 500,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContextLike,
  ): Promise<Response> {
    try {
      await ensureD1Ready(env.DB);
      const db = createD1Database(env.DB);
      const appSecret = await resolveAppSecret(db, env.APP_SECRET);
      const origin = new URL(request.url).origin;
      const config: AppConfig = loadWorkerConfig(env, origin, appSecret);
      const { app } = createAppWithDatabase(config, db, {
        mailer: createMailer(config),
        discovery: { throttleKey: env.DB },
        stats: { throttleKey: env.DB },
        assetFetcher: (assetRequest) => env.ASSETS.fetch(assetRequest),
        onBackground: (promise) => ctx.waitUntil(promise),
        outbox: { retryTimers: false },
        kickOnStart: false,
        kickOnRequest: true,
      });
      return app.fetch(request, env, ctx);
    } catch (error) {
      return unavailable(error);
    }
  },
};
