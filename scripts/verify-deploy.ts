const DEFAULT_BASE_URL = 'https://maplestack.freebuff.site';
const TIMEOUT_MS = 15_000;

type JsonRecord = Record<string, unknown>;

interface CheckDefinition {
  name: string;
  run: (baseUrl: string) => Promise<string>;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(body: string, name: string): JsonRecord {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw new Error(`${name} returned invalid JSON.`);
  }
  if (!isRecord(value)) throw new Error(`${name} returned non-object JSON.`);
  return value;
}

async function request(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
): Promise<{ response: Response; body: string }> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'user-agent': 'MapleStackDeployCheck/1.0',
      ...(init.headers ?? {}),
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { response, body: await response.text() };
}

function expectStatus(response: Response, expected: number): void {
  if (response.status !== expected) {
    throw new Error(`expected ${expected}, got ${response.status}`);
  }
}

function expectCache(
  response: Response,
  needle: string,
  label = 'cache-control',
): void {
  const value = response.headers.get('cache-control') ?? '';
  if (!value.includes(needle)) {
    throw new Error(`${label} is "${value || 'missing'}"`);
  }
}

const CHECKS: CheckDefinition[] = [
  {
    name: 'api health',
    async run(baseUrl) {
      const { response, body } = await request(baseUrl, '/api/health');
      expectStatus(response, 200);
      expectCache(response, 'no-store');
      if (!response.headers.get('x-request-id')) {
        throw new Error('X-Request-Id is missing');
      }
      const data = parseJson(body, 'health');
      if (data.ok !== true) throw new Error('health response is not ok');
      return '200 ok';
    },
  },
  {
    name: 'home page and assets',
    async run(baseUrl) {
      const { response, body } = await request(baseUrl, '/');
      expectStatus(response, 200);
      expectCache(response, 'no-cache');
      if (!(response.headers.get('content-type') ?? '').includes('text/html')) {
        throw new Error('home page is not HTML');
      }
      if (!body.includes('id="root"')) {
        throw new Error('home page has no root element');
      }
      const assets = [
        ...new Set(body.match(/\/assets\/[A-Za-z0-9._-]+/g) ?? []),
      ];
      const scripts = assets.filter((asset) => asset.endsWith('.js'));
      const styles = assets.filter((asset) => asset.endsWith('.css'));
      if (scripts.length === 0 || styles.length === 0) {
        throw new Error('home page has no hashed script or style asset');
      }
      for (const asset of assets) {
        const result = await request(baseUrl, asset);
        expectStatus(result.response, 200);
        expectCache(result.response, 'immutable');
      }
      return assets.join(', ');
    },
  },
  {
    name: 'projects api',
    async run(baseUrl) {
      const { response, body } = await request(baseUrl, '/api/projects');
      expectStatus(response, 200);
      expectCache(response, 'no-store');
      const data = parseJson(body, 'projects');
      if (!Array.isArray(data.projects) || data.projects.length === 0) {
        throw new Error('projects response is empty');
      }
      const updated =
        typeof data.statsUpdatedAt === 'string'
          ? data.statsUpdatedAt
          : 'no stats timestamp';
      return `${data.projects.length} projects, ${updated}`;
    },
  },
  {
    name: 'top list api',
    async run(baseUrl) {
      const { response, body } = await request(baseUrl, '/api/toplist');
      expectStatus(response, 200);
      expectCache(response, 'no-store');
      const data = parseJson(body, 'toplist');
      if (!Array.isArray(data.servers)) {
        throw new Error('servers is not an array');
      }
      return `${data.servers.length} listings`;
    },
  },
  {
    name: 'missing asset 404',
    async run(baseUrl) {
      const { response } = await request(
        baseUrl,
        '/assets/__maplestack_deploy_check__.js',
      );
      expectStatus(response, 404);
      expectCache(response, 'no-store');
      return '404 with no-store';
    },
  },
  {
    name: 'state-changing origin check',
    async run(baseUrl) {
      const { response } = await request(baseUrl, '/api/auth/forgot', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://not-maplestack.invalid',
        },
        body: JSON.stringify({ email: 'deploy-check@example.invalid' }),
      });
      expectStatus(response, 403);
      if (!response.headers.get('x-request-id')) {
        throw new Error('X-Request-Id is missing');
      }
      return 'rejected foreign origin with 403';
    },
  },
];

async function main(): Promise<void> {
  const rawBaseUrl = (
    process.argv[2]?.trim() ||
    process.env.DEPLOY_CHECK_URL?.trim() ||
    DEFAULT_BASE_URL
  ).replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error(`Not a valid URL: ${rawBaseUrl}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Deploy check URL must use http or https.');
  }

  console.log(
    `[verify-deploy] ${new Date().toISOString()} target ${rawBaseUrl}`,
  );
  const failures: string[] = [];
  for (const check of CHECKS) {
    try {
      const detail = await check.run(rawBaseUrl);
      console.log(`[verify-deploy] ok ${check.name}: ${detail}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${check.name}: ${message}`);
      console.log(`[verify-deploy] FAIL ${check.name}: ${message}`);
    }
  }

  if (failures.length > 0) {
    console.error(
      `[verify-deploy] FAIL: ${failures.length}/${CHECKS.length} checks failed for ${rawBaseUrl}.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `[verify-deploy] PASS: ${CHECKS.length}/${CHECKS.length} checks passed for ${rawBaseUrl}.`,
  );
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[verify-deploy] ERROR: ${message}`);
  process.exitCode = 1;
}
