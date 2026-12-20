import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, Loader2, X } from 'lucide-react';
import { useAccount } from '../../context/AccountContext';
import { PROJECTS } from '../../data/projects';
import { LAUNCH_STEPS, RESOURCES } from '../../data/resources';
import { api, ApiError, isAbortError } from '../../lib/api';
import type { Project, Resource } from '../../types';

const RESOURCES_BY_ID = new Map(
  RESOURCES.map((resource) => [resource.id, resource]),
);

interface AccountStackProps {
  onNotify: (text: string) => void;
  onAuthFailure: (err: unknown) => Promise<boolean>;
}

export function AccountStack({ onNotify, onAuthFailure }: AccountStackProps) {
  const { saved, progress, removeItem, setStep, clearStep, loading, ready } =
    useAccount();
  const blocked = loading || !ready;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [discoveredProjects, setDiscoveredProjects] = useState<Project[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getProjects({ signal: controller.signal })
      .then((result) => setDiscoveredProjects(result.projects))
      .catch((err: unknown) => {
        if (!isAbortError(err)) setDiscoveredProjects([]);
      });
    return () => controller.abort();
  }, []);

  const projectsByRepo = useMemo(() => {
    const map = new Map<string, Project>();
    for (const project of PROJECTS) map.set(project.repo, project);
    for (const project of discoveredProjects) {
      if (!map.has(project.repo)) map.set(project.repo, project);
    }
    return map;
  }, [discoveredProjects]);

  const savedProjects = saved.projects
    .map((repo) => projectsByRepo.get(repo))
    .filter((project): project is Project => Boolean(project));
  const savedResources = saved.resources
    .map((id) => RESOURCES_BY_ID.get(id))
    .filter((resource): resource is Resource => Boolean(resource));

  const doneCount = LAUNCH_STEPS.filter((step) =>
    progress.includes(step.id),
  ).length;
  const percent = Math.round((doneCount / LAUNCH_STEPS.length) * 100);

  async function runAction(
    key: string,
    action: () => Promise<void>,
    successText?: string,
  ) {
    if (busyKey || blocked) return;
    setBusyKey(key);
    setError(null);
    try {
      await action();
      if (successText) onNotify(successText);
    } catch (err) {
      if (!(await onAuthFailure(err))) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Could not update My Stack. Try again.',
        );
      }
    } finally {
      setBusyKey(null);
    }
  }

  function removeSaved(
    kind: 'project' | 'resource',
    id: string,
    title: string,
  ) {
    const key = `remove-${kind}-${id}`;
    if (busyKey || blocked) return;
    void runAction(
      key,
      () => removeItem(kind, id),
      `${title} removed from My Stack.`,
    );
  }

  function toggleStep(stepId: string, title: string, done: boolean) {
    const key = `step-${stepId}`;
    if (busyKey || blocked) return;
    void runAction(
      key,
      () => (done ? clearStep(stepId) : setStep(stepId)),
      `${title} marked as ${done ? 'not done' : 'done'}.`,
    );
  }

  return (
    <section
      className="owner-section stack-section"
      aria-labelledby="stack-title"
    >
      <div className="owner-section-head">
        <div>
          <span className="eyebrow">My Stack</span>
          <h2 id="stack-title" className="section-title">
            Saved for later.
          </h2>
        </div>
        <p className="section-lede">
          Projects, resources and launch steps you want to come back to.
        </p>
      </div>

      {error ? (
        <p className="form-alert" role="alert">
          {error}
        </p>
      ) : null}

      <div className="stack-panels">
        <article className="stack-panel" aria-labelledby="stack-projects-title">
          <header className="stack-panel-head">
            <div className="stack-panel-title">
              <h3 id="stack-projects-title">Saved projects</h3>
              <span className="stack-count">{savedProjects.length}</span>
            </div>
          </header>
          {savedProjects.length === 0 ? (
            <div className="stack-empty">
              <p>No saved projects yet.</p>
              <Link to="/" className="text-btn">
                Browse projects
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <ul className="stack-list">
              {savedProjects.map((project) => {
                const key = `remove-project-${project.repo}`;
                const busy = busyKey === key;
                return (
                  <li className="stack-item" key={project.repo}>
                    <div className="stack-item-copy">
                      <a
                        className="stack-item-title"
                        href={`https://github.com/${project.repo}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {project.name}
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </a>
                      <span className="stack-item-meta">
                        {project.repo} · {project.category}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="stack-remove"
                      onClick={() =>
                        removeSaved('project', project.repo, project.name)
                      }
                      aria-label={`Remove ${project.name} from My Stack`}
                      aria-disabled={busyKey || blocked ? 'true' : undefined}
                      aria-busy={busy ? 'true' : undefined}
                    >
                      {busy ? (
                        <Loader2
                          size={13}
                          className="spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <X size={13} aria-hidden="true" />
                      )}
                      {busy ? 'Removing…' : 'Remove'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        <article
          className="stack-panel"
          aria-labelledby="stack-resources-title"
        >
          <header className="stack-panel-head">
            <div className="stack-panel-title">
              <h3 id="stack-resources-title">Saved resources</h3>
              <span className="stack-count">{savedResources.length}</span>
            </div>
          </header>
          {savedResources.length === 0 ? (
            <div className="stack-empty">
              <p>No saved resources yet.</p>
              <Link to="/resources" className="text-btn">
                Browse resources
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <ul className="stack-list">
              {savedResources.map((resource) => {
                const key = `remove-resource-${resource.id}`;
                const busy = busyKey === key;
                return (
                  <li className="stack-item" key={resource.id}>
                    <div className="stack-item-copy">
                      <a
                        className="stack-item-title"
                        href={resource.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {resource.title}
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </a>
                      <span className="stack-item-meta">
                        {resource.provider} · {resource.category}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="stack-remove"
                      onClick={() =>
                        removeSaved('resource', resource.id, resource.title)
                      }
                      aria-label={`Remove ${resource.title} from My Stack`}
                      aria-disabled={busyKey || blocked ? 'true' : undefined}
                      aria-busy={busy ? 'true' : undefined}
                    >
                      {busy ? (
                        <Loader2
                          size={13}
                          className="spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <X size={13} aria-hidden="true" />
                      )}
                      {busy ? 'Removing…' : 'Remove'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        <article
          className="stack-panel stack-panel-progress"
          aria-labelledby="stack-progress-title"
        >
          <header className="stack-panel-head">
            <div>
              <h3 id="stack-progress-title">Launch progress</h3>
              <p className="stack-progress-meta">
                {doneCount} of {LAUNCH_STEPS.length} steps complete
              </p>
            </div>
            <Link to="/resources" className="text-btn">
              Open launch path
              <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </header>

          <div
            className="stack-progress-track"
            role="progressbar"
            aria-label="Launch progress"
            aria-valuemin={0}
            aria-valuemax={LAUNCH_STEPS.length}
            aria-valuenow={doneCount}
          >
            <span style={{ width: `${percent}%` }} />
          </div>

          <ul className="stack-steps">
            {LAUNCH_STEPS.map((step, index) => {
              const done = progress.includes(step.id);
              const key = `step-${step.id}`;
              const busy = busyKey === key;
              return (
                <li
                  className={`stack-step${done ? ' done' : ''}`}
                  key={step.id}
                >
                  <button
                    type="button"
                    className={`stack-check${done ? ' done' : ''}`}
                    onClick={() => toggleStep(step.id, step.title, done)}
                    aria-pressed={done}
                    aria-label={`${done ? 'Mark as not done' : 'Mark as done'}: ${step.title}`}
                    aria-disabled={busyKey || loading ? 'true' : undefined}
                    aria-busy={busy ? 'true' : undefined}
                  >
                    {busy ? (
                      <Loader2 size={14} className="spin" aria-hidden="true" />
                    ) : done ? (
                      <Check size={14} strokeWidth={3} aria-hidden="true" />
                    ) : null}
                  </button>
                  <div className="stack-step-copy">
                    <span className="stack-step-num">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <Link
                      to={`/resources#step-${step.id}`}
                      className="stack-step-link"
                    >
                      {step.title}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </article>
      </div>
    </section>
  );
}
