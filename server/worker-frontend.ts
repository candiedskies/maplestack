import type { Context, Hono } from 'hono';
import type { AppEnv } from './app-env.ts';
import type { AppConfig } from './config-shared.ts';

export type AssetFetcher = (request: Request) => Promise<Response>;

export function registerAssetFrontend(
  app: Hono<AppEnv>,
  config: AppConfig,
  assetFetcher: AssetFetcher,
): void {
  const basePlaceholder = '__APP_BASE_URL__';

  function withBaseUrl(content: string): string {
    return content.replaceAll(basePlaceholder, config.appBaseUrl);
  }

  function assetRequest(c: Context, path: string): Request {
    const url = new URL(c.req.url);
    url.pathname = path;
    url.search = '';
    const method = c.req.method === 'HEAD' ? 'HEAD' : 'GET';
    return new Request(url.toString(), { method });
  }

  async function fetchAsset(
    c: Context,
    path: string,
  ): Promise<Response | null> {
    const response = await assetFetcher(assetRequest(c, path));
    return response.ok ? response : null;
  }

  async function serveIndex(c: Context): Promise<Response> {
    const asset = await fetchAsset(c, '/index.html');
    if (!asset) {
      c.header('Cache-Control', 'no-store');
      return c.text('Not found.', 404);
    }
    const content = withBaseUrl(await asset.text());
    c.header('Cache-Control', 'no-cache');
    if (c.req.method === 'HEAD') {
      return c.body(null, 200, { 'Content-Type': 'text/html; charset=UTF-8' });
    }
    return c.html(content);
  }

  async function proxyAsset(
    c: Context,
    asset: Response,
    cacheControl: string,
  ): Promise<Response> {
    const headers = new Headers(asset.headers);
    headers.set('Cache-Control', cacheControl);
    return new Response(c.req.method === 'HEAD' ? null : asset.body, {
      status: asset.status,
      headers,
    });
  }

  for (const [path, file, type] of [
    ['/robots.txt', '/robots.txt', 'text/plain; charset=utf-8'],
    ['/sitemap.xml', '/sitemap.xml', 'application/xml; charset=utf-8'],
  ] as const) {
    app.get(path, async (c) => {
      const asset = await fetchAsset(c, file);
      if (!asset) {
        c.header('Cache-Control', 'no-store');
        return c.text('Not found.', 404);
      }
      const content = withBaseUrl(await asset.text());
      c.header('Cache-Control', 'no-cache');
      if (c.req.method === 'HEAD') {
        return c.body(null, 200, { 'Content-Type': type });
      }
      return c.body(content, 200, { 'Content-Type': type });
    });
  }

  app.get('/assets', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.text('Not found.', 404);
  });
  app.get('/assets/', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.text('Not found.', 404);
  });
  app.get('/assets/*', async (c) => {
    const asset = await fetchAsset(c, c.req.path);
    if (!asset) {
      c.header('Cache-Control', 'no-store');
      return c.text('Not found.', 404);
    }
    return proxyAsset(c, asset, 'public, max-age=31536000, immutable');
  });

  app.get('*', async (c) => {
    const path = c.req.path;
    if (path === '/' || path === '/index.html') return serveIndex(c);
    const lastSegment = path.slice(path.lastIndexOf('/') + 1);
    if (!lastSegment.includes('.')) return serveIndex(c);
    const asset = await fetchAsset(c, path);
    if (!asset) {
      c.header('Cache-Control', 'no-store');
      return c.text('Not found.', 404);
    }
    return proxyAsset(c, asset, 'no-cache');
  });
}
