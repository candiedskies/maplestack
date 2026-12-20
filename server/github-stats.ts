import { PROJECTS } from '../src/data/projects.ts';
import { toHttpUrl } from '../src/lib/format.ts';
import type { Project, RepoStats } from '../src/types.ts';
import { stmt, type AppDatabase, type DbStatement } from './database.ts';
import {
  rowToDiscoveredProject,
  type ProjectCandidateRow,
} from './github-discovery.ts';
import { logError, logInfo } from './log.ts';

export const STATS_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const STATS_RATE_LIMIT_RETRY_MS = 15 * 60 * 1000;
export const STATS_LEASE_MS = 10 * 60 * 1000;
export const DEFAULT_STATS_MAX_REPOS_PER_RUN = 20;

const LAST_ATTEMPT_KEY = 'stats_last_attempt_at';
const LAST_SCAN_KEY = 'stats_last_scan';
const LOCK_KEY = 'stats_lock';
const STATS_CONCURRENCY = 4;

export interface ProjectStatsRow {
  repo_key: string;
  repo: string;
  stars: number;
  forks: number;
  issues: number;
  language: string;
  license: string | null;
  homepage: string | null;
  repo_created_at: string;
  pushed_at: string;
  archived: number;
  fetched_at: number;
}

export type StatsRefreshStatus = 'ok' | 'partial' | 'error';

export interface StatsRefreshSummary {
  at: string;
  status: StatsRefreshStatus;
  considered: number;
  refreshed: number;
  failed: number;
  error?: string;
  rateLimited?: boolean;
}

export interface StatsOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  intervalMs?: number;
  auto?: boolean;
  maxReposPerRun?: number;
  leaseMs?: number;
  token?: string;
  throttleKey?: object;
  onBackground?: (promise: Promise<unknown>) => void;
}

export interface ProjectStatsRefresher {
  readonly auto: boolean;
  readonly intervalMs: number;
  kick(): void;
  runIfDue(): Promise<StatsRefreshSummary | null>;
  getLastScan(): Promise<StatsRefreshSummary | null>;
}

interface StatsTarget {
  repo: string;
  key: string;
  fallback: RepoStats;
  fetchedAt: number;
}

type FetchOutcome =
  | { ok: true; stats: RepoStats }
  | { ok: false; error: string; rateLimited: boolean };

const nextKickAtByKey = new WeakMap<object, number>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function parseIso(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Date(timestamp).toISOString()
    : fallback;
}

function toCount(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.floor(value);
}

function statsFromRow(row: ProjectStatsRow): RepoStats {
  return {
    stars: Number(row.stars) || 0,
    forks: Number(row.forks) || 0,
    issues: Number(row.issues) || 0,
    language: row.language || 'Other',
    license: row.license ?? null,
    createdAt: row.repo_created_at,
    pushedAt: row.pushed_at,
    archived: Number(row.archived) === 1,
    homepage: toHttpUrl(row.homepage),
  };
}

function overlayStats(
  fallback: RepoStats,
  row: ProjectStatsRow | undefined,
): RepoStats {
  if (!row) return fallback;
  const next = statsFromRow(row);
  return {
    ...next,
    language: next.language || fallback.language,
    createdAt: next.createdAt || fallback.createdAt,
    pushedAt: next.pushedAt || fallback.pushedAt,
  };
}

function parseStatsResponse(
  raw: unknown,
  fallback: RepoStats,
): RepoStats | null {
  if (!isRecord(raw)) return null;
  const licenseRaw = isRecord(raw.license) ? raw.license.spdx_id : null;
  const license =
    typeof licenseRaw === 'string' && licenseRaw.trim()
      ? licenseRaw.trim()
      : null;
  const language =
    typeof raw.language === 'string'
      ? cleanText(raw.language).slice(0, 40)
      : '';
  return {
    stars: toCount(raw.stargazers_count, fallback.stars),
    forks: toCount(raw.forks_count, fallback.forks),
    issues: toCount(raw.open_issues_count, fallback.issues),
    language: language || fallback.language,
    license,
    createdAt: parseIso(raw.created_at, fallback.createdAt),
    pushedAt: parseIso(raw.pushed_at, fallback.pushedAt),
    archived:
      typeof raw.archived === 'boolean' ? raw.archived : fallback.archived,
    homepage: typeof raw.homepage === 'string' ? toHttpUrl(raw.homepage) : null,
  };
}

function statsErrorMessage(status: number): string {
  if (status === 403 || status === 429) {
    return 'GitHub rate limit reached. Try again later or set GITHUB_TOKEN.';
  }
  return `GitHub stats request failed (${status}).`;
}

function parseSummary(value: string | undefined): StatsRefreshSummary | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) return null;
    if (
      typeof parsed.at !== 'string' ||
      (parsed.status !== 'ok' &&
        parsed.status !== 'partial' &&
        parsed.status !== 'error')
    ) {
      return null;
    }
    // Old summaries store the rate-limit error but not the flag.
    const rateLimited =
      parsed.rateLimited === true ||
      (typeof parsed.error === 'string' && /rate limit/i.test(parsed.error));
    return {
      at: parsed.at,
      status: parsed.status,
      considered: Number(parsed.considered) || 0,
      refreshed: Number(parsed.refreshed) || 0,
      failed: Number(parsed.failed) || 0,
      ...(typeof parsed.error === 'string' ? { error: parsed.error } : {}),
      ...(rateLimited ? { rateLimited: true } : {}),
    };
  } catch {
    return null;
  }
}

function repoPath(repo: string): string {
  return repo
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

interface PublicProjectCatalog {
  projects: Project[];
  statsUpdatedAt: string | null;
}

/**
 * Build the public project list from curated projects and approved GitHub
 * discoveries. Cached rows in `project_stats` override the bundled snapshot
 * and candidate scan stats; missing rows fall back to those values.
 */
export async function loadPublicProjectCatalog(
  db: AppDatabase,
): Promise<PublicProjectCatalog> {
  const [candidateRows, statRows] = await Promise.all([
    db.all<ProjectCandidateRow>(
      "SELECT * FROM project_candidates WHERE status = 'approved' ORDER BY reviewed_at DESC, discovered_at DESC",
    ),
    db.all<ProjectStatsRow>('SELECT * FROM project_stats'),
  ]);
  const statsByKey = new Map<string, ProjectStatsRow>();
  for (const row of statRows) statsByKey.set(row.repo_key, row);

  let latestFetched = 0;
  const seen = new Set<string>();
  const projects: Project[] = [];

  for (const project of PROJECTS) {
    const key = project.repo.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const row = statsByKey.get(key);
    if (row)
      latestFetched = Math.max(latestFetched, Number(row.fetched_at) || 0);
    projects.push({ ...project, stats: overlayStats(project.stats, row) });
  }

  for (const row of candidateRows) {
    const key = row.repo_key;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = rowToDiscoveredProject(row);
    const stat = statsByKey.get(key);
    if (stat) {
      latestFetched = Math.max(latestFetched, Number(stat.fetched_at) || 0);
    }
    projects.push({ ...base, stats: overlayStats(base.stats, stat) });
  }

  return {
    projects,
    statsUpdatedAt:
      latestFetched > 0 ? new Date(latestFetched).toISOString() : null,
  };
}

export function createProjectStatsRefresher(
  db: AppDatabase,
  options: StatsOptions = {},
): ProjectStatsRefresher {
  const clock = options.now ?? (() => Date.now());
  const intervalMs = Math.max(
    60_000,
    Math.floor(options.intervalMs ?? STATS_INTERVAL_MS),
  );
  const leaseMs = Math.max(
    10_000,
    Math.floor(options.leaseMs ?? STATS_LEASE_MS),
  );
  const auto = options.auto === true;
  const maxReposPerRun = Math.max(
    1,
    Math.floor(options.maxReposPerRun ?? DEFAULT_STATS_MAX_REPOS_PER_RUN),
  );
  const token = options.token?.trim() ?? '';
  const throttleKey = options.throttleKey;
  let inFlight: Promise<StatsRefreshSummary | null> | null = null;
  let nextKickAt = 0;

  function getNextKickAt(): number {
    return throttleKey ? (nextKickAtByKey.get(throttleKey) ?? 0) : nextKickAt;
  }

  function setNextKickAt(value: number): void {
    if (throttleKey) nextKickAtByKey.set(throttleKey, value);
    else nextKickAt = value;
  }

  async function getSetting(key: string): Promise<string | undefined> {
    const row = await db.get<{ value: string }>(
      'SELECT value FROM site_settings WHERE key = ?',
      key,
    );
    return row?.value;
  }

  async function setSetting(key: string, value: string): Promise<void> {
    await db.run(
      'INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)',
      key,
      value,
    );
  }

  async function claimLease(now: number): Promise<boolean> {
    const expires = String(now + leaseMs);
    const inserted = await db.run(
      'INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)',
      LOCK_KEY,
      expires,
    );
    if (inserted.changes > 0) return true;
    const updated = await db.run(
      'UPDATE site_settings SET value = ? WHERE key = ? AND CAST(value AS INTEGER) <= ?',
      expires,
      LOCK_KEY,
      now,
    );
    return updated.changes > 0;
  }

  async function releaseLease(): Promise<void> {
    await db.run(
      'UPDATE site_settings SET value = ? WHERE key = ?',
      '0',
      LOCK_KEY,
    );
  }

  async function loadTargets(): Promise<StatsTarget[]> {
    const [candidateRows, statRows] = await Promise.all([
      db.all<ProjectCandidateRow>(
        "SELECT * FROM project_candidates WHERE status = 'approved'",
      ),
      db.all<ProjectStatsRow>('SELECT * FROM project_stats'),
    ]);
    const statsByKey = new Map<string, ProjectStatsRow>();
    for (const row of statRows) statsByKey.set(row.repo_key, row);

    const targets = new Map<string, StatsTarget>();
    for (const project of PROJECTS) {
      const key = project.repo.toLowerCase();
      if (targets.has(key)) continue;
      const row = statsByKey.get(key);
      targets.set(key, {
        repo: project.repo,
        key,
        fallback: overlayStats(project.stats, row),
        fetchedAt: row ? Number(row.fetched_at) || 0 : 0,
      });
    }
    for (const row of candidateRows) {
      const key = row.repo_key;
      if (targets.has(key)) continue;
      const base = rowToDiscoveredProject(row);
      const stat = statsByKey.get(key);
      targets.set(key, {
        repo: row.repo,
        key,
        fallback: overlayStats(base.stats, stat),
        fetchedAt: stat ? Number(stat.fetched_at) || 0 : 0,
      });
    }
    return [...targets.values()];
  }

  async function fetchRepoStats(target: StatsTarget): Promise<FetchOutcome> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'MapleStack-Stats',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const url = `https://api.github.com/repos/${repoPath(target.repo)}`;
    const init: RequestInit = {
      headers,
      signal: AbortSignal.timeout(5000),
    };
    let response: Response;
    try {
      response = options.fetchImpl
        ? await options.fetchImpl(url, init)
        : await fetch(url, init);
    } catch {
      return {
        ok: false,
        error: 'Could not reach GitHub.',
        rateLimited: false,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        error: statsErrorMessage(response.status),
        rateLimited: response.status === 403 || response.status === 429,
      };
    }
    try {
      const body: unknown = await response.json();
      const stats = parseStatsResponse(body, target.fallback);
      if (!stats) {
        return {
          ok: false,
          error: 'GitHub returned an unreadable response.',
          rateLimited: false,
        };
      }
      return { ok: true, stats };
    } catch {
      return {
        ok: false,
        error: 'GitHub returned an unreadable response.',
        rateLimited: false,
      };
    }
  }

  async function performRefresh(
    startedAt: number,
  ): Promise<StatsRefreshSummary> {
    const targets = await loadTargets();
    const stale = targets
      .filter(
        (target) =>
          target.fetchedAt <= 0 || startedAt - target.fetchedAt >= intervalMs,
      )
      .sort((a, b) => a.fetchedAt - b.fetchedAt || a.repo.localeCompare(b.repo))
      .slice(0, maxReposPerRun);

    if (stale.length === 0) {
      return {
        at: new Date(clock()).toISOString(),
        status: 'ok',
        considered: 0,
        refreshed: 0,
        failed: 0,
      };
    }

    let refreshed = 0;
    let failed = 0;
    let firstError: string | undefined;
    let rateLimited = false;

    for (let index = 0; index < stale.length; index += STATS_CONCURRENCY) {
      const wave = stale.slice(index, index + STATS_CONCURRENCY);
      const results = await Promise.all(
        wave.map(async (target) => ({
          target,
          outcome: await fetchRepoStats(target),
        })),
      );
      const statements: DbStatement[] = [];
      let waveRateLimited = false;
      for (const { target, outcome } of results) {
        if (outcome.ok) {
          const stats = outcome.stats;
          statements.push(
            stmt(
              `INSERT OR REPLACE INTO project_stats (
                repo_key, repo, stars, forks, issues, language, license,
                homepage, repo_created_at, pushed_at, archived, fetched_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              target.key,
              target.repo,
              stats.stars,
              stats.forks,
              stats.issues,
              stats.language,
              stats.license,
              stats.homepage,
              stats.createdAt,
              stats.pushedAt,
              stats.archived ? 1 : 0,
              clock(),
            ),
          );
          refreshed += 1;
        } else {
          failed += 1;
          firstError ??= outcome.error;
          if (outcome.rateLimited) waveRateLimited = true;
        }
      }
      if (statements.length > 0) await db.batch(statements);
      if (waveRateLimited) {
        rateLimited = true;
        break;
      }
    }

    const summary: StatsRefreshSummary = {
      at: new Date(clock()).toISOString(),
      status: failed === 0 ? 'ok' : refreshed > 0 ? 'partial' : 'error',
      considered: stale.length,
      refreshed,
      failed,
      ...(firstError ? { error: firstError } : {}),
      ...(rateLimited ? { rateLimited: true } : {}),
    };
    if (rateLimited) {
      logError({
        msg: 'GitHub stats refresh stopped early',
        error: firstError ?? 'GitHub rate limit reached.',
        refreshed,
        failed,
      });
    }
    return summary;
  }

  async function executeRefresh(
    startedAt: number,
  ): Promise<StatsRefreshSummary> {
    try {
      await setSetting(LAST_ATTEMPT_KEY, String(startedAt));
      const summary = await performRefresh(startedAt);
      await setSetting(LAST_SCAN_KEY, JSON.stringify(summary));
      logInfo({
        msg: 'GitHub stats refresh finished',
        status: summary.status,
        refreshed: summary.refreshed,
        failed: summary.failed,
      });
      return summary;
    } catch (error) {
      const summary: StatsRefreshSummary = {
        at: new Date(clock()).toISOString(),
        status: 'error',
        considered: 0,
        refreshed: 0,
        failed: 0,
        error: 'The GitHub stats refresh could not finish. Try again later.',
      };
      try {
        await setSetting(LAST_SCAN_KEY, JSON.stringify(summary));
      } catch {
        // Keep the refresh result even if the status update fails.
      }
      logError({
        msg: 'GitHub stats refresh failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return summary;
    } finally {
      try {
        await releaseLease();
      } catch {
        // The lease expires on its own if the release fails.
      }
    }
  }

  async function getLastScan(): Promise<StatsRefreshSummary | null> {
    return parseSummary(await getSetting(LAST_SCAN_KEY));
  }

  async function runIfDueInner(): Promise<StatsRefreshSummary | null> {
    const now = clock();
    const lastAttempt = Number((await getSetting(LAST_ATTEMPT_KEY)) ?? 0);
    if (Number.isFinite(lastAttempt) && lastAttempt > 0) {
      const lastScan = await getLastScan();
      const waitMs = lastScan?.rateLimited
        ? Math.min(STATS_RATE_LIMIT_RETRY_MS, intervalMs)
        : intervalMs;
      if (now - lastAttempt < waitMs) return null;
    }
    if (!(await claimLease(now))) return null;
    return executeRefresh(now);
  }

  async function runIfDue(): Promise<StatsRefreshSummary | null> {
    if (inFlight) return inFlight;
    const task = runIfDueInner();
    inFlight = task;
    try {
      return await task;
    } finally {
      if (inFlight === task) inFlight = null;
    }
  }

  return {
    auto,
    intervalMs,
    kick() {
      if (!auto) return;
      const now = clock();
      if (now < getNextKickAt()) return;
      setNextKickAt(now + 60_000);
      const task = runIfDue().catch((error: unknown) => {
        setNextKickAt(0);
        logError({
          msg: 'GitHub stats check failed',
          error: error instanceof Error ? error.message : String(error),
        });
      });
      if (options.onBackground) options.onBackground(task);
      else void task;
    },
    runIfDue,
    getLastScan,
  };
}
