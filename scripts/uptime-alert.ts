import { readFileSync } from 'node:fs';

const ALERT_TITLE = 'Uptime alert: MapleStack production is down';

interface GitHubIssue {
  number: number;
  title: string;
  pull_request?: unknown;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function readDetails(): string {
  const file = process.env.ALERT_DETAILS_FILE?.trim();
  if (!file) return 'No details were captured.';
  try {
    const text = readFileSync(file, 'utf8').trim();
    return text ? text.slice(0, 6000) : 'No details were captured.';
  } catch {
    return 'The details file could not be read.';
  }
}

async function main(): Promise<void> {
  const token = requiredEnv('GITHUB_TOKEN');
  const repository = requiredEnv('GITHUB_REPOSITORY');
  const [owner, repo] = repository.split('/');
  if (!owner || !repo) {
    throw new Error('GITHUB_REPOSITORY must be in owner/repo form.');
  }
  const apiUrl = (
    process.env.GITHUB_API_URL?.trim() || 'https://api.github.com'
  ).replace(/\/+$/, '');
  const serverUrl = (
    process.env.GITHUB_SERVER_URL?.trim() || 'https://github.com'
  ).replace(/\/+$/, '');
  const runId = process.env.GITHUB_RUN_ID?.trim();
  const exitCode = process.env.CHECK_EXIT_CODE?.trim() || '0';
  const failed = exitCode !== '0';
  const runLine = runId
    ? `Workflow run: ${serverUrl}/${repository}/actions/runs/${runId}`
    : '';
  const now = new Date().toISOString();

  async function api<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'MapleStackUptimeAlert/1.0',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `GitHub API ${method} ${path} failed (${response.status}): ${text.slice(0, 300)}`,
      );
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  const issues = await api<GitHubIssue[]>(
    'GET',
    `/repos/${owner}/${repo}/issues?state=open&per_page=100`,
  );
  if (!Array.isArray(issues)) {
    throw new Error('GitHub issue list response was not an array.');
  }
  const existing = issues.find(
    (issue) => !issue.pull_request && issue.title === ALERT_TITLE,
  );

  if (failed) {
    const details = readDetails();
    const body = [
      '## MapleStack uptime alert',
      '',
      `Production checks failed at ${now} UTC (exit code ${exitCode}).`,
      ...(runLine ? ['', runLine] : []),
      '',
      '~~~text',
      details,
      '~~~',
      '',
      'The uptime monitor runs every 10 minutes. This issue is updated while the outage lasts and closes after checks pass again.',
    ].join('\n');

    if (existing) {
      await api('PATCH', `/repos/${owner}/${repo}/issues/${existing.number}`, {
        body,
      });
      console.log(
        `[uptime-alert] Updated open alert issue #${existing.number}.`,
      );
      return;
    }

    const created = await api<GitHubIssue>(
      'POST',
      `/repos/${owner}/${repo}/issues`,
      {
        title: ALERT_TITLE,
        body,
        assignees: [owner],
      },
    );
    console.log(`[uptime-alert] Opened alert issue #${created.number}.`);
    return;
  }

  if (!existing) {
    console.log('[uptime-alert] Checks passed and no open alert issue exists.');
    return;
  }

  const recoveryBody = [
    `Checks passed again at ${now} UTC.`,
    ...(runLine ? ['', runLine] : []),
    '',
    'Closing this alert.',
  ].join('\n');
  await api(
    'POST',
    `/repos/${owner}/${repo}/issues/${existing.number}/comments`,
    { body: recoveryBody },
  );
  await api('PATCH', `/repos/${owner}/${repo}/issues/${existing.number}`, {
    state: 'closed',
    state_reason: 'completed',
  });
  console.log(
    `[uptime-alert] Closed recovered alert issue #${existing.number}.`,
  );
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[uptime-alert] ERROR: ${message}`);
  process.exitCode = 1;
}
