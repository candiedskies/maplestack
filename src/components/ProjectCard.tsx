import { ArrowUpRight, Clock, GitFork, Star } from 'lucide-react';
import { CATEGORY_KEY, STATUS_LABEL } from '../data/projects';
import { BookmarkButton } from './BookmarkButton';
import {
  formatDate,
  formatLicense,
  formatNumber,
  formatRelative,
  getProjectStatus,
  statusHint,
} from '../lib/format';
import type { Project } from '../types';

interface ProjectCardProps {
  project: Project;
  syncedAt: string;
  onOpen: (project: Project) => void;
}

export function ProjectCard({
  project,
  syncedAt,
  onOpen,
}: ProjectCardProps) {
  const status = getProjectStatus(project.stats, syncedAt);
  const categoryKey = CATEGORY_KEY[project.category];

  return (
    <article
      className="project-card"
      role="button"
      tabIndex={0}
      aria-label={`Open details for ${project.name}`}
      onClick={() => onOpen(project)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(project);
        }
      }}
    >
      <div className="project-top">
        <span className={`cat-chip cat-${categoryKey}`}>{project.category}</span>
        <div className="project-top-right">
          <span
            className={`status-pill status-${status}`}
            title={statusHint(status)}
          >
            <i className="status-dot" aria-hidden="true" />
            {STATUS_LABEL[status]}
          </span>
          <BookmarkButton
            kind="project"
            id={project.repo}
            label={project.name}
          />
        </div>
      </div>

      <h3 className="project-name">{project.name}</h3>
      <div className="project-owner">{project.repo}</div>
      <p className="project-summary">{project.summary}</p>

      <div className="project-tags">
        <span className="tag tag-version">{project.version}</span>
        {project.tags.slice(0, 1).map((tag) => (
          <span className="tag" key={tag}>
            {tag}
          </span>
        ))}
      </div>

      <div className="project-foot">
        <div className="project-numbers">
          <span
            className="num"
            title={`${formatNumber(project.stats.stars)} GitHub stars`}
          >
            <Star size={14} aria-hidden="true" />
            {formatNumber(project.stats.stars)}
          </span>
          <span
            className="num"
            title={`${formatNumber(project.stats.forks)} forks`}
          >
            <GitFork size={14} aria-hidden="true" />
            {formatNumber(project.stats.forks)}
          </span>
          <span
            className="num"
            title={`Last push ${formatDate(project.stats.pushedAt)} (relative to sync time)`}
          >
            <Clock size={14} aria-hidden="true" />
            {formatRelative(project.stats.pushedAt, syncedAt)}
          </span>
        </div>
        <div className="project-meta">
          <span className="lang">
            <i className="lang-dot" aria-hidden="true" />
            {project.stats.language}
          </span>
          <span className="meta-sep" aria-hidden="true">
            ·
          </span>
          <span>{formatLicense(project.stats.license)}</span>
          <span className="meta-arrow" aria-hidden="true">
            <ArrowUpRight size={15} />
          </span>
        </div>
      </div>
    </article>
  );
}
