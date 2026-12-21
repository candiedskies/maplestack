const DEFAULT_BASE_URL = 'https://maplestack.freebuff.site';
const DEFAULT_TIMEOUT_MS = 10_000;

type JsonRecord = Record<string, unknown>;

interface CheckDefinition {
  name: string;
  path: string;
  validate: (response: Response, body: string) => string;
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

function expectNoStore(response: Response, name: string): void {
  const cache = response.headers.get('cache-control') ?? '';
  if (!cache.includes('no-store')) {
    throw new Error(`${name} returned Cache-Control "${cache || 'missing'}".`);
  }
}

const CHECKS: CheckDefinition[] = [
  {
    name: 'health',
    path: '/api/health',
    validate(response, body) {
      if (response.status !== 200) {
        throw new Error(`expected 200, got ${response.status}`);
      }
      const data = parseJson(body, 'health');
      if (data.ok !== true) throw new Error('health response is not ok.');
      expectNoStore(response, 'health');
      if (!response.headers.get('x-request-id')) {
        throw new Error('health response has no X-Request-Id.');
      }
      return '200 ok';
    },
  },
  {
    name: 'home',
    path: '/',
    validate(response, body) {
      if (response.status !== 200) {
        throw new Error(`expected 200, got ${response.status}`);
      }
      const type = response.headers.get('content-type') ?? '';
      if (!type.includes('text/html')) {
        throw new Error(`expected HTML, got "${type || 'missing'}"`);
      }
      if (!body.includes('id="root"')) {
        throw new Error('home page has no root element.');
      }
      const cache = response.headers.get('cache-control') ?? '';
      if (!cache.includes('no-cache')) {
        throw new Error(`home page returned Cache-Control "${cache}"`);
      }
      return '200 HTML';
    },
  },
  {
    name: 'projects',
    path: '/api/projects',
    validate(response, body) {
      if (response.status !== 200) {
        throw new Error(`expected 200, got ${response.status}`);
      }
      const data = parseJson(body, 'projects');
      if (!Array.isArray(data.projects) || data.projects.length === 0) {
        throw new Error('projects response has no projects.');
      }
      expectNoStore(response, 'projects');
      // Any non-health API request also pumps due Worker background work:
      // email retries, GitHub discovery scans and project stats refreshes.
      return `${data.projects.length} projects`;
    },
  },
];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runCheck(
  baseUrl: string,
  timeoutMs: number,
  definition: CheckDefinition,
  attempts: number,
): Promise<{ ok: boolean; detail: string }> {
  let lastError = 'unknown error';
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}${definition.path}`, {
        headers: { 'user-agent': 'MapleStackUptimeCheck/1.0' },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await response.text();
      return { ok: true, detail: definition.validate(response, body) };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < attempts) await delay(2000);
    }
  }
  return { ok: false, detail: lastError };
}

async function main(): Promise<void> {
  const rawBaseUrl = (
    process.env.UPTIME_BASE_URL?.trim() || DEFAULT_BASE_URL
  ).replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error(`UPTIME_BASE_URL is not a valid URL: ${rawBaseUrl}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('UPTIME_BASE_URL must use http or https.');
  }
  const timeoutValue = Number(process.env.UPTIME_TIMEOUT_MS ?? '');
  const timeoutMs =
    Number.isFinite(timeoutValue) && timeoutValue > 0
      ? timeoutValue
      : DEFAULT_TIMEOUT_MS;

  console.log(`[uptime] ${new Date().toISOString()} target ${rawBaseUrl}`);
  let failed = 0;
  for (const definition of CHECKS) {
    const result = await runCheck(rawBaseUrl, timeoutMs, definition, 2);
    if (result.ok) {
      console.log(`[uptime] ok ${definition.name}: ${result.detail}`);
    } else {
      failed += 1;
      console.log(`[uptime] FAIL ${definition.name}: ${result.detail}`);
    }
  }

  if (failed > 0) {
    console.log(
      `[uptime] FAIL: ${failed}/${CHECKS.length} checks failed for ${rawBaseUrl}.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `[uptime] PASS: ${CHECKS.length}/${CHECKS.length} checks passed.`,
  );
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[uptime] ERROR: ${message}`);
  process.exitCode = 1;
}
