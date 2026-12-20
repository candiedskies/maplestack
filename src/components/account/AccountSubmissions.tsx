import { Link } from 'react-router-dom';
import { Clock, MessageSquare } from 'lucide-react';
import { useAccount } from '../../context/AccountContext';
import { formatDate } from '../../lib/format';
import {
  SUBMISSION_KIND_LABEL,
  SUBMISSION_STATUS_LABEL,
  submissionDetail,
  submissionNotes,
  submissionSummary,
  submissionTitle,
} from '../../lib/submissions';

export function AccountSubmissions() {
  const { submissions } = useAccount();

  return (
    <section className="owner-section" aria-labelledby="submissions-title">
      <div className="owner-section-head">
        <div>
          <span className="eyebrow">Submissions</span>
          <h2 id="submissions-title" className="section-title">
            Your suggestions.
          </h2>
        </div>
        <p className="section-lede">
          Project and resource suggestions you send to staff. Approved entries
          are added in the next site update.
        </p>
      </div>

      {submissions.length === 0 ? (
        <div className="empty-state owner-empty">
          <h3>No suggestions yet.</h3>
          <p>Found a project or resource that belongs in the index?</p>
          <div className="submission-empty-actions">
            <Link to="/" className="btn btn-ghost btn-sm">
              Browse projects
            </Link>
            <Link to="/resources" className="btn btn-ghost btn-sm">
              Browse resources
            </Link>
          </div>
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
            const notes = submissionNotes(submission.payload);
            return (
              <article
                className={`submission-card submission-${submission.status}`}
                key={submission.id}
              >
                <header className="submission-head">
                  <div className="submission-heading">
                    <span className="submission-kind">
                      {SUBMISSION_KIND_LABEL[submission.kind]}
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

                {notes ? (
                  <p className="submission-note">
                    <span>
                      <strong>Your note:</strong> {notes}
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

                {submission.staffNote ? (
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
    </section>
  );
}
