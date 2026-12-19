import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Binary,
  BookOpen,
  Check,
  Compass,
  Loader2,
  MessagesSquare,
  MonitorSmartphone,
  Plus,
  RotateCcw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { BookmarkButton } from '../components/BookmarkButton';
import { PixelLeaf } from '../components/Logo';
import { SubmissionModal } from '../components/SubmissionModal';
import { useAccount } from '../context/AccountContext';
import {
  LAUNCH_STEPS,
  RESOURCES,
  RESOURCE_CATEGORIES,
  RESOURCE_CATEGORY_KEY,
} from '../data/resources';
import { api, ApiError } from '../lib/api';
import { usePageMeta } from '../lib/seo';
import type { ResourceCategory, SubmissionDraft } from '../types';

type ResourceFilter = 'All' | 'Saved' | ResourceCategory;

const CATEGORY_ICONS: Record<ResourceCategory, LucideIcon> = {
  'Start here': Compass,
  'WZ & data': Binary,
  'Client dev': MonitorSmartphone,
  'Server dev': Server,
  Communities: MessagesSquare,
  Reference: BookOpen,
};

export function ResourcesPage() {
  usePageMeta({
    title: 'Resources & launch guide — MapleStack',
    description:
      'Guides, tools and communities for building a MapleStory world, plus a five-step launch path. Every link points to source code or public docs.',
    path: '/resources',
  });
  const {
    user,
    saved,
    progress: doneSteps,
    setStep,
    clearStep,
    loading: accountLoading,
    ready: accountReady,
    refresh,
  } = useAccount();
  const [category, setCategory] = useState<ResourceFilter>('All');
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [submissionOpen, setSubmissionOpen] = useState(false);
  const [submissionNotice, setSubmissionNotice] = useState<string | null>(
    null,
  );

  const doneCount = LAUNCH_STEPS.filter((step) =>
    doneSteps.includes(step.id),
  ).length;
  const progress = Math.round((doneCount / LAUNCH_STEPS.length) * 100);
  const busy =
    accountLoading || !accountReady || busyStep !== null || resetting;

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const resource of RESOURCES) {
      counts[resource.category] = (counts[resource.category] ?? 0) + 1;
    }
    return counts;
  }, []);

  const savedResources = useMemo(
    () => RESOURCES.filter((resource) => saved.resources.includes(resource.id)),
    [saved.resources],
  );

  const filteredResources =
    category === 'All'
      ? RESOURCES
      : category === 'Saved'
        ? savedResources
        : RESOURCES.filter((resource) => resource.category === category);

  async function toggleStep(id: string) {
    if (busy) return;
    setBusyStep(id);
    setStepError(null);
    try {
      if (doneSteps.includes(id)) {
        await clearStep(id);
      } else {
        await setStep(id);
      }
    } catch (err) {
      setStepError(
        err instanceof ApiError
          ? err.message
          : 'Could not update launch progress. Try again.',
      );
    } finally {
      setBusyStep(null);
    }
  }

  async function resetSteps() {
    if (busy || doneCount === 0) return;
    setResetting(true);
    setStepError(null);
    try {
      for (const step of LAUNCH_STEPS) {
        if (doneSteps.includes(step.id)) {
          await clearStep(step.id);
        }
      }
    } catch (err) {
      setStepError(
        err instanceof ApiError
          ? err.message
          : 'Could not reset launch progress. Try again.',
      );
    } finally {
      setResetting(false);
    }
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
    setSubmissionNotice('Resource suggestion sent for staff review.');
    void refresh().catch(() => undefined);
  }

  return (
    <div className="page resources-page">
      <section className="resources-hero">
        <div className="container resources-hero-grid">
          <div>
            <span className="eyebrow-pill">
              <ShieldCheck size={14} aria-hidden="true" />
              Links, not files
            </span>
            <h1>
              The <span className="highlight">field kit.</span>
            </h1>
            <p className="resources-hero-lede">
              Guides, tools and good company for building your own Maple
              world. Every link points to source code or public docs — never
              game files.
            </p>
            <div className="hero-chips">
              <span className="hero-chip">
                <Check size={15} aria-hidden="true" />
                {RESOURCES.length} hand-checked resources
              </span>
              <span className="hero-chip">
                <Check size={15} aria-hidden="true" />
                {LAUNCH_STEPS.length}-step launch path
              </span>
            </div>
          </div>

          <div className="hero-art resources-art">
            <img
              src="/images/hero-library.jpg"
              width={1248}
              height={832}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              alt="Pixel art tree-stump workshop with bookshelves, rolled maps, potions and a small computer"
            />
          </div>
        </div>
      </section>

      <section className="resources-section">
        <div className="container">
          <div className="resources-layout">
            <aside className="path-panel" aria-labelledby="launch-path-title">
              <span className="path-eyebrow">Quest log</span>
              <h2 id="launch-path-title">From clone to community.</h2>
              <p className="path-intro">
                Five steps to launch your world.{' '}
                {accountLoading
                  ? 'Loading your saved progress…'
                  : !accountReady
                    ? 'Saved progress could not load. Try again from the Account page.'
                    : user
                      ? 'Progress is saved to your account.'
                      : 'Progress is saved in this browser. Sign in to sync it.'}
              </p>

              <div
                className="path-progress"
                role="group"
                aria-label={`${doneCount} of ${LAUNCH_STEPS.length} launch steps complete`}
              >
                <div className="path-progress-row">
                  <span>
                    {doneCount} of {LAUNCH_STEPS.length} done
                  </span>
                  <strong>{progress}%</strong>
                </div>
                <div className="path-progress-track" aria-hidden="true">
                  <span style={{ width: `${progress}%` }} />
                </div>
              </div>

              <ol className="path-steps">
                {LAUNCH_STEPS.map((step, index) => {
                  const done = doneSteps.includes(step.id);
                  return (
                    <li
                      id={`step-${step.id}`}
                      className={`path-step${done ? ' done' : ''}`}
                      key={step.id}
                    >
                      <button
                        type="button"
                        className={`step-check${done ? ' done' : ''}`}
                        onClick={() => void toggleStep(step.id)}
                        aria-pressed={done}
                        aria-label={`${done ? 'Mark as not done' : 'Mark as done'}: ${step.title}`}
                        aria-disabled={busy ? 'true' : undefined}
                        aria-busy={busyStep === step.id ? 'true' : undefined}
                      >
                        {busyStep === step.id ? (
                          <Loader2
                            size={14}
                            className="spin"
                            aria-hidden="true"
                          />
                        ) : done ? (
                          <Check size={14} strokeWidth={3} aria-hidden="true" />
                        ) : null}
                      </button>
                      <div className="step-copy">
                        <div className="step-title-row">
                          <span className="step-num">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <h3>{step.title}</h3>
                        </div>
                        <p>{step.description}</p>
                        {step.links.length > 0 ? (
                          <div className="path-links">
                            {step.links.map((link) =>
                              link.to ? (
                                <Link
                                  key={link.label}
                                  to={link.to}
                                  className="path-link"
                                >
                                  {link.label}
                                  <ArrowUpRight
                                    size={12}
                                    aria-hidden="true"
                                  />
                                </Link>
                              ) : (
                                <a
                                  key={link.label}
                                  href={link.href}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="path-link"
                                >
                                  {link.label}
                                  <ArrowUpRight
                                    size={12}
                                    aria-hidden="true"
                                  />
                                </a>
                              ),
                            )}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>

              {stepError ? (
                <p className="path-error" role="alert">
                  {stepError}
                </p>
              ) : null}

              <button
                type="button"
                className="path-reset"
                onClick={() => void resetSteps()}
                disabled={doneCount === 0 || busy}
              >
                {resetting ? (
                  <Loader2 size={13} className="spin" aria-hidden="true" />
                ) : (
                  <RotateCcw size={13} aria-hidden="true" />
                )}
                {resetting ? 'Clearing progress…' : 'Reset progress'}
              </button>
            </aside>

            <div className="resources-main">
              <div className="resources-head">
                <div>
                  <span className="eyebrow">The library</span>
                  <h2 className="section-title">Pick your next rabbit hole.</h2>
                </div>
                <div className="resources-head-side">
                  <p className="resources-count" aria-live="polite">
                    Showing {filteredResources.length} of {RESOURCES.length}
                  </p>
                  {user ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSubmissionOpen(true)}
                    >
                      <Plus size={15} aria-hidden="true" />
                      Suggest a resource
                    </button>
                  ) : (
                    <Link to="/account" className="btn btn-ghost btn-sm">
                      <Plus size={15} aria-hidden="true" />
                      Sign in to suggest a resource
                    </Link>
                  )}
                </div>
              </div>

              {submissionNotice ? (
                <p className="form-notice submission-notice" role="status">
                  {submissionNotice}
                </p>
              ) : null}

              <div
                className="resource-filters"
                role="group"
                aria-label="Filter resources by category"
              >
                <button
                  type="button"
                  className={`pill${category === 'All' ? ' active' : ''}`}
                  onClick={() => setCategory('All')}
                  aria-pressed={category === 'All'}
                >
                  All
                  <span className="pill-count">{RESOURCES.length}</span>
                </button>
                <button
                  type="button"
                  className={`pill${category === 'Saved' ? ' active' : ''}`}
                  onClick={() => setCategory('Saved')}
                  aria-pressed={category === 'Saved'}
                >
                  Saved
                  <span className="pill-count">{savedResources.length}</span>
                </button>
                {RESOURCE_CATEGORIES.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={`pill${category === item ? ' active' : ''}`}
                    onClick={() => setCategory(item)}
                    aria-pressed={category === item}
                  >
                    {item}
                    <span className="pill-count">{categoryCounts[item] ?? 0}</span>
                  </button>
                ))}
              </div>

              {filteredResources.length === 0 ? (
                <div className="empty-state resources-empty">
                  <PixelLeaf cell={7} variant="forest" />
                  <h3>No saved resources yet.</h3>
                  <p>
                    Use the bookmark button on a resource card to save it here
                    and in My Stack.
                  </p>
                  <Link
                    to="/resources"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setCategory('All')}
                  >
                    Browse all resources
                  </Link>
                </div>
              ) : (
                <div className="resource-grid">
                  {filteredResources.map((resource) => {
                    const categoryKey =
                      RESOURCE_CATEGORY_KEY[resource.category];
                    const Icon = CATEGORY_ICONS[resource.category];
                    return (
                      <article className="resource-card" key={resource.id}>
                        <div className="resource-top">
                          <span
                            className={`resource-icon icon-${categoryKey}`}
                          >
                            <Icon size={18} aria-hidden="true" />
                          </span>
                          <div className="resource-top-actions">
                            <span className="resource-type">
                              {resource.type}
                            </span>
                            <BookmarkButton
                              kind="resource"
                              id={resource.id}
                              label={resource.title}
                            />
                          </div>
                        </div>
                        <a
                          className="resource-body"
                          href={resource.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <h3>{resource.title}</h3>
                          <div className="resource-provider">
                            {resource.provider}{' '}
                            <span aria-hidden="true">·</span>{' '}
                            {resource.category}
                          </div>
                          <p>{resource.description}</p>
                          <div className="resource-tags">
                            {resource.tags.map((tag) => (
                              <span className="tag" key={tag}>
                                {tag}
                              </span>
                            ))}
                          </div>
                          <div className="resource-open">
                            <span>Open resource</span>
                            <ArrowUpRight size={15} aria-hidden="true" />
                          </div>
                        </a>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="rules-section">
        <div className="container">
          <div className="rules-band">
            <PixelLeaf cell={6} className="rules-leaf" />
            <div className="rules-head">
              <span className="eyebrow eyebrow-light">House rules</span>
              <h2>Build boldly. Share fairly.</h2>
              <p>Three rules keep this index useful and safe for everyone.</p>
            </div>
            <div className="rules-grid">
              <div className="rule">
                <span className="rule-num">01</span>
                <h3>Links, not files.</h3>
                <p>
                  We do not host clients, WZ archives, sprites, audio or
                  extracted data. Every link goes to source code, docs or a
                  public community.
                </p>
              </div>
              <div className="rule">
                <span className="rule-num">02</span>
                <h3>Read the license.</h3>
                <p>
                  AGPL, GPL, MIT and MPL each carry different duties. Check
                  before you fork, redistribute or launch a public server.
                </p>
              </div>
              <div className="rule">
                <span className="rule-num">03</span>
                <h3>Keep it independent.</h3>
                <p>
                  MapleStory and its assets belong to Nexon. MapleStack is a
                  fan project with no affiliation, sponsorship or endorsement.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {user ? (
        <SubmissionModal
          open={submissionOpen}
          kind="resource"
          onClose={() => setSubmissionOpen(false)}
          onSubmit={handleSubmission}
        />
      ) : null}
    </div>
  );
}
