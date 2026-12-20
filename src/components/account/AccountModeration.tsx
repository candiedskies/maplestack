import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AccountProjectDiscovery } from './AccountProjectDiscovery';
import { api, ApiError, isAbortError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import {
  SUBMISSION_KIND_LABEL,
  SUBMISSION_STATUS_LABEL,
  submissionDetail,
  submissionNotes,
  submissionSummary,
  submissionTitle,
} from '../../lib/submissions';
import type {
  AccountServer,
  ModerationSubmission,
  SubmissionStatus,
} from '../../types';

const STATUS_FILTERS: SubmissionStatus[] = ['pending', 'approved', 'rejected'];

interface AccountModerationProps {
  onNotify: (text: string) => void;
  onAuthFailure: (err: unknown) => Promise<boolean>;
}

export function AccountModeration({
  onNotify,
  onAuthFailure,
}: AccountModerationProps) {
  const onAuthFailureRef = useRef(onAuthFailure);
  const submissionRequest = useRef(0);
  const serverRequest = useRef(0);
  const submissionController = useRef<AbortController | null>(null);
  const serverController = useRef<AbortController | null>(null);

  const [filter, setFilter] = useState<SubmissionStatus>('pending');
  const [submissions, setSubmissions] = useState<ModerationSubmission[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [submissionsLoading, setSubmissionsLoading] = useState(true);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState<string | null>(null);

  const [servers, setServers] = useState<AccountServer[]>([]);
  const [serversLoading, setServersLoading] = useState(true);
  const [serversError, setServersError] = useState<string | null>(null);
  const [serverBusy, setServerBusy] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    onAuthFailureRef.current = onAuthFailure;
  }, [onAuthFailure]);

  const loadSubmissions = useCallback(async (status: SubmissionStatus) => {
    const requestId = submissionRequest.current + 1;
    submissionRequest.current = requestId;
    submissionController.current?.abort();
    const controller = new AbortController();
    submissionController.current = controller;
    setSubmissionsLoading(true);
    setSubmissionsError(null);
    try {
      const result = await api.getAdminSubmissions(status, {
        signal: controller.signal,
      });
      if (submissionRequest.current !== requestId) return;
      setSubmissions(result.submissions);
      setNotes(
        Object.fromEntries(
          result.submissions.map((submission) => [
            submission.id,
            submission.staffNote ?? '',
          ]),
        ),
      );
    } catch (error) {
      if (submissionRequest.current !== requestId) return;
      if (isAbortError(error)) return;
      if (await onAuthFailureRef.current(error)) return;
      setSubmissionsError(
        error instanceof ApiError
          ? error.message
          : 'Could not load suggestions. Try again.',
      );
    } finally {
      if (submissionRequest.current === requestId) {
        setSubmissionsLoading(false);
      }
    }
  }, []);

  const loadServers = useCallback(async () => {
    const requestId = serverRequest.current + 1;
    serverRequest.current = requestId;
    serverController.current?.abort();
    const controller = new AbortController();
    serverController.current = controller;
    setServersLoading(true);
    setServersError(null);
    try {
      const result = await api.getAdminServers({ signal: controller.signal });
      if (serverRequest.current !== requestId) return;
      setServers(result.servers);
    } catch (error) {
      if (serverRequest.current !== requestId) return;
      if (isAbortError(error)) return;
      if (await onAuthFailureRef.current(error)) return;
      setServersError(
        error instanceof ApiError
          ? error.message
          : 'Could not load listings. Try again.',
      );
    } finally {
      if (serverRequest.current === requestId) {
        setServersLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSubmissions(filter);
  }, [filter, loadSubmissions]);

  useEffect(() => {
    void loadServers();
  }, [loadServers]);

  useEffect(
    () => () => {
      submissionController.current?.abort();
      serverController.current?.abort();
    },
    [],
  );

  async function reviewSubmission(
    submission: ModerationSubmission,
    status: 'approved' | 'rejected',
  ) {
    const key = `review-${submission.id}-${status}`;
    if (reviewBusy) return;
    setReviewBusy(key);
    setSubmissionsError(null);
    const note = (notes[submission.id] ?? '').trim();
    try {
      await api.reviewSubmission(submission.id, {
        status,
        ...(note ? { staffNote: note } : {}),
      });
      const title = submissionTitle(
        submission.kind,
        submission.payload,
        submission.targetKey,
      );
      onNotify(`${title} ${status === 'approved' ? 'approved' : 'rejected'}.`);
      await loadSubmissions(filter);
    } catch (error) {
      if (!(await onAuthFailureRef.current(error))) {
        setSubmissionsError(
          error instanceof ApiError
            ? error.message
            : 'Could not review the suggestion. Try again.',
        );
      }
    } finally {
      setReviewBusy(null);
    }
  }

  async function toggleVisibility(server: AccountServer) {
    const key = `visibility-${server.id}`;
    if (serverBusy) return;
    setServerBusy(key);
    setServersError(null);
    try {
      await api.setServerVisibility(server.id, !server.hidden);
      onNotify(
        server.hidden
          ? `${server.name} restored to the top list.`
          : `${server.name} hidden from the top list.`,
      );
      await loadServers();
    } catch (error) {
      if (!(await onAuthFailureRef.current(error))) {
        setServersError(
          error instanceof ApiError
            ? error.message
            : 'Could not change listing visibility. Try again.',
        );
      }
    } finally {
      setServerBusy(null);
    }
  }

  async function deleteListing(server: AccountServer) {
    const key = `delete-${server.id}`;
    if (serverBusy) return;
    setServerBusy(key);
    setServersError(null);
    try {
      await api.deleteServerAsAdmin(server.id);
      setConfirmDeleteId(null);
      onNotify(`${server.name} deleted.`);
      await loadServers();
    } catch (error) {
      if (!(await onAuthFailureRef.current(error))) {
        setServersError(
          error instanceof ApiError
            ? error.message
            : 'Could not delete the listing. Try again.',
        );
      }
    } finally {
      setServerBusy(null);
    }
  }

  return (
    <section
      className="owner-section moderation-section"
      aria-labelledby="moderation-title"
    >
      <div className="owner-section-head">
        <div>
          <span className="eyebrow">
            <ShieldCheck size={13} aria-hidden="true" /> Staff moderation
          </span>
          <h2 id="moderation-title" className="section-title">
            Keep the index tidy.
          </h2>
        </div>
        <p className="section-lede">
          Review suggestions, GitHub discoveries and listings. Approved
          suggestions are added in the next site update and stay in this record;
          GitHub projects you add go live at once.
        </p>
      </div>

      <AccountProjectDiscovery
        onNotify={onNotify}
        onAuthFailure={onAuthFailure}
      />

      <article className="moderation-panel">
        <header className="moderation-head">
          <div>
            <h3>Suggestions</h3>
            <p>Approve or reject suggestions and leave an optional note.</p>
          </div>
          <div
            className="range-toggle"
            role="group"
            aria-label="Filter suggestions by status"
          >
            {STATUS_FILTERS.map((status) => (
              <button
                type="button"
                key={status}
                className={`range-btn${filter === status ? ' active' : ''}`}
                aria-pressed={filter === status}
                onClick={() => setFilter(status)}
              >
                {SUBMISSION_STATUS_LABEL[status]}
              </button>
            ))}
          </div>
        </header>

        {submissionsError ? (
          <p className="form-alert" role="alert">
            {submissionsError}
          </p>
        ) : null}

        {submissionsLoading ? (
          <div className="table-state" role="status">
            <Loader2 size={18} className="spin" aria-hidden="true" />
            <p>Loading suggestions…</p>
          </div>
        ) : submissions.length === 0 ? (
          <div className="stack-empty">
            <p>No {filter} suggestions.</p>
          </div>
        ) : (
          <div className="submission-list">
            {submissions.map((submission) => {
              const title = submissionTitle(
                submission.kind,
                submission.payload,
                submission.targetKey,
              );
              const detail = submissionDetail(
                submission.kind,
                submission.payload,
                submission.targetKey,
              );
              const summary = submissionSummary(submission.payload);
              const userNotes = submissionNotes(submission.payload);
              const approveBusy =
                reviewBusy === `review-${submission.id}-approved`;
              const rejectBusy =
                reviewBusy === `review-${submission.id}-rejected`;
              const disabled = reviewBusy !== null;
              return (
                <article
                  className={`submission-card submission-${submission.status}`}
                  key={submission.id}
                >
                  <header className="submission-head">
                    <div className="submission-heading">
                      <span className="submission-kind">
                        {SUBMISSION_KIND_LABEL[submission.kind]} ·{' '}
                        {submission.userEmail}
                      </span>
                      <h3>{title}</h3>
                      {detail ? (
                        <p className="submission-detail">{detail}</p>
                      ) : null}
                    </div>
                    <span
                      className={`submission-status status-${submission.status}`}
                    >
                      {SUBMISSION_STATUS_LABEL[submission.status]}
                    </span>
                  </header>

                  {summary ? (
                    <p className="submission-summary">{summary}</p>
                  ) : null}
                  {userNotes ? (
                    <p className="submission-note">
                      <MessageSquare size={13} aria-hidden="true" />
                      <span>
                        <strong>User note:</strong> {userNotes}
                      </span>
                    </p>
                  ) : null}

                  <div className="submission-meta">
                    <span>
                      <Clock size={12} aria-hidden="true" />
                      Sent {formatDate(submission.createdAt)}
                    </span>
                    {submission.reviewedAt ? (
                      <span>Reviewed {formatDate(submission.reviewedAt)}</span>
                    ) : null}
                  </div>

                  {submission.status === 'pending' ? (
                    <div className="moderation-review">
                      <div className="field">
                        <label htmlFor={`moderation-note-${submission.id}`}>
                          Note for the owner{' '}
                          <span className="optional">optional</span>
                        </label>
                        <textarea
                          id={`moderation-note-${submission.id}`}
                          rows={2}
                          value={notes[submission.id] ?? ''}
                          onChange={(event) =>
                            setNotes((previous) => ({
                              ...previous,
                              [submission.id]: event.target.value,
                            }))
                          }
                          maxLength={500}
                          placeholder="Add a short note for this decision."
                          disabled={disabled}
                        />
                      </div>
                      <div className="moderation-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() =>
                            void reviewSubmission(submission, 'approved')
                          }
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
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            void reviewSubmission(submission, 'rejected')
                          }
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
                          Reject
                        </button>
                      </div>
                    </div>
                  ) : submission.staffNote ? (
                    <p className="submission-note submission-staff-note">
                      <MessageSquare size={13} aria-hidden="true" />
                      <span>
                        <strong>Staff note:</strong> {submission.staffNote}
                      </span>
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </article>

      <article className="moderation-panel">
        <header className="moderation-head">
          <div>
            <h3>Listings</h3>
            <p>Hide or restore any listing. Custom listings can be deleted.</p>
          </div>
        </header>

        {serversError ? (
          <p className="form-alert" role="alert">
            {serversError}
          </p>
        ) : null}

        {serversLoading ? (
          <div className="table-state" role="status">
            <Loader2 size={18} className="spin" aria-hidden="true" />
            <p>Loading listings…</p>
          </div>
        ) : servers.length === 0 ? (
          <div className="stack-empty">
            <p>No listings.</p>
          </div>
        ) : (
          <div className="submission-list">
            {servers.map((server) => {
              const visibilityBusy = serverBusy === `visibility-${server.id}`;
              const deleteBusy = serverBusy === `delete-${server.id}`;
              const disabled = serverBusy !== null;
              return (
                <article className="submission-card" key={server.id}>
                  <header className="submission-head">
                    <div className="submission-heading">
                      <span className="submission-kind">
                        {server.isCustom ? 'Custom listing' : 'Seed listing'}
                      </span>
                      <h3>{server.name}</h3>
                      <p className="submission-detail">
                        {server.version} · {server.website}
                      </p>
                    </div>
                    <span
                      className={`submission-status ${
                        server.hidden ? 'status-rejected' : 'status-approved'
                      }`}
                    >
                      {server.hidden ? 'Hidden' : 'Visible'}
                    </span>
                  </header>

                  <div className="moderation-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void toggleVisibility(server)}
                      aria-disabled={disabled ? 'true' : undefined}
                      aria-busy={visibilityBusy ? 'true' : undefined}
                    >
                      {visibilityBusy ? (
                        <Loader2
                          size={14}
                          className="spin"
                          aria-hidden="true"
                        />
                      ) : server.hidden ? (
                        <Eye size={14} aria-hidden="true" />
                      ) : (
                        <EyeOff size={14} aria-hidden="true" />
                      )}
                      {server.hidden ? 'Restore' : 'Hide'}
                    </button>
                    {server.isCustom ? (
                      confirmDeleteId === server.id ? null : (
                        <button
                          type="button"
                          className="text-btn danger-link"
                          onClick={() => {
                            if (!disabled) setConfirmDeleteId(server.id);
                          }}
                          aria-disabled={disabled ? 'true' : undefined}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          Delete listing
                        </button>
                      )
                    ) : (
                      <span className="field-hint">
                        Seed listings can be hidden, not deleted.
                      </span>
                    )}
                  </div>

                  {server.isCustom && confirmDeleteId === server.id ? (
                    <div
                      className="confirm-row moderation-confirm"
                      role="group"
                      aria-label={`Confirm deleting ${server.name}`}
                    >
                      <span>
                        Delete this listing? Votes and stats are deleted.
                      </span>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => void deleteListing(server)}
                        aria-disabled={disabled ? 'true' : undefined}
                        aria-busy={deleteBusy ? 'true' : undefined}
                      >
                        {deleteBusy ? (
                          <Loader2
                            size={14}
                            className="spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Trash2 size={14} aria-hidden="true" />
                        )}
                        {deleteBusy ? 'Deleting…' : 'Yes, delete'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          if (!disabled) setConfirmDeleteId(null);
                        }}
                        aria-disabled={disabled ? 'true' : undefined}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </article>
    </section>
  );
}
