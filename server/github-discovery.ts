import { PROJECTS } from '../src/data/projects.ts';
import { toHttpUrl } from '../src/lib/format.ts';
import { normalizeGitHubRepo } from '../src/lib/submissions.ts';
import type {
  DiscoveredProjectCandidate,
  DiscoveryScanSummary,
  Project,
  ProjectCandidateStatus,
  ProjectCategory,
  RepoStats,
} from '../src/types.ts';
import { stmt, type AppDatabase, type DbStatement } from './database.ts';
import { logError, logInfo } from './log.ts';

export const DISCOVERY_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const DISCOVERY_LEASE_MS = 10 * 60 * 1000;
export const DEFAULT_MAX_NEW_PER_SCAN = 24;

const LAST_ATTEMPT_KEY = 'discovery_last_attempt_at';
const LAST_SCAN_KEY = 'discovery_last_scan';
const LOCK_KEY = 'discovery_lock';
const DAY_MS = 24 * 60 * 60 * 1000;
const GITHUB_SEARCH_URL = 'https://api.github.com/search/repositories';

const DEFAULT_QUERIES: DiscoveryQuery[] = [
  { q: 'topic:maplestory', sort: 'updated' },
  { q: 'topic:maple-story', sort: 'updated' },
  { q: 'maplestory in:name,description', sort: 'stars' },
  { q: '"maple story" in:name,description', sort: 'stars' },
];

const RELEVANT_PATTERN =
  /(maplestory|maple[\s-]+story|maplelegends|henesys|odinms|maple\s*royals)/i;
const BLOCKED_PATTERN =
  /\b(awesome[-_ ]*list|awesome[-_ ]*maplestory|curated list|list of resources|auto[-_ ]?level\w*|auto[-_ ]?play\w*|level(?:ing)?[-_ ]?bot\w*|maple[-_ ]?bot\w*|macro[-_ ]?bot\w*|trainer|cheat(?:s|ing)?|botting)\b/i;
const BLOCKED_TOPIC_PATTERN =
  /^(?:bots?|botting|macros?|cheats?|auto-level|auto-leveling|auto-farm|game-bot|trainer)$/i;

export interface DiscoveryQuery {
  q: string;
  sort: 'stars' | 'updated';
}

export interface ProjectCandidateRow {
  id: string;
  repo: string;
  repo_key: string;
  name: string;
  category: string;
  version: string;
  summary: string;
  why: string;
  good_for: string;
  tags: string;
  topics: string;
  language: string;
  license: string | null;
  stars: number;
  forks: number;
  issues: number;
  homepage: string | null;
  repo_created_at: string;
  pushed_at: string;
  archived: number;
  status: string;
  discovered_at: number;
  reviewed_at: number | null;
  reviewed_by: string | null;
}

export interface DiscoveryOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  intervalMs?: number;
  auto?: boolean;
  maxNewPerScan?: number;
  queries?: DiscoveryQuery[];
  leaseMs?: number;
  token?: string;
  throttleKey?: object;
  onBackground?: (promise: Promise<unknown>) => void;
}

export interface ProjectDiscovery {
  readonly auto: boolean;
  readonly intervalMs: number;
  readonly hasToken: boolean;
  kick(): void;
  runIfDue(): Promise<DiscoveryScanSummary | null>;
  scanNow(): Promise<DiscoveryScanSummary>;
  getLastScan(): Promise<DiscoveryScanSummary | null>;
}

export class DiscoveryBusyError extends Error {
  constructor() {
    super('A GitHub scan is already running. Try again in a minute.');
    this.name = 'DiscoveryBusyError';
  }
}

interface RepoItem {
  repo: string;
  key: string;
  name: string;
  description: string;
  topics: string[];
  stars: number;
  forks: number;
  issues: number;
  language: string;
  license: string | null;
  homepage: string | null;
  createdAt: string;
  pushedAt: string;
  archived: boolean;
  fork: boolean;
}

interface QueryResult {
  items: RepoItem[];
  error?: string;
}

interface BuiltCandidate {
  id: string;
  repo: string;
  key: string;
  name: string;
  category: ProjectCategory;
  version: string;
  summary: string;
  why: string;
  goodFor: string[];
  tags: string[];
  topics: string[];
  language: string;
  license: string | null;
  homepage: string | null;
  stars: number;
  forks: number;
  issues: number;
  createdAt: string;
  pushedAt: string;
  archived: boolean;
  score: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function randomHex(byteLength: number): string {
  const data = crypto.getRandomValues(new Uint8Array(byteLength));
  return [...data].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function parseStringArray(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function parseIso(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function parseRepoItem(raw: unknown): RepoItem | null {
  if (!isRecord(raw)) return null;
  const fullName = typeof raw.full_name === 'string' ? raw.full_name : '';
  const normalized = normalizeGitHubRepo(fullName);
  if (!normalized) return null;
  const createdAt = parseIso(raw.created_at);
  const pushedAt = parseIso(raw.pushed_at) ?? createdAt;
  if (!createdAt || !pushedAt) return null;

  const rawTopics = Array.isArray(raw.topics) ? raw.topics : [];
  const topics: string[] = [];
  for (const entry of rawTopics) {
    if (typeof entry !== 'string') continue;
    const topic = cleanText(entry).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(topic)) continue;
    if (!topics.includes(topic)) topics.push(topic);
    if (topics.length >= 12) break;
  }

  const rawLicense = isRecord(raw.license) ? raw.license.spdx_id : null;
  const license =
    typeof rawLicense === 'string' && rawLicense.trim()
      ? rawLicense.trim()
      : null;
  const languageRaw =
    typeof raw.language === 'string' ? cleanText(raw.language) : '';
  const repoName = normalized.repo.split('/')[1] ?? normalized.repo;

  return {
    repo: normalized.repo,
    key: normalized.key,
    name:
      typeof raw.name === 'string' && cleanText(raw.name)
        ? cleanText(raw.name).slice(0, 100)
        : repoName,
    description:
      typeof raw.description === 'string'
        ? cleanText(raw.description).slice(0, 1000)
        : '',
    topics,
    stars: toCount(raw.stargazers_count),
    forks: toCount(raw.forks_count),
    issues: toCount(raw.open_issues_count),
    language: languageRaw.slice(0, 40) || 'Other',
    license,
    homepage: typeof raw.homepage === 'string' ? toHttpUrl(raw.homepage) : null,
    createdAt,
    pushedAt,
    archived: raw.archived === true,
    fork: raw.fork === true,
  };
}

function displayName(repoName: string): string {
  const base = cleanText(repoName.replace(/[-_]+/g, ' ')).slice(0, 60);
  if (!base) return repoName.slice(0, 60);
  return base
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
    .replace(/Maplestory\b/g, 'MapleStory');
}

function categorizeProject(item: RepoItem): ProjectCategory {
  const text =
    `${item.name} ${item.description} ${item.topics.join(' ')}`.toLowerCase();
  const repoName = item.name.toLowerCase();
  if (
    /\bclient\b/.test(repoName.replace(/[-_]+/g, ' ')) ||
    /\b(client emulator|client files?|launcher|android|webgpu|recompil\w*|wasm)\b/.test(
      text,
    )
  ) {
    return 'Client';
  }
  if (
    /\b(llm|mcp|ai[- ]agents?|machine learning|game master|autonomous)\b/.test(
      text,
    )
  ) {
    return 'AI & research';
  }
  if (/\b(library|sdk|openapi|api wrapper)\b/.test(text)) return 'Library';
  if (
    /\b(editor|tool|toolkit|dumper|extractor|comparer|benchmark|workbench|salon|archive|wz|sniffer|interceptor|packet (?:sniffer|logger))\b/.test(
      text,
    )
  ) {
    return 'Developer tool';
  }
  if (/\b(emulator|server|odinms)\b/.test(text)) return 'Server emulator';
  if (/\bclients?\b/.test(text)) return 'Client';
  return 'Developer tool';
}

function detectVersion(item: RepoItem): string {
  const text = `${item.name} ${item.description} ${item.topics.join(' ')}`;
  if (/\bms2\b|maplestory\s*2/i.test(text)) return 'MapleStory 2';
  const versionMatch = text.match(
    /\bv(28|55|62|79|83|90|95|111|176|214|232|264)\b/i,
  );
  if (versionMatch?.[1]) return `v${versionMatch[1]}`;
  if (/\bclassic world\b|\bmscw\b/i.test(text)) return 'Classic World';
  if (/\bwz\b/i.test(text)) return 'WZ toolkit';
  return 'GitHub project';
}

function buildTags(item: RepoItem): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  function add(raw: string) {
    const tag = cleanText(raw).slice(0, 24);
    if (!tag) return;
    const key = tag.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    tags.push(tag);
  }
  add('GitHub find');
  if (item.language !== 'Other') add(item.language);
  for (const topic of item.topics) {
    if (tags.length >= 4) break;
    add(topic.replace(/[-_]+/g, ' '));
  }
  return tags.slice(0, 4);
}

function buildGoodFor(item: RepoItem, category: ProjectCategory): string[] {
  const items = [
    `Exploring a ${category.toLowerCase()} from the MapleStory community`,
    item.language !== 'Other'
      ? `Reading ${item.language} code on GitHub`
      : 'Reading the source on GitHub',
    'Checking recent activity and license on GitHub',
  ];
  return [...new Set(items)];
}

function buildSummary(item: RepoItem, category: ProjectCategory): string {
  if (item.description) {
    return item.description.length > 230
      ? `${item.description.slice(0, 227).trimEnd()}…`
      : item.description;
  }
  return `Public ${category.toLowerCase()} project for MapleStory, found on GitHub.`;
}

function buildWhy(item: RepoItem, startedAt: number): string {
  const foundDate = new Date(startedAt).toISOString().slice(0, 10);
  const parts = [`Found on GitHub on ${foundDate}.`];
  if (item.archived) parts.push('The repository is archived.');
  if (item.language !== 'Other') parts.push(`Main language: ${item.language}.`);
  parts.push(
    `${item.stars} ${item.stars === 1 ? 'star' : 'stars'} at discovery.`,
  );
  parts.push('Check the repository and its license before using its code.');
  return parts.join(' ');
}

function isRelevant(item: RepoItem): boolean {
  const text = `${item.name} ${item.description} ${item.topics.join(' ')}`;
  return RELEVANT_PATTERN.test(text);
}

function isBlocked(item: RepoItem): boolean {
  const repoName = item.name
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return (
    BLOCKED_PATTERN.test(`${repoName} ${item.description}`) ||
    item.topics.some((topic) => BLOCKED_TOPIC_PATTERN.test(topic))
  );
}

function buildCandidate(item: RepoItem, startedAt: number): BuiltCandidate {
  const category = categorizeProject(item);
  const pushed = Date.parse(item.pushedAt);
  const fresh =
    Number.isFinite(pushed) && startedAt - pushed <= 180 * DAY_MS ? 25 : 0;
  return {
    id: randomHex(12),
    repo: item.repo,
    key: item.key,
    name: displayName(item.name),
    category,
    version: detectVersion(item),
    summary: buildSummary(item, category),
    why: buildWhy(item, startedAt),
    goodFor: buildGoodFor(item, category),
    tags: buildTags(item),
    topics: item.topics,
    language: item.language,
    license: item.license,
    homepage: item.homepage,
    stars: item.stars,
    forks: item.forks,
    issues: item.issues,
    createdAt: item.createdAt,
    pushedAt: item.pushedAt,
    archived: item.archived,
    score: item.stars + fresh,
  };
}

function candidateStatement(
  candidate: BuiltCandidate,
  at: number,
): DbStatement {
  return stmt(
    `INSERT OR IGNORE INTO project_candidates (
      id, repo, repo_key, name, category, version, summary, why,
      good_for, tags, topics, language, license, stars, forks, issues,
      homepage, repo_created_at, pushed_at, archived, status,
      discovered_at, reviewed_at, reviewed_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL)`,
    candidate.id,
    candidate.repo,
    candidate.key,
    candidate.name,
    candidate.category,
    candidate.version,
    candidate.summary,
    candidate.why,
    JSON.stringify(candidate.goodFor),
    JSON.stringify(candidate.tags),
    JSON.stringify(candidate.topics),
    candidate.language,
    candidate.license,
    candidate.stars,
    candidate.forks,
    candidate.issues,
    candidate.homepage,
    candidate.createdAt,
    candidate.pushedAt,
    candidate.archived ? 1 : 0,
    at,
  );
}

function rowToRepoStats(row: ProjectCandidateRow): RepoStats {
  return {
    stars: Number(row.stars),
    forks: Number(row.forks),
    issues: Number(row.issues),
    language: row.language || 'Other',
    license: row.license ?? null,
    createdAt: row.repo_created_at,
    pushedAt: row.pushed_at,
    archived: Number(row.archived) === 1,
    homepage: toHttpUrl(row.homepage),
  };
}

export function rowToProjectCandidate(
  row: ProjectCandidateRow,
): DiscoveredProjectCandidate {
  return {
    id: row.id,
    repo: row.repo,
    name: row.name,
    category: row.category as ProjectCategory,
    version: row.version,
    summary: row.summary,
    why: row.why,
    goodFor: parseStringArray(row.good_for),
    tags: parseStringArray(row.tags),
    topics: parseStringArray(row.topics),
    stats: rowToRepoStats(row),
    status: row.status as ProjectCandidateStatus,
    discoveredAt: new Date(Number(row.discovered_at)).toISOString(),
    reviewedAt:
      row.reviewed_at === null || row.reviewed_at === undefined
        ? null
        : new Date(Number(row.reviewed_at)).toISOString(),
  };
}

function projectIdForRepo(repo: string): string {
  const slug = repo
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'project';
}

export function rowToDiscoveredProject(row: ProjectCandidateRow): Project {
  return {
    repo: row.repo,
    name: row.name,
    category: row.category as ProjectCategory,
    version: row.version,
    summary: row.summary,
    why: row.why,
    goodFor: parseStringArray(row.good_for),
    tags: parseStringArray(row.tags),
    id: projectIdForRepo(row.repo),
    owner: row.repo.split('/')[0] ?? '',
    stats: rowToRepoStats(row),
  };
}

function parseSummary(
  raw: string | undefined | null,
): DiscoveryScanSummary | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    if (value.status !== 'ok' && value.status !== 'error') return null;
    return {
      at: typeof value.at === 'string' ? value.at : new Date(0).toISOString(),
      status: value.status,
      fetched: toCount(value.fetched),
      matched: toCount(value.matched),
      added: toCount(value.added),
      existing: toCount(value.existing),
      ...(typeof value.error === 'string' && value.error
        ? { error: value.error }
        : {}),
    };
  } catch {
    return null;
  }
}

function rateLimitMessage(status: number): string {
  if (status === 403 || status === 429) {
    return 'GitHub rate limit reached. Try again later or set GITHUB_TOKEN.';
  }
  return `GitHub search failed (${status}).`;
}

const nextKickAtByKey = new WeakMap<object, number>();

export function createProjectDiscovery(
  db: AppDatabase,
  options: DiscoveryOptions = {},
): ProjectDiscovery {
  const clock = options.now ?? (() => Date.now());
  const intervalMs = Math.max(
    60_000,
    Math.floor(options.intervalMs ?? DISCOVERY_INTERVAL_MS),
  );
  const leaseMs = Math.max(
    10_000,
    Math.floor(options.leaseMs ?? DISCOVERY_LEASE_MS),
  );
  const auto = options.auto === true;
  const maxNewPerScan = Math.max(
    1,
    Math.floor(options.maxNewPerScan ?? DEFAULT_MAX_NEW_PER_SCAN),
  );
  const queries = options.queries ?? DEFAULT_QUERIES;
  const token = options.token?.trim() ?? '';
  const hasToken = token.length > 0;
  const throttleKey = options.throttleKey;
  let inFlight: Promise<DiscoveryScanSummary | null> | null = null;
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

  async function searchQuery(query: DiscoveryQuery): Promise<QueryResult> {
    const url = `${GITHUB_SEARCH_URL}?q=${encodeURIComponent(query.q)}&sort=${query.sort}&order=desc&per_page=30`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'MapleStack-Discovery',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    let response: Response;
    const init: RequestInit = {
      headers,
      signal: AbortSignal.timeout(8000),
    };
    try {
      response = options.fetchImpl
        ? await options.fetchImpl(url, init)
        : await fetch(url, init);
    } catch {
      return { items: [], error: 'Could not reach GitHub.' };
    }
    if (!response.ok) {
      return { items: [], error: rateLimitMessage(response.status) };
    }
    try {
      const body = (await response.json()) as { items?: unknown };
      const items = Array.isArray(body.items)
        ? body.items
            .map(parseRepoItem)
            .filter((item): item is RepoItem => item !== null)
        : [];
      return { items };
    } catch {
      return { items: [], error: 'GitHub returned an unreadable response.' };
    }
  }

  async function performScan(startedAt: number): Promise<DiscoveryScanSummary> {
    const results = await Promise.all(queries.map(searchQuery));
    const errors = new Set<string>();
    const repos = new Map<string, RepoItem>();
    for (const result of results) {
      if (result.error) errors.add(result.error);
      for (const item of result.items) {
        if (!repos.has(item.key)) repos.set(item.key, item);
      }
    }
    for (const error of errors) {
      logError({ msg: 'GitHub discovery query failed', error });
    }
    if (errors.size > 0 && results.every((result) => result.error)) {
      return {
        at: new Date(clock()).toISOString(),
        status: 'error',
        fetched: 0,
        matched: 0,
        added: 0,
        existing: 0,
        error: [...errors][0] ?? 'GitHub search failed.',
      };
    }

    const knownRows = await db.all<{ repo_key: string }>(
      'SELECT repo_key FROM project_candidates',
    );
    const known = new Set(knownRows.map((row) => row.repo_key));
    for (const project of PROJECTS) known.add(project.repo.toLowerCase());

    let existing = 0;
    const relevant: BuiltCandidate[] = [];
    for (const item of repos.values()) {
      if (known.has(item.key)) {
        existing += 1;
        continue;
      }
      if (item.fork || isBlocked(item) || !isRelevant(item)) continue;
      relevant.push(buildCandidate(item, startedAt));
    }
    relevant.sort(
      (a, b) =>
        b.score - a.score ||
        Date.parse(b.pushedAt) - Date.parse(a.pushedAt) ||
        a.repo.localeCompare(b.repo),
    );
    const selected = relevant.slice(0, maxNewPerScan);
    let added = 0;
    if (selected.length > 0) {
      const results = await db.batch(
        selected.map((candidate) => candidateStatement(candidate, startedAt)),
      );
      added = results.reduce(
        (sum, result) => sum + (result.changes > 0 ? 1 : 0),
        0,
      );
    }
    return {
      at: new Date(clock()).toISOString(),
      status: 'ok',
      fetched: repos.size,
      matched: relevant.length,
      added,
      existing,
    };
  }

  async function executeScan(startedAt: number): Promise<DiscoveryScanSummary> {
    try {
      await setSetting(LAST_ATTEMPT_KEY, String(startedAt));
      const summary = await performScan(startedAt);
      await setSetting(LAST_SCAN_KEY, JSON.stringify(summary));
      logInfo({
        msg: 'GitHub discovery scan finished',
        status: summary.status,
        fetched: summary.fetched,
        added: summary.added,
      });
      return summary;
    } catch (error) {
      const summary: DiscoveryScanSummary = {
        at: new Date(clock()).toISOString(),
        status: 'error',
        fetched: 0,
        matched: 0,
        added: 0,
        existing: 0,
        error: 'The GitHub scan could not finish. Try again later.',
      };
      try {
        await setSetting(LAST_SCAN_KEY, JSON.stringify(summary));
      } catch {
        // Keep the scan result even if the status update fails.
      }
      logError({
        msg: 'GitHub discovery scan failed',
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

  async function runIfDueInner(): Promise<DiscoveryScanSummary | null> {
    const now = clock();
    const lastAttempt = Number((await getSetting(LAST_ATTEMPT_KEY)) ?? 0);
    if (
      Number.isFinite(lastAttempt) &&
      lastAttempt > 0 &&
      now - lastAttempt < intervalMs
    ) {
      return null;
    }
    if (!(await claimLease(now))) return null;
    return executeScan(now);
  }

  async function runIfDue(): Promise<DiscoveryScanSummary | null> {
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
    hasToken,
    kick() {
      if (!auto) return;
      const now = clock();
      if (now < getNextKickAt()) return;
      setNextKickAt(now + 60_000);
      const task = runIfDue().catch((error: unknown) => {
        setNextKickAt(0);
        logError({
          msg: 'GitHub discovery check failed',
          error: error instanceof Error ? error.message : String(error),
        });
      });
      if (options.onBackground) options.onBackground(task);
      else void task;
    },
    runIfDue,
    async scanNow() {
      const now = clock();
      if (!(await claimLease(now))) throw new DiscoveryBusyError();
      return executeScan(now);
    },
    async getLastScan() {
      return parseSummary(await getSetting(LAST_SCAN_KEY));
    },
  };
}
