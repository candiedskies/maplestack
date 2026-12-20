import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Context, Hono } from 'hono';
import type { AppEnv } from './app-env.ts';
import type { AppConfig } from './config-shared.ts';

export function registerNodeFrontend(
  app: Hono<AppEnv>,
  config: AppConfig,
  staticRootPath: string,
): void {
  const staticRoot = resolve(staticRootPath);
  const staticFiles = serveStatic({ root: staticRoot });
  const basePlaceholder = '__APP_BASE_URL__';

  function readTemplate(name: string): string | null {
    try {
      return readFileSync(join(staticRoot, name), 'utf8');
    } catch {
      return null;
    }
  }

  function withBaseUrl(content: string): string {
    return content.replaceAll(basePlaceholder, config.appBaseUrl);
  }

  function serveIndex(c: Context): Response {
    const content = readTemplate('index.html');
    if (content === null) {
      c.header('Cache-Control', 'no-store');
      return c.text('Not found.', 404);
    }
    return c.html(withBaseUrl(content));
  }

  // robots.txt and sitemap.xml carry the public origin from APP_BASE_URL.
  for (const [path, file, type] of [
    ['/robots.txt', 'robots.txt', 'text/plain; charset=utf-8'],
    ['/sitemap.xml', 'sitemap.xml', 'application/xml; charset=utf-8'],
  ] as const) {
    app.get(path, (c) => {
      const content = readTemplate(file);
      if (content === null) {
        c.header('Cache-Control', 'no-store');
        return c.text('Not found.', 404);
      }
      c.header('Cache-Control', 'no-cache');
      return c.body(withBaseUrl(content), 200, { 'Content-Type': type });
    });
  }

  // Hashed build files never change, so browsers can keep them for a year.
  app.get(
    '/assets/*',
    async (c, next) => {
      await next();
      c.header(
        'Cache-Control',
        c.res.status === 200
          ? 'public, max-age=31536000, immutable'
          : 'no-store',
      );
    },
    staticFiles,
    (c) => c.text('Not found.', 404),
  );
  app.get('/assets', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.text('Not found.', 404);
  });
  app.get('/assets/', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.text('Not found.', 404);
  });

  // Root static files (for example favicon.svg) and index.html use no-cache
  // so browsers check for a new build. File-like paths must exist; only app
  // routes without a file extension fall back to index.html.
  app.get(
    '*',
    async (c, next) => {
      await next();
      c.header('Cache-Control', c.res.status === 200 ? 'no-cache' : 'no-store');
    },
    (c, next) => {
      const path = c.req.path;
      if (path === '/' || path === '/index.html') return serveIndex(c);
      return next();
    },
    staticFiles,
    (c, next) => {
      const path = c.req.path;
      const lastSegment = path.slice(path.lastIndexOf('/') + 1);
      if (lastSegment.includes('.')) return c.text('Not found.', 404);
      return next();
    },
    serveIndex,
  );
}
