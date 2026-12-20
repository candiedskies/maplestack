import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ExternalLink,
  X,
} from 'lucide-react';
import { CATEGORY_KEY, STATUS_LABEL } from '../data/projects';
import {
  formatDate,
  formatLicense,
  formatNumber,
  formatRelative,
  getProjectStatus,
  statusHint,
  toHttpUrl,
} from '../lib/format';
import type { Project } from '../types';
import { BookmarkButton } from './BookmarkButton';
import { Modal } from './Modal';

interface ProjectModalProps {
  project: Project | null;
  syncedAt: string;
  onClose: () => void;
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </div>
  );
}

export function ProjectModal({
  project,
  syncedAt,
  onClose,
}: ProjectModalProps) {
  if (!project) return null;

  const { stats } = project;
  const status = getProjectStatus(stats, syncedAt);
  const categoryKey = CATEGORY_KEY[project.category];
  const repoUrl = `https://github.com/${project.repo}`;
  const homepageUrl = toHttpUrl(stats.homepage);

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy="project-modal-title"
      panelClassName="project-modal"
    >
      <button
        type="button"
        className="modal-close"
        onClick={onClose}
        aria-label="Close project details"
      >
        <X size={20} aria-hidden="true" />
      </button>

      <header className="project-modal-head">
        <div className="modal-chips">
          <span className={`cat-chip cat-${categoryKey}`}>
            {project.category}
          </span>
          <span
            className={`status-pill status-${status}`}
            title={statusHint(status)}
          >
            <i className="status-dot" aria-hidden="true" />
            {STATUS_LABEL[status]}
          </span>
          {!stats.license ? (
            <span
              className="project-badge project-badge-license"
              title="GitHub did not find a license for this repository"
            >
              <AlertCircle size={12} aria-hidden="true" />
              No license
            </span>
          ) : null}
        </div>
        <h2 id="project-modal-title">{project.name}</h2>
        <p className="project-modal-repo">
          {project.repo} <span aria-hidden="true">·</span> {project.version}
        </p>
        <p className="project-modal-summary">{project.summary}</p>
      </header>

      <div className="project-modal-body">
        <div className="stat-grid">
          <Stat label="Stars" value={formatNumber(stats.stars)} />
          <Stat label="Forks" value={formatNumber(stats.forks)} />
          <Stat label="Open issues" value={formatNumber(stats.issues)} />
          <Stat label="Language" value={stats.language} />
          <Stat label="License" value={formatLicense(stats.license)} />
          <Stat label="Version" value={project.version} />
          <Stat label="First commit" value={formatDate(stats.createdAt)} />
          <Stat
            label="Last push"
            value={formatDate(stats.pushedAt)}
            hint={`${formatRelative(stats.pushedAt, syncedAt)} at sync`}
          />
        </div>

        <section className="modal-section">
          <h3>Why it matters</h3>
          <p>{project.why}</p>
        </section>

        <section className="modal-section">
          <h3>Good for</h3>
          <ul className="goodfor-list">
            {project.goodFor.map((item) => (
              <li key={item}>
                <Check size={15} strokeWidth={2.6} aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </section>

        <div className="modal-actions">
          <BookmarkButton
            kind="project"
            id={project.repo}
            label={project.name}
            showLabel
          />
          <a
            className="btn btn-primary"
            href={repoUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open on GitHub
            <ArrowUpRight size={17} aria-hidden="true" />
          </a>
          {homepageUrl ? (
            <a
              className="btn btn-ghost"
              href={homepageUrl}
              target="_blank"
              rel="noreferrer"
            >
              Project link
              <ExternalLink size={15} aria-hidden="true" />
            </a>
          ) : null}
        </div>

        <p className="modal-footnote">
          Stats come from GitHub, synced {formatDate(syncedAt)}. Activity labels
          are relative to that sync time. This page links to source only and
          hosts no game data.
        </p>
      </div>
    </Modal>
  );
}
