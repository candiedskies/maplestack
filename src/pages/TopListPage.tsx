import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  Crown,
  ExternalLink,
  Info,
  Loader2,
  Medal,
  Plus,
  Search,
  ShieldCheck,
  Timer,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { VoteButton } from '../components/VoteButton';
import {
  ERA_LABEL,
  ERA_SHORT,
  SERVER_ERAS,
  VOTE_COOLDOWN_MS,
} from '../data/servers';
import {
  formatCompact,
  formatNumber,
  formatOnline,
  timeUntil,
} from '../lib/format';
import { api, ApiError, isAbortError } from '../lib/api';
import { usePageMeta } from '../lib/seo';
import type { PublicServer, ServerEra, ToplistResponse } from '../types';

const PODIUM_LABELS: Record<number, string> = {
  1: 'Top of the list',
  2: 'Runner-up',
  3: 'Third place',
};

type EraFilter = 'all' | ServerEra;
type SortKey = 'rank' | 'newest' | 'name';

interface PodiumCardProps {
  server: PublicServer;
  rank: number;
  votedAt?: string;
  now: number;
  cooldownMs: number;
  busy: boolean;
  onVote: () => void;
}

function PodiumCard({
  server,
  rank,
  votedAt,
  now,
  cooldownMs,
  busy,
  onVote,
}: PodiumCardProps) {
  const eligibleAt = votedAt ? new Date(votedAt).getTime() + cooldownMs : 0;
  const cooling = eligibleAt > now;
  const remaining = cooling
    ? timeUntil(new Date(eligibleAt).toISOString(), now)
    : '';
  const onlineTitle = server.onlineNote
    ? `Public snapshot: ${server.onlineNote}`
    : 'No public player snapshot available';
  const initial = server.name.trim().charAt(0).toUpperCase() || '?';
  const visitHref = `/api/go/${encodeURIComponent(server.id)}`;

  return (
    <article className={`podium-card rank-${rank}`}>
      <div className={`server-art cover-${server.cover}`} aria-hidden="true">
        <span className="server-monogram">{initial}</span>
        <span className="art-orb" />
        <span className="art-tag">{server.version}</span>
      </div>

      <div className="podium-body">
        <div className="podium-topline">
          <span className="podium-rank">
            {rank === 1 ? (
              <Crown size={15} aria-hidden="true" />
            ) : (
              <Medal size={15} aria-hidden="true" />
            )}
            {PODIUM_LABELS[rank]}
          </span>
          <span className="podium-number">#{rank}</span>
        </div>

        <div className="podium-name-row">
          <h3>{server.name}</h3>
        </div>

        <p className="podium-desc">{server.description}</p>

        <div className="server-tags">
          {server.tags.slice(0, 3).map((tag) => (
            <span className="server-tag" key={tag}>
              {tag}
            </span>
          ))}
          {server.since ? (
            <span className="server-tag server-tag-ghost">
              Since {server.since}
            </span>
          ) : null}
        </div>

        <div className="podium-meta">
          <div className="podium-meta-item">
            <span className="meta-label">Votes</span>
            <strong className="podium-votes">
              {formatCompact(server.votes)}
            </strong>
          </div>
          <div className="podium-meta-item" title={onlineTitle}>
            <span className="meta-label">
              Online <em>snapshot</em>
            </span>
            <strong>{formatOnline(server.online)}</strong>
          </div>
          <div className="podium-meta-item podium-meta-rates">
            <span className="meta-label">Rates</span>
            <span className="podium-rates">{server.rates ?? 'See site'}</span>
          </div>
        </div>

        <div className="podium-actions">
          <VoteButton
            serverName={server.name}
            votedAt={votedAt}
            now={now}
            cooldownMs={cooldownMs}
            busy={busy}
            onVote={onVote}
          />
          <a
            className="btn btn-ghost btn-sm"
            href={visitHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            Visit site
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>

        {cooling ? <p className="next-vote">Next vote in {remaining}</p> : null}
      </div>
    </article>
  );
}

export function TopListPage() {
  usePageMeta({
    title: 'Server top list — MapleStack',
    description:
      'Vote for the MapleStory private servers you love, once every 24 hours, and browse the community-ranked top list by era, rates and votes.',
    path: '/toplist',
  });
  const [data, setData] = useState<ToplistResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState('');
  const [era, setEra] = useState<EraFilter>('all');
  const [sort, setSort] = useState<SortKey>('rank');
  const [votingId, setVotingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const viewTracked = useRef(false);

  const showToast = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
  }, []);

  const loadToplist = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.getToplist({ signal });
      if (signal?.aborted) return;
      setData(result);
      setNow(Date.now());
      if (!viewTracked.current) {
        viewTracked.current = true;
        void api.trackToplistView().catch(() => undefined);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not load the top list. Try again.',
      );
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadToplist(controller.signal);
    return () => controller.abort();
  }, [loadToplist]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const servers = useMemo(() => data?.servers ?? [], [data]);
  const votedAt = data?.votedAt ?? {};
  const cooldownMs = data?.cooldownMs ?? VOTE_COOLDOWN_MS;
  const myVotes = data?.myVotes ?? 0;

  const ranked = useMemo(
    () =>
      [...servers].sort(
        (a, b) =>
          b.votes - a.votes ||
          a.order - b.order ||
          a.name.localeCompare(b.name),
      ),
    [servers],
  );

  const rankMap = useMemo(() => {
    const map: Record<string, number> = {};
    ranked.forEach((server, index) => {
      map[server.id] = index + 1;
    });
    return map;
  }, [ranked]);

  const podium = ranked.slice(0, 3);
  const totalVotes = servers.reduce((sum, server) => sum + server.votes, 0);

  const eraCounts = useMemo(
    () => ({
      all: servers.length,
      classic: servers.filter((server) => server.era === 'classic').length,
      postbb: servers.filter((server) => server.era === 'postbb').length,
      modern: servers.filter((server) => server.era === 'modern').length,
    }),
    [servers],
  );

  const hasControls = query.trim() !== '' || era !== 'all' || sort !== 'rank';
  const showPodium = !hasControls && !loading && !error && podium.length === 3;
  const hasListings = servers.length > 0;

  const listServers = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const list = ranked.filter((server) => {
      if (era !== 'all' && server.era !== era) return false;
      if (terms.length === 0) return true;

      const haystack = [
        server.name,
        server.version,
        server.description,
        server.rates ?? '',
        ERA_LABEL[server.era],
        ERA_SHORT[server.era],
        ...server.tags,
      ]
        .join(' ')
        .toLowerCase();

      return terms.every((term) => haystack.includes(term));
    });

    if (sort === 'newest') {
      return [...list].sort(
        (a, b) =>
          (b.listedYear || 0) - (a.listedYear || 0) ||
          b.votes - a.votes ||
          a.order - b.order ||
          a.name.localeCompare(b.name),
      );
    }

    if (sort === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }

    return [...list].sort(
      (a, b) =>
        b.votes - a.votes || a.order - b.order || a.name.localeCompare(b.name),
    );
  }, [ranked, query, era, sort]);

  const displayed = showPodium ? listServers.slice(3) : listServers;

  function resetControls() {
    setQuery('');
    setEra('all');
    setSort('rank');
  }

  async function handleVote(server: PublicServer) {
    if (!data || votingId) return;
    const last = data.votedAt[server.id];
    const eligibleAt = last ? new Date(last).getTime() + cooldownMs : 0;

    if (eligibleAt > Date.now()) {
      setNow(Date.now());
      showToast(
        `You already voted for ${server.name}. Try again in ${timeUntil(new Date(eligibleAt).toISOString())}.`,
      );
      return;
    }

    setVotingId(server.id);
    try {
      const result = await api.vote(server.id);
      setNow(Date.now());
      setData((previous) =>
        previous
          ? {
              ...previous,
              servers: previous.servers.map((item) =>
                item.id === server.id ? { ...item, votes: result.votes } : item,
              ),
              votedAt: { ...previous.votedAt, [server.id]: result.votedAt },
              myVotes: result.myVotes,
            }
          : previous,
      );
      showToast(
        `Vote counted for ${server.name}. You can vote again in 24 hours.`,
      );
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? err.message
          : 'Could not save your vote. Try again.',
      );
      if (err instanceof ApiError && err.status === 429) {
        try {
          const fresh = await api.getToplist();
          setData(fresh);
          setNow(Date.now());
        } catch {
          // Keep the current list if the refresh fails.
        }
      }
    } finally {
      setVotingId(null);
    }
  }

  return (
    <div className="page toplist-page">
      <section className="top-hero">
        <div className="container top-hero-grid">
          <div className="top-hero-copy">
            <span className="eyebrow-pill">
              <Trophy size={14} aria-hidden="true" />
              Community top list
            </span>
            <h1>
              Find your next <span className="highlight">world.</span>
            </h1>
            <p className="top-hero-lede">
              A community-ranked list of MapleStory private servers. Vote for
              the worlds you love, once every 24 hours, and watch the podium
              shift.
            </p>
            <div className="hero-actions">
              <a href="#listings" className="btn btn-primary">
                See all worlds
                <ArrowDown size={16} aria-hidden="true" />
              </a>
              <Link to="/account" className="btn btn-ghost">
                <Plus size={16} strokeWidth={2.8} aria-hidden="true" />
                List your server
              </Link>
            </div>
            <div className="hero-chips">
              <span className="hero-chip">
                <ShieldCheck size={15} aria-hidden="true" />
                {formatNumber(servers.length)} worlds
              </span>
              <span className="hero-chip">
                <TrendingUp size={15} aria-hidden="true" />
                {formatNumber(totalVotes)} votes
              </span>
              <span className="hero-chip">
                <Timer size={15} aria-hidden="true" />1 vote per world / 24h
              </span>
              <span className="hero-chip">
                <Check size={15} aria-hidden="true" />
                Your votes: {formatNumber(myVotes)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {showPodium ? (
        <section className="podium-section" aria-label="Top three worlds">
          <div className="container">
            <div className="podium">
              {podium.map((server, index) => (
                <PodiumCard
                  key={server.id}
                  server={server}
                  rank={index + 1}
                  votedAt={votedAt[server.id]}
                  now={now}
                  cooldownMs={cooldownMs}
                  busy={votingId === server.id}
                  onVote={() => void handleVote(server)}
                />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className="list-section" id="listings">
        <div className="container">
          <div className="section-heading list-heading">
            <div>
              <span className="eyebrow">The rankings</span>
              <h2 className="section-title">
                {!hasListings
                  ? 'The list is open.'
                  : showPodium
                    ? 'Chasing the podium.'
                    : 'Search results.'}
              </h2>
            </div>
            <p className="section-lede">
              {!hasListings
                ? 'No worlds are listed yet. Add your server from your account to take the first spot.'
                : showPodium
                  ? 'Ranks 4 and below, sorted by votes. One vote per world every 24 hours.'
                  : 'Showing every match across the full list. Each world keeps its overall rank by votes.'}
            </p>
          </div>

          <div className="list-controls">
            <div className="toolbar-row">
              <div className="search-box">
                <Search className="search-icon" size={18} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search servers, versions, tags…"
                  aria-label="Search servers"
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
                  aria-label="Sort servers"
                >
                  <option value="rank">Ranked by votes</option>
                  <option value="newest">Newest first</option>
                  <option value="name">Name A–Z</option>
                </select>
                <ChevronDown size={15} aria-hidden="true" />
              </div>
            </div>

            <div className="era-row">
              <div
                className="category-pills"
                role="group"
                aria-label="Filter servers by era"
              >
                <button
                  type="button"
                  className={`pill${era === 'all' ? ' active' : ''}`}
                  onClick={() => setEra('all')}
                  aria-pressed={era === 'all'}
                >
                  All worlds
                  <span className="pill-count">{eraCounts.all}</span>
                </button>
                {SERVER_ERAS.map((value) => (
                  <button
                    type="button"
                    key={value}
                    className={`pill${era === value ? ' active' : ''}`}
                    onClick={() => setEra(value)}
                    aria-pressed={era === value}
                    title={ERA_LABEL[value]}
                  >
                    {ERA_SHORT[value]}
                    <span className="pill-count">{eraCounts[value]}</span>
                  </button>
                ))}
              </div>
              {hasControls ? (
                <button
                  type="button"
                  className="text-btn"
                  onClick={resetControls}
                >
                  Reset
                </button>
              ) : null}
            </div>
          </div>

          {loading && !data ? (
            <div className="table-state" role="status">
              <Loader2 size={20} className="spin" aria-hidden="true" />
              <p>Loading the top list…</p>
            </div>
          ) : error && !data ? (
            <div className="table-state table-state-error" role="alert">
              <h3>Could not load the top list.</h3>
              <p>{error}</p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void loadToplist()}
              >
                Try again
              </button>
            </div>
          ) : !hasListings ? (
            <div className="empty-state">
              <h3>No worlds on the top list yet.</h3>
              <p>
                Be the first to list a server. Confirmed accounts can add one in
                a few minutes.
              </p>
              <Link to="/account" className="btn btn-ghost btn-sm">
                List your server
              </Link>
            </div>
          ) : displayed.length === 0 ? (
            <div className="empty-state">
              <h3>No worlds match that search.</h3>
              <p>Try a different name, version or era.</p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={resetControls}
              >
                Reset search
              </button>
            </div>
          ) : (
            <div
              className="server-table-wrap"
              role="table"
              aria-label="Server rankings"
            >
              <div className="server-table-head" role="row">
                <span role="columnheader">#</span>
                <span role="columnheader">Server</span>
                <span role="columnheader">Version</span>
                <span role="columnheader">Rates</span>
                <span role="columnheader">Online</span>
                <span role="columnheader">Votes</span>
                <span role="columnheader">
                  <span className="sr-only">Actions</span>
                </span>
              </div>

              {displayed.map((server) => {
                const rank = rankMap[server.id] ?? 0;
                const onlineTitle = server.onlineNote
                  ? `Public snapshot: ${server.onlineNote}`
                  : 'No public player snapshot available';
                const initial =
                  server.name.trim().charAt(0).toUpperCase() || '?';
                const visitHref = `/api/go/${encodeURIComponent(server.id)}`;

                return (
                  <div className="server-row" role="row" key={server.id}>
                    <div className="rank-cell" role="cell">
                      <span className={`rank-number${rank <= 3 ? ' top' : ''}`}>
                        #{rank}
                      </span>
                    </div>

                    <div className="server-main" role="cell">
                      <div
                        className={`server-avatar cover-${server.cover}`}
                        aria-hidden="true"
                      >
                        {initial}
                      </div>
                      <div className="server-main-copy">
                        <div className="server-name-line">
                          <h3>{server.name}</h3>
                        </div>

                        <p className="server-desc">{server.description}</p>

                        <div className="server-tags">
                          {server.tags.slice(0, 3).map((tag) => (
                            <span className="server-tag" key={tag}>
                              {tag}
                            </span>
                          ))}
                          {server.since ? (
                            <span className="since">Since {server.since}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="server-facts" role="presentation">
                      <div
                        className="fact fact-version"
                        data-label="Version"
                        role="cell"
                      >
                        <span className="version-chip">{server.version}</span>
                      </div>
                      <div
                        className="fact fact-rates"
                        data-label="Rates"
                        role="cell"
                      >
                        {server.rates ?? 'See site'}
                      </div>
                      <div
                        className="fact fact-online"
                        data-label="Online"
                        title={onlineTitle}
                        role="cell"
                      >
                        <span className="online-number">
                          {formatOnline(server.online)}
                        </span>
                      </div>
                    </div>

                    <div className="cell-votes" role="cell">
                      <strong>{formatCompact(server.votes)}</strong>
                      <span>votes</span>
                    </div>

                    <div className="cell-action" role="cell">
                      <VoteButton
                        compact
                        serverName={server.name}
                        votedAt={votedAt[server.id]}
                        now={now}
                        cooldownMs={cooldownMs}
                        busy={votingId === server.id}
                        onVote={() => void handleVote(server)}
                      />
                      <a
                        className="row-site-link"
                        href={visitHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Visit ${server.name}`}
                        aria-label={`Visit ${server.name} website`}
                      >
                        <ExternalLink size={15} aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="list-footnote">
            <Info size={14} aria-hidden="true" />
            <span>
              Votes are counted on the server. New listings start at 0 votes.
              Player counts are public snapshots (hover a count for its source
              and date), not live numbers. Listings are added by confirmed
              accounts, and staff can remove abusive entries.
            </span>
          </p>
        </div>
      </section>

      {toast
        ? createPortal(
            <div
              className="toast"
              role="status"
              aria-live="polite"
              key={toast.id}
            >
              <Check size={16} strokeWidth={2.6} aria-hidden="true" />
              <span>{toast.text}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
