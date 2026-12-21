import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { MushroomMascot } from '../components/Logo';
import { ProjectCard } from '../components/ProjectCard';
import { ProjectModal } from '../components/ProjectModal';
import { SubmissionModal } from '../components/SubmissionModal';
import { useAccount } from '../context/AccountContext';
import {
  PROJECTS,
  PROJECT_CATEGORIES,
  REPO_SNAPSHOT_AT,
} from '../data/projects';
import { api, ApiError, isAbortError } from '../lib/api';
import { formatDate, toHttpUrl } from '../lib/format';
import { usePageMeta } from '../lib/seo';
import { loadJson, saveJson } from '../lib/storage';
import type {
  Project,
  ProjectCategory,
  RepoStats,
  SubmissionDraft,
} from '../types';

const STATS_CACHE_KEY = 'maplestack.repoStats.v1';
const PAGE_SIZE = 12;

type SortKey = 'pushed' | 'stars' | 'newest' | 'name';
type CategoryFilter = 'All' | ProjectCategory;

interface StatsCache {
  syncedAt: string;
  stats: Record<string, RepoStats>;
}

interface GitHubRepoResponse {
  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  language?: string | null;
  license?: { spdx_id?: string | null } | null;
  created_at?: string;
  pushed_at?: string;
  archived?: boolean;
  homepage?: string | null;
}

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'pushed', label: 'Recently pushed' },
  { value: 'stars', label: 'Most starred' },
  { value: 'newest', label: 'Newest first' },
  { value: 'name', label: 'Name A–Z' },
];

function sanitizeStats(stats: RepoStats): RepoStats {
  return {
    ...stats,
    homepage: toHttpUrl(stats.homepage),
  };
}

function readCache(): StatsCache | null {
  const cached = loadJson<StatsCache | null>(STATS_CACHE_KEY, null);
  if (
    cached &&
    typeof cached.syncedAt === 'string' &&
    cached.stats &&
    typeof cached.stats === 'object'
  ) {
    const stats: Record<string, RepoStats> = {};
    for (const [repo, entry] of Object.entries(cached.stats)) {
      if (entry && typeof entry === 'object') {
        stats[repo] = sanitizeStats(entry as RepoStats);
      }
    }
    return { syncedAt: cached.syncedAt, stats };
  }
  return null;
}

function timeValue(iso: string | undefined): number {
  if (!iso) return 0;
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? value : 0;
}

function mapGitHubRepo(
  data: GitHubRepoResponse,
  fallback: RepoStats,
): RepoStats {
  return {
    stars:
      typeof data.stargazers_count === 'number'
        ? data.stargazers_count
        : fallback.stars,
    forks:
      typeof data.forks_count === 'number' ? data.forks_count : fallback.forks,
    issues:
      typeof data.open_issues_count === 'number'
        ? data.open_issues_count
        : fallback.issues,
    language: data.language || fallback.language,
    license: data.license?.spdx_id ?? null,
    createdAt: data.created_at || fallback.createdAt,
    pushedAt: data.pushed_at || fallback.pushedAt,
    archived:
      typeof data.archived === 'boolean' ? data.archived : fallback.archived,
    homepage: toHttpUrl(data.homepage),
  };
}

const PROJECTS_TITLE =
  'MapleStack — Open MapleStory projects, resources & server top list';
const PROJECTS_DESCRIPTION =
  'MapleStack tracks public MapleStory emulator, client and tooling projects, collects developer resources, and hosts a community top list for private servers. Links only — no game files.';

export function ProjectsPage() {
  usePageMeta({
    title: PROJECTS_TITLE,
    description: PROJECTS_DESCRIPTION,
    path: '/',
  });
  const { user, refresh, saved } = useAccount();
  const [searchParams, setSearchParams] = useSearchParams();
  const syncControllerRef = useRef<AbortController | null>(null);
  const [remoteProjects, setRemoteProjects] = useState<Project[]>([]);
  const [statsByRepo, setStatsByRepo] = useState<Record<string, RepoStats>>(
    () => {
      const cache = readCache();
      const merged: Record<string, RepoStats> = { ...(cache?.stats ?? {}) };
      for (const project of PROJECTS) {
        const saved = cache?.stats?.[project.repo];
        merged[project.repo] = saved
          ? { ...project.stats, ...saved }
          : project.stats;
      }
      return merged;
    },
  );
  const [syncedAt, setSyncedAt] = useState<string>(
    () => readCache()?.syncedAt ?? REPO_SNAPSHOT_AT,
  );
  const [syncing, setSyncing] = useState(false);
  const [syncDone, setSyncDone] = useState(0);
  const [syncNotice, setSyncNotice] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('All');
  const [savedOnly, setSavedOnly] = useState(false);
  const [language, setLanguage] = useState('All');
  const [sort, setSort] = useState<SortKey>('pushed');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [submissionOpen, setSubmissionOpen] = useState(false);
  const [submissionNotice, setSubmissionNotice] = useState<string | null>(null);

  const allProjects = useMemo<Project[]>(() => {
    const curated = new Set(
      PROJECTS.map((project) => project.repo.toLowerCase()),
    );
    const discovered = remoteProjects.filter(
      (project) => !curated.has(project.repo.toLowerCase()),
    );
    return [...PROJECTS, ...discovered];
  }, [remoteProjects]);

  const projects = useMemo<Project[]>(
    () =>
      allProjects.map((project) => ({
        ...project,
        stats: statsByRepo[project.repo] ?? project.stats,
      })),
    [allProjects, statsByRepo],
  );

  const hasSynced = syncedAt !== REPO_SNAPSHOT_AT;

  const categoryCounts = useMemo(
    () =>
      PROJECT_CATEGORIES.map((name) => ({
        category: name,
        count: projects.filter((project) => project.category === name).length,
      })),
    [projects],
  );

  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const project of projects) {
      counts.set(
        project.stats.language,
        (counts.get(project.stats.language) ?? 0) + 1,
      );
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [projects]);

  const savedCount = useMemo(
    () =>
      projects.filter((project) => saved.projects.includes(project.repo))
        .length,
    [projects, saved.projects],
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, category, savedOnly, language, sort]);

  useEffect(
    () => () => {
      syncControllerRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    api
      .getProjects({ signal: controller.signal })
      .then((result) => {
        setRemoteProjects(result.projects);
        const serverAt = result.statsUpdatedAt;
        if (!serverAt) return;
        const cache = readCache();
        const baseline = cache?.syncedAt ?? REPO_SNAPSHOT_AT;
        if (timeValue(serverAt) < timeValue(baseline)) return;
        const nextStats: Record<string, RepoStats> = {};
        for (const project of result.projects) {
          nextStats[project.repo] = sanitizeStats(project.stats);
        }
        for (const project of PROJECTS) {
          if (!nextStats[project.repo]) {
            const saved = cache?.stats?.[project.repo];
            nextStats[project.repo] = saved
              ? { ...project.stats, ...saved }
              : project.stats;
          }
        }
        setStatsByRepo(nextStats);
        setSyncedAt(serverAt);
        saveJson(STATS_CACHE_KEY, { syncedAt: serverAt, stats: nextStats });
      })
      .catch((err: unknown) => {
        if (!isAbortError(err)) setRemoteProjects([]);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (
      language !== 'All' &&
      !languages.some((item) => item.name === language)
    ) {
      setLanguage('All');
    }
  }, [languages, language]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const list = projects.filter((project) => {
      if (savedOnly && !saved.projects.includes(project.repo)) return false;
      if (category !== 'All' && project.category !== category) return false;
      if (language !== 'All' && project.stats.language !== language) {
        return false;
      }
      if (terms.length === 0) return true;

      const haystack = [
        project.name,
        project.repo,
        project.owner,
        project.category,
        project.version,
        project.summary,
        project.why,
        project.stats.language,
        project.stats.license ?? '',
        ...project.tags,
        ...project.goodFor,
      ]
        .join(' ')
        .toLowerCase();

      return terms.every((term) => haystack.includes(term));
    });

    return list.sort((a, b) => {
      switch (sort) {
        case 'stars':
          return (
            b.stats.stars - a.stats.stars ||
            timeValue(b.stats.pushedAt) - timeValue(a.stats.pushedAt) ||
            a.name.localeCompare(b.name)
          );
        case 'newest':
          return (
            timeValue(b.stats.createdAt) - timeValue(a.stats.createdAt) ||
            b.stats.stars - a.stats.stars ||
            a.name.localeCompare(b.name)
          );
        case 'name':
          return a.name.localeCompare(b.name);
        case 'pushed':
        default:
          return (
            timeValue(b.stats.pushedAt) - timeValue(a.stats.pushedAt) ||
            b.stats.stars - a.stats.stars ||
            a.name.localeCompare(b.name)
          );
      }
    });
  }, [projects, query, category, savedOnly, language, sort, saved.projects]);

  const selectedRepo = searchParams.get('project');
  const selectedProject =
    projects.find((project) => project.repo === selectedRepo) ?? null;

  function closeProject() {
    if (!searchParams.has('project')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('project');
    setSearchParams(next, { replace: true });
  }

  const hasFilters =
    query.trim() !== '' ||
    category !== 'All' ||
    savedOnly ||
    language !== 'All' ||
    sort !== 'pushed';

  const shownCount = Math.min(visibleCount, filtered.length);
  const savedFilterEmpty = savedOnly && savedCount === 0;

  function clearFilters() {
    setQuery('');
    setCategory('All');
    setSavedOnly(false);
    setLanguage('All');
    setSort('pushed');
  }

  async function handleSubmission(draft: SubmissionDraft) {
    try {
      await api.createSubmission(draft);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSubmissionOpen(false);
        setSubmissionNotice(
          'Your session expired. Sign in again to send a suggestion.',
        );
        await refresh().catch(() => undefined);
        return;
      }
      throw error;
    }
    setSubmissionOpen(false);
    setSubmissionNotice('Project suggestion sent for staff review.');
    void refresh().catch(() => undefined);
  }

  async function syncGitHub() {
    if (syncing) return;

    const controller = new AbortController();
    syncControllerRef.current = controller;
    setSyncing(true);
    setSyncDone(0);
    setSyncNotice(null);

    const next: Record<string, RepoStats> = { ...statsByRepo };
    const fallbackByRepo = new Map(
      projects.map((project) => [project.repo, project.stats]),
    );
    const repos = projects.map((project) => project.repo);
    let updated = 0;
    let failed = 0;
    let rateLimited = false;
    const batchSize = 4;

    for (let index = 0; index < repos.length; index += batchSize) {
      const batch = repos.slice(index, index + batchSize);
      const results = await Promise.all(
        batch.map(async (repo) => {
          try {
            const response = await fetch(
              `https://api.github.com/repos/${repo}`,
              {
                headers: { Accept: 'application/vnd.github+json' },
                cache: 'no-store',
                signal: AbortSignal.any([
                  controller.signal,
                  AbortSignal.timeout(15000),
                ]),
              },
            );
            if (!response.ok) {
              return { repo, ok: false as const, status: response.status };
            }
            const data = (await response.json()) as GitHubRepoResponse;
            return { repo, ok: true as const, data };
          } catch {
            return { repo, ok: false as const, status: 0 };
          }
        }),
      );

      for (const result of results) {
        if (result.ok) {
          const fallback = next[result.repo] ?? fallbackByRepo.get(result.repo);
          if (fallback) {
            next[result.repo] = mapGitHubRepo(result.data, fallback);
          }
          updated += 1;
        } else {
          failed += 1;
          if (result.status === 403 || result.status === 429) {
            rateLimited = true;
          }
        }
      }

      if (controller.signal.aborted) return;
      setSyncDone(Math.min(index + batchSize, repos.length));
      if (rateLimited) break;
    }

    if (controller.signal.aborted) return;

    if (updated > 0) {
      // Keep the old sync time when some repos failed, so activity labels are
      // not measured against a newer time than the data they describe.
      const fullySynced =
        !rateLimited && failed === 0 && updated === repos.length;
      const stamp = fullySynced ? new Date().toISOString() : syncedAt;
      setStatsByRepo(next);
      setSyncedAt(stamp);
      saveJson(STATS_CACHE_KEY, { syncedAt: stamp, stats: next });

      if (rateLimited) {
        setSyncNotice({
          tone: 'error',
          text: `GitHub rate limit hit after ${updated} repos. The rest kept their saved stats.`,
        });
      } else if (failed > 0) {
        setSyncNotice({
          tone: 'error',
          text: `Synced ${updated} repos. ${failed} could not be refreshed and kept their saved stats.`,
        });
      } else {
        setSyncNotice({
          tone: 'ok',
          text: `Synced all ${updated} repos with GitHub.`,
        });
      }
    } else {
      setSyncNotice({
        tone: 'error',
        text: rateLimited
          ? 'GitHub rate limit reached. Try again in a little while; the saved snapshot is still shown.'
          : 'Could not reach GitHub. The saved snapshot is still shown.',
      });
    }

    if (syncControllerRef.current === controller) {
      syncControllerRef.current = null;
    }
    setSyncing(false);
  }

  return (
    <div className="page projects-page">
      <section className="hero">
        <div className="container hero-grid">
          <div className="hero-copy">
            <span className="eyebrow-pill">
              <Sparkles size={14} aria-hidden="true" />
              Open MapleStory index
            </span>

            <h1>
              Find your next <span className="highlight">Maple project.</span>
            </h1>

            <p className="hero-lede">
              Emulators, clients, tools and wild experiments from the MapleStory
              community, gathered in one cozy place. We link to source — never
              game files.
            </p>

            <div className="hero-actions">
              <a href="#index" className="btn btn-primary">
                Browse projects
                <ArrowDown size={17} aria-hidden="true" />
              </a>
              <Link to="/resources" className="btn btn-ghost">
                <BookOpen size={16} aria-hidden="true" />
                Resources
              </Link>
              {user ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setSubmissionOpen(true)}
                >
                  <Plus size={16} aria-hidden="true" />
                  Suggest a project
                </button>
              ) : (
                <Link to="/account" className="btn btn-ghost">
                  <Plus size={16} aria-hidden="true" />
                  Sign in to suggest a project
                </Link>
              )}
            </div>

            {submissionNotice ? (
              <p className="form-notice submission-notice" role="status">
                {submissionNotice}
              </p>
            ) : null}

            <div className="hero-chips">
              <span className="hero-chip">
                <ShieldCheck size={15} aria-hidden="true" />
                Links only, no game files
              </span>
              <span className="hero-chip">
                <Check size={15} aria-hidden="true" />
                Synced{' '}
                {formatDate(syncedAt, { month: 'short', day: 'numeric' })}
              </span>
            </div>
          </div>

          <div className="hero-art-wrap">
            <div className="hero-art">
              <img
                src="/images/hero-village.jpg"
                width={1184}
                height={880}
                loading="eager"
                fetchPriority="high"
                decoding="async"
                alt="Pixel art village with mushroom cottages, maple trees and two small slimes"
              />
            </div>
            <div className="hero-badge">
              <MushroomMascot size={44} />
              <span>
                <strong>{projects.length} projects</strong> across{' '}
                {PROJECT_CATEGORIES.length} categories
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="section index-section" id="index">
        <div className="container">
          <div className="section-heading">
            <div>
              <span className="eyebrow">The index</span>
              <h2 className="section-title">Browse projects</h2>
            </div>
            <p className="section-lede">
              Search by name, language or tag. Open any card for the details and
              a link to the source.
            </p>
          </div>

          <div className="index-toolbar">
            <div className="toolbar-row">
              <div className="search-box">
                <Search className="search-icon" size={18} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search projects, languages, tags…"
                  aria-label="Search projects"
                />
                {query ? (
                  <button
                    type="button"
                    className="search-clear"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <div className="select-wrap">
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortKey)}
                  aria-label="Sort projects"
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} aria-hidden="true" />
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-sm sync-btn"
                onClick={syncGitHub}
                disabled={syncing}
              >
                {syncing ? (
                  <Loader2 className="spin" size={15} aria-hidden="true" />
                ) : (
                  <RefreshCw size={15} aria-hidden="true" />
                )}
                {syncing
                  ? `Syncing ${syncDone}/${projects.length}`
                  : 'Sync GitHub'}
              </button>
            </div>

            <div className="toolbar-row toolbar-row-secondary">
              <div
                className="category-pills"
                role="group"
                aria-label="Filter projects by category"
              >
                <button
                  type="button"
                  className={`pill${!savedOnly && category === 'All' ? ' active' : ''}`}
                  onClick={() => {
                    setSavedOnly(false);
                    setCategory('All');
                  }}
                  aria-pressed={!savedOnly && category === 'All'}
                >
                  All
                  <span className="pill-count">{projects.length}</span>
                </button>
                <button
                  type="button"
                  className={`pill${savedOnly ? ' active' : ''}`}
                  onClick={() => setSavedOnly(true)}
                  aria-pressed={savedOnly}
                >
                  Saved
                  <span className="pill-count">{savedCount}</span>
                </button>
                {categoryCounts.map((item) => (
                  <button
                    type="button"
                    key={item.category}
                    className={`pill${!savedOnly && category === item.category ? ' active' : ''}`}
                    onClick={() => {
                      setSavedOnly(false);
                      setCategory(item.category);
                    }}
                    aria-pressed={!savedOnly && category === item.category}
                  >
                    {item.category}
                    <span className="pill-count">{item.count}</span>
                  </button>
                ))}
              </div>

              <div className="select-wrap">
                <select
                  value={language}
                  onChange={(event) => setLanguage(event.target.value)}
                  aria-label="Filter projects by language"
                >
                  <option value="All">All languages</option>
                  {languages.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name} ({item.count})
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} aria-hidden="true" />
              </div>
            </div>
          </div>

          <div className="results-line">
            <span aria-live="polite">
              Showing <strong>{shownCount}</strong> of{' '}
              <strong>{filtered.length}</strong>{' '}
              {filtered.length === 1 ? 'project' : 'projects'}
              {hasFilters ? ' after filters' : ''}
            </span>
            <div className="results-side">
              <span
                className="sync-stamp"
                title={`Activity labels and relative dates use this sync time: ${formatDate(
                  syncedAt,
                  {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  },
                )}`}
              >
                <i
                  className={hasSynced ? 'stamp-dot live' : 'stamp-dot'}
                  aria-hidden="true"
                />
                {hasSynced ? 'Synced from GitHub' : 'GitHub snapshot'} ·{' '}
                {formatDate(syncedAt)}
              </span>
              {hasFilters ? (
                <button
                  type="button"
                  className="text-btn"
                  onClick={clearFilters}
                >
                  Reset filters
                </button>
              ) : null}
            </div>
          </div>

          {syncNotice ? (
            <div
              className={`sync-notice ${syncNotice.tone}`}
              role="status"
              aria-live="polite"
            >
              <span>
                {syncNotice.tone === 'ok' ? (
                  <Check size={14} strokeWidth={2.8} aria-hidden="true" />
                ) : (
                  <AlertCircle size={14} aria-hidden="true" />
                )}
                {syncNotice.text}
              </span>
              <button
                type="button"
                onClick={() => setSyncNotice(null)}
                aria-label="Dismiss sync notice"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {filtered.length === 0 ? (
            <div className="empty-state">
              <MushroomMascot size={64} />
              <h3>
                {savedFilterEmpty
                  ? 'No saved projects yet.'
                  : savedOnly
                    ? 'No saved projects match these filters.'
                    : 'No projects match that search.'}
              </h3>
              <p>
                {savedFilterEmpty
                  ? 'Use the bookmark button on a project card or its details to save it here and in My Stack.'
                  : savedOnly
                    ? 'Try a broader search or browse all projects.'
                    : 'Try a broader term or reset the filters.'}
              </p>
              {savedOnly ? (
                <Link
                  to="/"
                  className="btn btn-ghost btn-sm"
                  onClick={clearFilters}
                >
                  Browse all projects
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="project-grid">
                {filtered.slice(0, visibleCount).map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    syncedAt={syncedAt}
                  />
                ))}
              </div>

              {visibleCount < filtered.length ? (
                <div className="load-more">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() =>
                      setVisibleCount((count) => count + PAGE_SIZE)
                    }
                  >
                    Show {Math.min(PAGE_SIZE, filtered.length - visibleCount)}{' '}
                    more
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                  <span>{filtered.length - visibleCount} still hidden</span>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>

      <section className="section cta-section">
        <div className="container">
          <div className="cta-band">
            <MushroomMascot size={72} className="cta-mascot" />
            <div className="cta-copy">
              <span className="eyebrow">For server owners</span>
              <h2>Run a server? Add it to the list.</h2>
              <p>
                Add your world to the list and follow its views, clicks and
                votes.
              </p>
            </div>
            <div className="cta-actions">
              <Link to="/account" className="btn btn-primary">
                List your server
                <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
              <Link to="/resources" className="btn btn-ghost">
                <BookOpen size={16} aria-hidden="true" />
                Field kit
              </Link>
            </div>
          </div>
        </div>
      </section>

      {user ? (
        <SubmissionModal
          open={submissionOpen}
          kind="project"
          onClose={() => setSubmissionOpen(false)}
          onSubmit={handleSubmission}
        />
      ) : null}

      <ProjectModal
        project={selectedProject}
        syncedAt={syncedAt}
        onClose={closeProject}
      />
    </div>
  );
}
