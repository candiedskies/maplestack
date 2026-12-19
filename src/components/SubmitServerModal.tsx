import { useEffect, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import { ERA_LABEL } from '../data/servers';
import { toHttpUrl } from '../lib/format';
import { ApiError } from '../lib/api';
import type { AccountServer, ServerDraft, ServerEra } from '../types';
import { Modal } from './Modal';

interface FormState {
  name: string;
  website: string;
  version: string;
  era: ServerEra;
  rates: string;
  description: string;
  tags: string;
  confirm: boolean;
}

type FormErrors = Partial<Record<keyof FormState, string>>;

const EMPTY_FORM: FormState = {
  name: '',
  website: '',
  version: '',
  era: 'classic',
  rates: '',
  description: '',
  tags: '',
  confirm: false,
};

const ERA_ORDER: ServerEra[] = ['classic', 'postbb', 'modern'];

function validateForm(
  form: FormState,
  requireConfirm: boolean,
): {
  errors: FormErrors;
  draft: ServerDraft;
} {
  const errors: FormErrors = {};

  const name = form.name.trim();
  if (name.length < 2) errors.name = 'Use at least 2 characters.';
  else if (name.length > 40) errors.name = 'Keep the name under 40 characters.';

  const website = toHttpUrl(form.website);
  if (!form.website.trim()) {
    errors.website = 'Add the public website for your server.';
  } else if (!website) {
    errors.website = 'Enter a web address, like https://example.com.';
  }

  const version = form.version.trim();
  if (!version) errors.version = 'Add a version, like v83 or v264.';
  else if (version.length > 20) {
    errors.version = 'Keep the version under 20 characters.';
  }

  const rates = form.rates.trim();
  if (rates.length > 80) errors.rates = 'Keep rates under 80 characters.';

  const description = form.description.trim();
  if (description.length < 20) {
    errors.description = 'Write at least 20 characters.';
  } else if (description.length > 240) {
    errors.description = 'Keep the description under 240 characters.';
  }

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of form.tags.split(',')) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag.slice(0, 24));
    if (tags.length === 4) break;
  }

  if (requireConfirm && !form.confirm) {
    errors.confirm = 'Please confirm you can list this server.';
  }

  return {
    errors,
    draft: {
      name,
      website: website ?? form.website.trim(),
      version,
      era: form.era,
      rates,
      description,
      tags,
    },
  };
}

interface SubmitServerModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (draft: ServerDraft) => Promise<void>;
  editingServer?: AccountServer | null;
}

export function SubmitServerModal({
  open,
  onClose,
  onSubmit,
  editingServer = null,
}: SubmitServerModalProps) {
  const editing = editingServer !== null;
  const editingHidden = Boolean(editingServer?.hidden);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(
        editingServer
          ? {
              name: editingServer.name,
              website: editingServer.website,
              version: editingServer.version,
              era: editingServer.era,
              rates: editingServer.rates ?? '',
              description: editingServer.description,
              tags: editingServer.tags.join(', '),
              confirm: true,
            }
          : EMPTY_FORM,
      );
      setErrors({});
      setSubmitting(false);
      setServerError(null);
    }
  }, [open, editingServer]);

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
    const result = validateForm(form, !editing);
    const errorKeys = Object.keys(result.errors) as (keyof FormState)[];

    if (errorKeys.length > 0) {
      setErrors(result.errors);
      const target = document.getElementById(`server-${errorKeys[0]}`);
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
          : editing
            ? 'Could not update the listing. Try again.'
            : 'Could not add the listing. Try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      labelledBy="submit-server-title"
      panelClassName="submit-modal"
    >
      <button
        type="button"
        className="modal-close"
        onClick={() => {
          if (!submitting) onClose();
        }}
        aria-disabled={submitting ? 'true' : undefined}
        aria-label="Close server listing form"
      >
        <X size={20} aria-hidden="true" />
      </button>

      <header className="submit-head">
        <div className="modal-chips">
          <span className="cat-chip cat-client">
            {editing ? 'Edit listing' : 'Server listing'}
          </span>
        </div>
        <h2 id="submit-server-title">
          {editing ? 'Edit your listing' : 'List your server'}
        </h2>
        <p>
          {editing
            ? editingHidden
              ? 'Update this hidden listing. Changes are saved at once, but it stays hidden until staff restores it.'
              : 'Update this listing. Changes appear on the public top list at once.'
            : 'Add a world to the top list. New listings go live at once and appear on the public list.'}
        </p>
      </header>

      <form className="submit-form" onSubmit={handleSubmit} noValidate>
        {serverError ? (
          <p className="form-alert" role="alert">
            {serverError}
          </p>
        ) : null}

        <div className="form-grid">
          <div className="field">
            <label htmlFor="server-name">
              Server name <span className="req">*</span>
            </label>
            <input
              id="server-name"
              type="text"
              value={form.name}
              onChange={(event) => setField('name', event.target.value)}
              placeholder="e.g. MapleLegends"
              autoComplete="off"
              maxLength={40}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'server-name-error' : undefined}
            />
            {errors.name ? (
              <span className="field-error" id="server-name-error">
                {errors.name}
              </span>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="server-website">
              Website <span className="req">*</span>
            </label>
            <input
              id="server-website"
              type="text"
              inputMode="url"
              value={form.website}
              onChange={(event) => setField('website', event.target.value)}
              placeholder="https://your-server.com"
              autoComplete="url"
              aria-invalid={Boolean(errors.website)}
              aria-describedby={
                errors.website ? 'server-website-error' : undefined
              }
            />
            {errors.website ? (
              <span className="field-error" id="server-website-error">
                {errors.website}
              </span>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="server-version">
              Game version <span className="req">*</span>
            </label>
            <input
              id="server-version"
              type="text"
              value={form.version}
              onChange={(event) => setField('version', event.target.value)}
              placeholder="e.g. v83 or v264"
              autoComplete="off"
              maxLength={20}
              aria-invalid={Boolean(errors.version)}
              aria-describedby={
                errors.version ? 'server-version-error' : undefined
              }
            />
            {errors.version ? (
              <span className="field-error" id="server-version-error">
                {errors.version}
              </span>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="server-era">
              Era <span className="req">*</span>
            </label>
            <div className="select-wrap">
              <select
                id="server-era"
                value={form.era}
                onChange={(event) =>
                  setField('era', event.target.value as ServerEra)
                }
              >
                {ERA_ORDER.map((value) => (
                  <option key={value} value={value}>
                    {ERA_LABEL[value]}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </div>
          </div>

          <div className="field full">
            <label htmlFor="server-rates">
              Rates <span className="optional">optional</span>
            </label>
            <input
              id="server-rates"
              type="text"
              value={form.rates}
              onChange={(event) => setField('rates', event.target.value)}
              placeholder="3x EXP · 2x meso · custom drop"
              autoComplete="off"
              maxLength={80}
              aria-invalid={Boolean(errors.rates)}
              aria-describedby={
                errors.rates ? 'server-rates-error' : 'server-rates-hint'
              }
            />
            {errors.rates ? (
              <span className="field-error" id="server-rates-error">
                {errors.rates}
              </span>
            ) : (
              <span className="field-hint" id="server-rates-hint">
                Keep it short. Separate rates with dots or slashes.
              </span>
            )}
          </div>

          <div className="field full">
            <label htmlFor="server-description">
              Short description <span className="req">*</span>
            </label>
            <textarea
              id="server-description"
              rows={3}
              value={form.description}
              onChange={(event) => setField('description', event.target.value)}
              placeholder="What makes this world worth logging into?"
              maxLength={240}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={
                errors.description
                  ? 'server-description-error'
                  : 'server-description-hint'
              }
            />
            <div className="field-meta">
              <span className="field-hint" id="server-description-hint">
                20–240 characters.
              </span>
              <span className="field-count">
                {form.description.length}/240
              </span>
            </div>
            {errors.description ? (
              <span className="field-error" id="server-description-error">
                {errors.description}
              </span>
            ) : null}
          </div>

          <div className="field full">
            <label htmlFor="server-tags">
              Tags <span className="optional">optional</span>
            </label>
            <input
              id="server-tags"
              type="text"
              value={form.tags}
              onChange={(event) => setField('tags', event.target.value)}
              placeholder="Classic, No P2W, Browser"
              autoComplete="off"
              maxLength={120}
              aria-describedby="server-tags-hint"
            />
            <span className="field-hint" id="server-tags-hint">
              The first 4 tags are kept, separated by commas.
            </span>
          </div>

          {editing ? null : (
            <div className="field full">
              <label className="checkbox-row" htmlFor="server-confirm">
                <input
                  id="server-confirm"
                  type="checkbox"
                  checked={form.confirm}
                  onChange={(event) =>
                    setField('confirm', event.target.checked)
                  }
                  aria-invalid={Boolean(errors.confirm)}
                  aria-describedby={
                    errors.confirm ? 'server-confirm-error' : undefined
                  }
                />
                <span>
                  I run this server or have permission to list it, and its
                  website is public. <span className="req">*</span>
                </span>
              </label>
              {errors.confirm ? (
                <span className="field-error" id="server-confirm-error">
                  {errors.confirm}
                </span>
              ) : null}
            </div>
          )}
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
            {editing ? (
              <Check size={16} strokeWidth={2.8} aria-hidden="true" />
            ) : (
              <Plus size={16} strokeWidth={2.8} aria-hidden="true" />
            )}
            {submitting
              ? editing
                ? 'Saving…'
                : 'Adding…'
              : editing
                ? 'Save changes'
                : 'Add server'}
          </button>
        </div>

        <p className="form-footnote">
          {editing
            ? editingHidden
              ? 'This listing stays hidden until staff restores it.'
              : 'Changes appear on the public top list at once.'
            : 'New listings go live at once. No game files or client downloads are accepted here.'}
        </p>
      </form>
    </Modal>
  );
}
