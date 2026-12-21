import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  GitFork,
  Loader2,
  RefreshCw,
  Star,
  X,
} from 'lucide-react';
import { PROJECT_CATEGORIES } from '../../data/projects';
import { api, ApiError, isAbortError } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import type {
  DiscoveredProjectCandidate,
  DiscoveryScanSummary,
  ProjectCandidateCounts,
  ProjectCandidateStatus,
  ProjectCategory,
  StatsRefreshSummary,
} from '../../types';

const STATUS_FILTERS: ProjectCandidateStatus[] = [
  'pending',
  'approved',
  'rejected',
];

const STATUS_LABEL: Record<ProjectCandidateStatus, string> = {
  pending: 'Pending',
  approved: 'Added',
  rejected: 'Ignored',
};

const STATS_STATUS_LABEL: Record<StatsRefreshSummary['status'], string> = {
  ok: 'OK',
  partial: 'Partial',
  error: 'Failed',
};

interface AccountProjectDiscoveryProps {
  onNotify: (text: string) => void;
  onAuthFailure: (err: unknown) => Promise<boolean>;
}

export function AccountProjectDiscovery({
  onNotify,
  onAuthFailure,
}: AccountProjectDiscoveryProps) {
  const onAuthFailureRef = useRef(onAuthFailure);
  const requestIdRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const [filter, setFilter] = useState<ProjectCandidateStatus>('pending');
  const [candidates, setCandidates] = useState<DiscoveredProjectCandidate[]>(
    [],
  );
  const [counts, setCounts] = useState<ProjectCandidateCounts>({
    pending: 0,
    approved: 0,
    rejected: 0,
  });
  const [scan, setScan] = useState<DiscoveryScanSummary | null>(null);
  const [statsRefresh, setStatsRefresh] = useState<StatsRefreshSummary | null>(
    null,
  );
  const [intervalHours, setIntervalHours] = useState(1);
  const [hasToken, setHasToken] = useState(false);
  const [categories, setCategories] = useState<Record<string, ProjectCategory>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    onAuthFailureRef.current = onAuthFailure;
  }, [onAuthFailure]);

  const load = useCallback(async (status: ProjectCandidateStatus) => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const result = await api.getAdminProjectCandidates(status, {
        signal: controller.signal,
      });
      if (requestIdRef.current !== requestId) return;
      setCandidates(result.candidates);
      setCounts(result.counts);
      setScan(result.scan);
      setStatsRefresh(result.statsRefresh);
      setIntervalHours(result.intervalHours);
      setHasToken(result.hasToken);
      setCategories(
        Object.fromEntries(
          result.candidates.map((candidate) => [
            candidate.id,
            candidate.category,
          ]),
        ),
      );
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      if (isAbortError(err)) return;
      if (await onAuthFailureRef.current(err)) return;
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not load GitHub discoveries. Try again.',
      );
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  async function scanNow() {
    if (busy) return;
    setBusy('scan');
    setError(null);
    try {
      const result = await api.scanProjectCandidates();
      const added = result.scan.added;
      onNotify(
        added > 0
          ? `GitHub scan found ${added} new ${added === 1 ? 'project' : 'projects'}.`
          : 'GitHub scan finished. No new projects found.',
      );
      await load(filter);
    } catch (err) {
      if (!(await onAuthFailureRef.current(err))) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Could not scan GitHub. Try again.',
        );
      }
    } finally {
      setBusy(null);
    }
  }

  async function review(
    candidate: DiscoveredProjectCandidate,
    status: 'approved' | 'rejected',
  ) {
    const key = `${status}-${candidate.id}`;
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      const category = categories[candidate.id] ?? candidate.category;
      await api.reviewProjectCandidate(
        candidate.id,
        status === 'approved' ? { status, category } : { status },
      );
      if (status === 'approved') {
        onNotify(`${candidate.name} added to the project list.`);
      } else if (candidate.status === 'approved') {
        onNotify(`${candidate.name} removed from the project list.`);
      } else {
        onNotify(`${candidate.name} ignored.`);
      }
      await load(filter);
    } catch (err) {
      if (!(await onAuthFailureRef.current(err))) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Could not review the GitHub discovery. Try again.',
        );
      }
    } finally {
      setBusy(null);
    }
  }

  const emptyLabel =
    filter === 'pending'
      ? 'No GitHub projects are waiting for review.'
      : filter === 'approved'
        ? 'No GitHub projects have been added yet.'
        : 'No GitHub projects have been ignored.';

  return (
    <article className="moderation-panel discovery-panel">
      <header className="moderation-head">
        <div>
          <h3>GitHub discoveries</h3>
          <p>
            MapleStack searches GitHub for MapleStory projects every{' '}
            {intervalHours === 1 ? 'hour' : `${intervalHours} hours`}. Add good
            finds to the public project list or ignore them.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void scanNow()}
          aria-disabled={busy ? 'true' : undefined}
          aria-busy={busy === 'scan' ? 'true' : undefined}
        >
          {busy === 'scan' ? (
            <Loader2 size={14} className="spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={14} aria-hidden="true" />
          )}
          {busy === 'scan' ? 'Scanning GitHub…' : 'Scan GitHub now'}
        </button>
      </header>

      <div className="discovery-status">
        <span>
          {scan
            ? scan.status === 'ok'
              ? `Last scan ${formatDate(scan.at, {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}: ${scan.fetched} checked, ${scan.added} added.`
              : `Last scan failed: ${scan.error ?? 'Unknown error'}`
            : 'No scan yet. The first scan runs automatically, or use Scan GitHub now.'}
        </span>
        <span className="discovery-counts">
          {counts.pending} pending · {counts.approved} added · {counts.rejected}{' '}
          ignored
        </span>
      </div>

      <div
        className={`discovery-status stats-refresh-status${
          statsRefresh?.error ? ' has-error' : ''
        }`}
      >
        <span>
          <strong>GitHub stats refresh:</strong>{' '}
          {statsRefresh
            ? `${formatDate(statsRefresh.at, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })} · ${STATS_STATUS_LABEL[statsRefresh.status]} · ${
                statsRefresh.refreshed
              } refreshed, ${statsRefresh.failed} failed of ${
                statsRefresh.considered
              } considered.`
            : 'No refresh yet. The first refresh runs automatically after an API request.'}
        </span>
        {statsRefresh?.error ? (
          <span className="stats-refresh-error">
            Error: {statsRefresh.error}
          </span>
        ) : null}
      </div>

      {!hasToken ? (
        <p className="field-hint">
          Optional: add a GITHUB_TOKEN secret for a higher GitHub search limit.
        </p>
      ) : null}

      <div
        className="range-toggle discovery-filters"
        role="group"
        aria-label="Filter GitHub discoveries by status"
      >
        {STATUS_FILTERS.map((status) => (
          <button
            type="button"
            key={status}
            className={`range-btn${filter === status ? ' active' : ''}`}
            aria-pressed={filter === status}
            onClick={() => setFilter(status)}
          >
            {STATUS_LABEL[status]}
          </button>
        ))}
      </div>

      {error ? (
        <p className="form-alert" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="table-state" role="status">
          <Loader2 size={18} className="spin" aria-hidden="true" />
          <p>Loading GitHub discoveries…</p>
        </div>
      ) : candidates.length === 0 ? (
        <div className="stack-empty">
          <p>{emptyLabel}</p>
        </div>
      ) : (
        <div className="submission-list">
          {candidates.map((candidate) => {
            const approveBusy = busy === `approved-${candidate.id}`;
            const rejectBusy = busy === `rejected-${candidate.id}`;
            const disabled = busy !== null;
            const repoUrl = `https://github.com/${candidate.repo}`;
            const selectedCategory =
              categories[candidate.id] ?? candidate.category;
            return (
              <article
                className={`submission-card submission-${candidate.status}`}
                key={candidate.id}
              >
                <header className="submission-head">
                  <div className="submission-heading">
                    <span className="submission-kind">
                      GitHub discovery ·{' '}
                      <a
                        href={repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="discovery-repo-link"
                      >
                        {candidate.repo}
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    </span>
                    <h3>{candidate.name}</h3>
                    <p className="submission-detail">
                      {candidate.status === 'approved'
                        ? candidate.category
                        : 'Category chosen when added'}{' '}
                      · {candidate.version}
                    </p>
                  </div>
                  <span
                    className={`submission-status status-${candidate.status}`}
                  >
                    {STATUS_LABEL[candidate.status]}
                  </span>
                </header>

                <p className="submission-summary">{candidate.summary}</p>

                {candidate.topics.length > 0 ? (
                  <div className="discovery-topics">
                    {candidate.topics.slice(0, 5).map((topic) => (
                      <span className="tag" key={topic}>
                        {topic}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="submission-meta">
                  <span>
                    <Star size={12} aria-hidden="true" />
                    {formatNumber(candidate.stats.stars)} stars
                  </span>
                  <span>
                    <GitFork size={12} aria-hidden="true" />
                    {formatNumber(candidate.stats.forks)} forks
                  </span>
                  <span>
                    <Clock size={12} aria-hidden="true" />
                    Pushed {formatDate(candidate.stats.pushedAt)}
                  </span>
                  <span>Found {formatDate(candidate.discoveredAt)}</span>
                </div>

                {candidate.status === 'approved' ? (
                  <div className="moderation-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void review(candidate, 'rejected')}
                      aria-disabled={disabled ? 'true' : undefined}
                      aria-busy={rejectBusy ? 'true' : undefined}
                    >
                      {rejectBusy ? (
                        <Loader2
                          size={14}
                          className="spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <X size={14} aria-hidden="true" />
                      )}
                      Remove from list
                    </button>
                  </div>
                ) : (
                  <div className="moderation-review discovery-review">
                    <div className="field">
                      <label htmlFor={`discovery-category-${candidate.id}`}>
                        Category
                      </label>
                      <div className="select-wrap">
                        <select
                          id={`discovery-category-${candidate.id}`}
                          value={selectedCategory}
                          onChange={(event) =>
                            setCategories((previous) => ({
                              ...previous,
                              [candidate.id]: event.target
                                .value as ProjectCategory,
                            }))
                          }
                          disabled={disabled}
                        >
                          {PROJECT_CATEGORIES.map((category) => (
                            <option key={category} value={category}>
                              {category}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={15} aria-hidden="true" />
                      </div>
                    </div>
                    <div className="moderation-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void review(candidate, 'approved')}
                        aria-disabled={disabled ? 'true' : undefined}
                        aria-busy={approveBusy ? 'true' : undefined}
                      >
                        {approveBusy ? (
                          <Loader2
                            size={14}
                            className="spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Check size={14} aria-hidden="true" />
                        )}
                        Add to list
                      </button>
                      {candidate.status === 'pending' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void review(candidate, 'rejected')}
                          aria-disabled={disabled ? 'true' : undefined}
                          aria-busy={rejectBusy ? 'true' : undefined}
                        >
                          {rejectBusy ? (
                            <Loader2
                              size={14}
                              className="spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <X size={14} aria-hidden="true" />
                          )}
                          Ignore
                        </button>
                      ) : null}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </article>
  );
}
