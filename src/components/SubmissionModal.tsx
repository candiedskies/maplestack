import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, Send, X } from 'lucide-react';
import { PROJECT_CATEGORIES } from '../data/projects';
import { RESOURCE_CATEGORIES } from '../data/resources';
import { ApiError } from '../lib/api';
import { normalizeGitHubRepo, normalizeResourceUrl } from '../lib/submissions';
import type {
  ProjectCategory,
  ResourceCategory,
  SubmissionDraft,
  SubmissionKind,
} from '../types';
import { Modal } from './Modal';

interface FormState {
  name: string;
  repo: string;
  title: string;
  url: string;
  category: string;
  summary: string;
  description: string;
  notes: string;
}

type FormErrors = Partial<Record<keyof FormState, string>>;

function emptyForm(kind: SubmissionKind): FormState {
  return {
    name: '',
    repo: '',
    title: '',
    url: '',
    category:
      kind === 'project'
        ? (PROJECT_CATEGORIES[0] ?? '')
        : (RESOURCE_CATEGORIES[0] ?? ''),
    summary: '',
    description: '',
    notes: '',
  };
}

function validateForm(
  kind: SubmissionKind,
  form: FormState,
): { errors: FormErrors; draft: SubmissionDraft } {
  const errors: FormErrors = {};
  const notes = form.notes.trim();
  if (notes.length > 500) errors.notes = 'Keep notes under 500 characters.';

  if (kind === 'project') {
    const name = form.name.trim();
    if (name.length < 2) errors.name = 'Use at least 2 characters.';
    else if (name.length > 80) {
      errors.name = 'Keep the project name under 80 characters.';
    }

    const repo = normalizeGitHubRepo(form.repo);
    if (!form.repo.trim()) {
      errors.repo = 'Add a GitHub repository as owner/name or a GitHub URL.';
    } else if (!repo) {
      errors.repo = 'Enter a GitHub repository as owner/name or a GitHub URL.';
    }

    const category = form.category as ProjectCategory;
    if (!PROJECT_CATEGORIES.includes(category)) {
      errors.category = 'Choose a project category.';
    }

    const summary = form.summary.trim();
    if (summary.length < 20) {
      errors.summary = 'Write at least 20 characters for the summary.';
    } else if (summary.length > 240) {
      errors.summary = 'Keep the summary under 240 characters.';
    }

    return {
      errors,
      draft: {
        kind: 'project',
        name,
        repo: repo?.repo ?? form.repo.trim(),
        category,
        summary,
        ...(notes ? { notes } : {}),
      },
    };
  }

  const title = form.title.trim();
  if (title.length < 2) errors.title = 'Use at least 2 characters.';
  else if (title.length > 120) {
    errors.title = 'Keep the title under 120 characters.';
  }

  const url = normalizeResourceUrl(form.url);
  if (!form.url.trim()) {
    errors.url = 'Add a web address, like https://example.com.';
  } else if (!url) {
    errors.url = 'Enter a web address, like https://example.com.';
  }

  const category = form.category as ResourceCategory;
  if (!RESOURCE_CATEGORIES.includes(category)) {
    errors.category = 'Choose a resource category.';
  }

  const description = form.description.trim();
  if (description.length < 20) {
    errors.description = 'Write at least 20 characters for the description.';
  } else if (description.length > 240) {
    errors.description = 'Keep the description under 240 characters.';
  }

  return {
    errors,
    draft: {
      kind: 'resource',
      title,
      url: url?.url ?? form.url.trim(),
      category,
      description,
      ...(notes ? { notes } : {}),
    },
  };
}

interface SubmissionModalProps {
  open: boolean;
  kind: SubmissionKind;
  onClose: () => void;
  onSubmit: (draft: SubmissionDraft) => Promise<void>;
}

export function SubmissionModal({
  open,
  kind,
  onClose,
  onSubmit,
}: SubmissionModalProps) {
  const project = kind === 'project';
  const [form, setForm] = useState<FormState>(() => emptyForm(kind));
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(emptyForm(kind));
      setErrors({});
      setSubmitting(false);
      setServerError(null);
    }
  }, [open, kind]);

  function setField<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
    if (serverError) setServerError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const result = validateForm(kind, form);
    const errorKeys = Object.keys(result.errors) as (keyof FormState)[];

    if (errorKeys.length > 0) {
      setErrors(result.errors);
      const target = document.getElementById(`submission-${errorKeys[0]}`);
      if (target instanceof HTMLElement) target.focus();
      return;
    }

    setSubmitting(true);
    setServerError(null);
    try {
      await onSubmit(result.draft);
    } catch (error) {
      setServerError(
        error instanceof ApiError
          ? error.message
          : 'Could not send your suggestion. Try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const categoryOptions = project ? PROJECT_CATEGORIES : RESOURCE_CATEGORIES;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      labelledBy="submission-modal-title"
      panelClassName="submit-modal"
    >
      <button
        type="button"
        className="modal-close"
        onClick={() => {
          if (!submitting) onClose();
        }}
        aria-disabled={submitting ? 'true' : undefined}
        aria-label="Close suggestion form"
      >
        <X size={20} aria-hidden="true" />
      </button>

      <header className="submit-head">
        <div className="modal-chips">
          <span className={`cat-chip ${project ? 'cat-server' : 'cat-client'}`}>
            {project ? 'Project suggestion' : 'Resource suggestion'}
          </span>
        </div>
        <h2 id="submission-modal-title">
          {project ? 'Suggest a project' : 'Suggest a resource'}
        </h2>
        <p>
          {project
            ? 'Send an open MapleStory project for staff to review. Approved entries are added in the next site update.'
            : 'Send a guide, tool or community link for staff to review. Approved entries are added in the next site update.'}
        </p>
      </header>

      <form className="submit-form" onSubmit={handleSubmit} noValidate>
        {serverError ? (
          <p className="form-alert" role="alert">
            {serverError}
          </p>
        ) : null}

        <div className="form-grid">
          {project ? (
            <>
              <div className="field">
                <label htmlFor="submission-name">
                  Project name <span className="req">*</span>
                </label>
                <input
                  id="submission-name"
                  type="text"
                  value={form.name}
                  onChange={(event) => setField('name', event.target.value)}
                  placeholder="e.g. Maple Tool"
                  autoComplete="off"
                  maxLength={80}
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={
                    errors.name ? 'submission-name-error' : undefined
                  }
                />
                {errors.name ? (
                  <span className="field-error" id="submission-name-error">
                    {errors.name}
                  </span>
                ) : null}
              </div>

              <div className="field">
                <label htmlFor="submission-repo">
                  GitHub repository <span className="req">*</span>
                </label>
                <input
                  id="submission-repo"
                  type="text"
                  value={form.repo}
                  onChange={(event) => setField('repo', event.target.value)}
                  placeholder="owner/name or https://github.com/owner/name"
                  autoComplete="off"
                  maxLength={300}
                  aria-invalid={Boolean(errors.repo)}
                  aria-describedby={
                    errors.repo
                      ? 'submission-repo-error'
                      : 'submission-repo-hint'
                  }
                />
                {errors.repo ? (
                  <span className="field-error" id="submission-repo-error">
                    {errors.repo}
                  </span>
                ) : (
                  <span className="field-hint" id="submission-repo-hint">
                    Use owner/name or a full GitHub URL.
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="submission-title">
                  Resource title <span className="req">*</span>
                </label>
                <input
                  id="submission-title"
                  type="text"
                  value={form.title}
                  onChange={(event) => setField('title', event.target.value)}
                  placeholder="e.g. Maple setup guide"
                  autoComplete="off"
                  maxLength={120}
                  aria-invalid={Boolean(errors.title)}
                  aria-describedby={
                    errors.title ? 'submission-title-error' : undefined
                  }
                />
                {errors.title ? (
                  <span className="field-error" id="submission-title-error">
                    {errors.title}
                  </span>
                ) : null}
              </div>

              <div className="field">
                <label htmlFor="submission-url">
                  Web address <span className="req">*</span>
                </label>
                <input
                  id="submission-url"
                  type="text"
                  inputMode="url"
                  value={form.url}
                  onChange={(event) => setField('url', event.target.value)}
                  placeholder="https://example.com/guide"
                  autoComplete="url"
                  maxLength={500}
                  aria-invalid={Boolean(errors.url)}
                  aria-describedby={
                    errors.url ? 'submission-url-error' : undefined
                  }
                />
                {errors.url ? (
                  <span className="field-error" id="submission-url-error">
                    {errors.url}
                  </span>
                ) : null}
              </div>
            </>
          )}

          <div className="field">
            <label htmlFor="submission-category">
              Category <span className="req">*</span>
            </label>
            <div className="select-wrap">
              <select
                id="submission-category"
                value={form.category}
                onChange={(event) => setField('category', event.target.value)}
                aria-invalid={Boolean(errors.category)}
                aria-describedby={
                  errors.category ? 'submission-category-error' : undefined
                }
              >
                {categoryOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </div>
            {errors.category ? (
              <span className="field-error" id="submission-category-error">
                {errors.category}
              </span>
            ) : null}
          </div>

          {project ? (
            <div className="field full">
              <label htmlFor="submission-summary">
                Short summary <span className="req">*</span>
              </label>
              <textarea
                id="submission-summary"
                rows={3}
                value={form.summary}
                onChange={(event) => setField('summary', event.target.value)}
                placeholder="What does this project do, and why is it useful?"
                maxLength={240}
                aria-invalid={Boolean(errors.summary)}
                aria-describedby={
                  errors.summary
                    ? 'submission-summary-error'
                    : 'submission-summary-hint'
                }
              />
              <div className="field-meta">
                <span className="field-hint" id="submission-summary-hint">
                  20–240 characters.
                </span>
                <span className="field-count">{form.summary.length}/240</span>
              </div>
              {errors.summary ? (
                <span className="field-error" id="submission-summary-error">
                  {errors.summary}
                </span>
              ) : null}
            </div>
          ) : (
            <div className="field full">
              <label htmlFor="submission-description">
                Short description <span className="req">*</span>
              </label>
              <textarea
                id="submission-description"
                rows={3}
                value={form.description}
                onChange={(event) =>
                  setField('description', event.target.value)
                }
                placeholder="What does this resource help with?"
                maxLength={240}
                aria-invalid={Boolean(errors.description)}
                aria-describedby={
                  errors.description
                    ? 'submission-description-error'
                    : 'submission-description-hint'
                }
              />
              <div className="field-meta">
                <span className="field-hint" id="submission-description-hint">
                  20–240 characters.
                </span>
                <span className="field-count">
                  {form.description.length}/240
                </span>
              </div>
              {errors.description ? (
                <span className="field-error" id="submission-description-error">
                  {errors.description}
                </span>
              ) : null}
            </div>
          )}

          <div className="field full">
            <label htmlFor="submission-notes">
              Notes for staff <span className="optional">optional</span>
            </label>
            <textarea
              id="submission-notes"
              rows={2}
              value={form.notes}
              onChange={(event) => setField('notes', event.target.value)}
              placeholder="Anything staff should know before review?"
              maxLength={500}
              aria-invalid={Boolean(errors.notes)}
              aria-describedby={
                errors.notes
                  ? 'submission-notes-error'
                  : 'submission-notes-hint'
              }
            />
            <div className="field-meta">
              <span className="field-hint" id="submission-notes-hint">
                Up to 500 characters.
              </span>
              <span className="field-count">{form.notes.length}/500</span>
            </div>
            {errors.notes ? (
              <span className="field-error" id="submission-notes-error">
                {errors.notes}
              </span>
            ) : null}
          </div>
        </div>

        <div className="submit-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (!submitting) onClose();
            }}
            aria-disabled={submitting ? 'true' : undefined}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            aria-disabled={submitting ? 'true' : undefined}
            aria-busy={submitting ? 'true' : undefined}
          >
            <Send size={16} strokeWidth={2.8} aria-hidden="true" />
            {submitting ? 'Sending…' : 'Send suggestion'}
          </button>
        </div>

        <p className="form-footnote">
          Staff review every suggestion. Approved entries are added in the next
          site update.
        </p>
      </form>
    </Modal>
  );
}
