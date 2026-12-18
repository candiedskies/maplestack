import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  Check,
  Clock,
  Copy,
  Eye,
  ExternalLink,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { SubmitServerModal } from '../components/SubmitServerModal';
import { api, ApiError } from '../lib/api';
import { formatCompact, formatDate, formatNumber } from '../lib/format';
import type {
  AnalyticsResponse,
  OwnerServer,
  OwnerState,
  ServerDraft,
  VerificationInfo,
} from '../types';

type AuthMode = 'login' | 'register' | 'forgot';
type DayRange = 7 | 30 | 90;
type OwnerScope = 'owned' | 'available';
type AuthError = { text: string; field: 'email' | 'password' | null };
type ResetError = { text: string; field: 'password' | 'confirm' | null };

const DAY_OPTIONS: DayRange[] = [7, 30, 90];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatPercent(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0%';
  const percent = rate * 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(1)}%`;
}

function eraShort(era: OwnerServer['era']): string {
  if (era === 'classic') return 'Classic';
  if (era === 'postbb') return 'Post-BB';
  return 'Modern';
}

interface VerificationPanelProps {
  idPrefix: string;
  info: VerificationInfo;
  busy: boolean;
  verifying: boolean;
  copiedKey: string | null;
  verifyLabel?: string;
  onVerify: () => void;
  onCopy: (text: string, key: string) => void;
}

function VerificationPanel({
  idPrefix,
  info,
  busy,
  verifying,
  copiedKey,
  verifyLabel = 'Check verification',
  onVerify,
  onCopy,
}: VerificationPanelProps) {
  const nameKey = `${idPrefix}-host`;
  const valueKey = `${idPrefix}-value`;

  return (
    <div className="verify-panel">
      <div className="verify-head">
        <ShieldCheck size={16} aria-hidden="true" />
        <strong>Verify your website with DNS</strong>
      </div>
      <p className="verify-copy">
        Add one TXT record at your DNS provider. Then click check verification.
        DNS changes can take a few minutes.
      </p>
      <div className="verify-record">
        <div className="verify-row">
          <span className="verify-label">Type</span>
          <code className="verify-code">TXT</code>
        </div>
        <div className="verify-row">
          <span className="verify-label">Host</span>
          <code className="verify-code">{info.recordName}</code>
          <button
            type="button"
            className="copy-btn"
            onClick={() => onCopy(info.recordName, nameKey)}
            aria-label={`Copy TXT record host ${info.recordName}`}
          >
            {copiedKey === nameKey ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Copy size={14} aria-hidden="true" />
            )}
          </button>
        </div>
        <div className="verify-row">
          <span className="verify-label">Value</span>
          <code className="verify-code">{info.recordValue}</code>
          <button
            type="button"
            className="copy-btn"
            onClick={() => onCopy(info.recordValue, valueKey)}
            aria-label={`Copy TXT record value ${info.recordValue}`}
          >
            {copiedKey === valueKey ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Copy size={14} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      <div className="verify-foot">
        <span className="verify-hint">
          Analytics and the verified badge unlock after this check passes.
        </span>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            if (!busy) onVerify();
          }}
          aria-disabled={busy ? 'true' : undefined}
          aria-busy={verifying ? 'true' : undefined}
        >
          {verifying ? (
            <Loader2 size={14} className="spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={14} aria-hidden="true" />
          )}
          {verifying ? 'Checking DNS…' : verifyLabel}
        </button>
      </div>
    </div>
  );
}

interface AnalyticsPanelProps {
  serverName: string;
  days: DayRange;
  analytics: AnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  onDaysChange: (days: DayRange) => void;
  onRetry: () => void;
}

function AnalyticsPanel({
  serverName,
  days,
  analytics,
  loading,
  error,
  onDaysChange,
  onRetry,
}: AnalyticsPanelProps) {
  const rows = analytics ? [...analytics.series].reverse() : [];

  return (
    <section
      className="analytics-panel"
      aria-label={`Analytics for ${serverName}`}
    >
      <div className="analytics-head">
        <div>
          <span className="eyebrow">Last {days} days</span>
          <h4>Traffic and votes</h4>
        </div>
        <div
          className="range-toggle"
          role="group"
          aria-label="Analytics date range"
        >
          {DAY_OPTIONS.map((value) => (
            <button
              type="button"
              key={value}
              className={`range-btn${days === value ? ' active' : ''}`}
              aria-pressed={days === value}
              onClick={() => onDaysChange(value)}
            >
              {value} days
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="analytics-state" role="status">
          <Loader2 size={18} className="spin" aria-hidden="true" />
          <span>Loading analytics…</span>
        </div>
      ) : error ? (
        <div className="analytics-state analytics-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onRetry}
          >
            Try again
          </button>
        </div>
      ) : analytics ? (
        <>
          <div className="analytics-tiles">
            <div className="analytics-tile">
              <span className="tile-label">
                <Eye size={14} aria-hidden="true" />
                Listing views
              </span>
              <strong>{formatNumber(analytics.totals.views)}</strong>
              <span className="tile-hint">
                Unique visitors who loaded the top list
              </span>
            </div>
            <div className="analytics-tile">
              <span className="tile-label">
                <TrendingUp size={14} aria-hidden="true" />
                Site clicks
              </span>
              <strong>{formatNumber(analytics.totals.clicks)}</strong>
              <span className="tile-hint">
                Visits through your MapleStack links
              </span>
            </div>
            <div className="analytics-tile">
              <span className="tile-label">
                <Check size={14} aria-hidden="true" />
                Votes
              </span>
              <strong>{formatNumber(analytics.totals.votes)}</strong>
              <span className="tile-hint">Accepted votes in this range</span>
            </div>
            <div className="analytics-tile">
              <span className="tile-label">
                <ArrowUpRight size={14} aria-hidden="true" />
                Click rate
              </span>
              <strong>{formatPercent(analytics.totals.clickRate)}</strong>
              <span className="tile-hint">Site clicks divided by views</span>
            </div>
          </div>

          <div
            className="analytics-table-wrap"
            role="region"
            aria-label={`Daily analytics for ${serverName}`}
            tabIndex={0}
          >
            <table className="analytics-table">
              <caption className="sr-only">
                Daily analytics in UTC for {serverName}, last {analytics.days}{' '}
                days
              </caption>
              <thead>
                <tr>
                  <th scope="col">Day (UTC)</th>
                  <th scope="col">Views</th>
                  <th scope="col">Site clicks</th>
                  <th scope="col">Votes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((day) => (
                  <tr key={day.day}>
                    <th scope="row">{formatDate(day.day)}</th>
                    <td>{formatNumber(day.views)}</td>
                    <td>{formatNumber(day.clicks)}</td>
                    <td>{formatNumber(day.votes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="analytics-note">
            <Info size={14} aria-hidden="true" />
            <span>
              Days use UTC. Views count unique visitors who load the top list
              each day. Clicks count visits through MapleStack links. Votes
              count accepted votes.
            </span>
          </p>
        </>
      ) : null}
    </section>
  );
}

export function OwnersPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const isConfirmRoute = location.pathname === '/owners/confirm';
  const isResetRoute = location.pathname === '/owners/reset';
  const linkToken =
    new URLSearchParams(location.search).get('token')?.trim() ?? '';

  const [state, setState] = useState<OwnerState | null>(null);
  const [checking, setChecking] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<AuthError | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [awaitingEmail, setAwaitingEmail] = useState<{
    email: string;
    message: string;
  } | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<'working' | 'error'>(
    'working',
  );
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const confirmAttempted = useRef(false);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetConfirmValue, setResetConfirmValue] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<ResetError | null>(null);

  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [analyticsId, setAnalyticsId] = useState<string | null>(null);
  const [analyticsDays, setAnalyticsDays] = useState<DayRange>(30);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const analyticsRequest = useRef(0);

  const showToast = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const checkSession = useCallback(async () => {
    setChecking(true);
    setLoadError(null);
    try {
      const next = await api.getOwnerState();
      setState(next);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setState(null);
      } else {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : 'Could not load your owner dashboard. Try again.',
        );
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (isConfirmRoute || isResetRoute) {
      setChecking(false);
      return;
    }
    void checkSession();
  }, [checkSession, isConfirmRoute, isResetRoute]);

  useEffect(() => {
    if (!isConfirmRoute) {
      // Reset so browser Back or a later link is not stuck in a loading state.
      confirmAttempted.current = false;
      return;
    }
    if (confirmAttempted.current) return;
    confirmAttempted.current = true;
    setConfirmState('working');
    setConfirmError(null);
    if (!linkToken) {
      setConfirmState('error');
      setConfirmError('This confirmation link is missing its token.');
      return;
    }
    void (async () => {
      try {
        await api.confirmEmail(linkToken);
        setChecking(true);
        showToast('Email confirmed. You are signed in.');
        navigate('/owners', { replace: true });
      } catch (err) {
        setConfirmState('error');
        setConfirmError(
          err instanceof ApiError
            ? err.message
            : 'Could not confirm your email. Try again.',
        );
      }
    })();
  }, [isConfirmRoute, linkToken, navigate, showToast]);

  const reloadState = useCallback(async (): Promise<OwnerState | null> => {
    const next = await api.getOwnerState();
    setState(next);
    setLoadError(null);
    return next;
  }, []);

  const loadAnalytics = useCallback(
    async (serverId: string, days: DayRange) => {
      const requestId = analyticsRequest.current + 1;
      analyticsRequest.current = requestId;
      setAnalyticsLoading(true);
      setAnalyticsError(null);
      setAnalytics(null);
      try {
        const result = await api.getAnalytics(serverId, days);
        if (analyticsRequest.current !== requestId) return;
        setAnalytics(result);
      } catch (err) {
        if (analyticsRequest.current !== requestId) return;
        if (err instanceof ApiError && err.status === 401) {
          setState(null);
          setAnalyticsId(null);
        }
        setAnalyticsError(
          err instanceof ApiError
            ? err.message
            : 'Could not load analytics. Try again.',
        );
      } finally {
        if (analyticsRequest.current === requestId) {
          setAnalyticsLoading(false);
        }
      }
    },
    [],
  );

  function closeAnalytics() {
    analyticsRequest.current += 1;
    setAnalyticsId(null);
    setAnalytics(null);
    setAnalyticsError(null);
    setAnalyticsLoading(false);
  }

  function handleAuthFailure(err: unknown): boolean {
    if (err instanceof ApiError && err.status === 401) {
      setState(null);
      closeAnalytics();
      return true;
    }
    return false;
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authBusy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      setAuthError({ text: 'Enter a valid email address.', field: 'email' });
      return;
    }

    if (authMode === 'forgot') {
      setAuthBusy(true);
      setAuthError(null);
      setAuthNotice(null);
      try {
        const result = await api.forgotPassword(cleanEmail);
        setAuthNotice(result.message);
      } catch (err) {
        setAuthError({
          text:
            err instanceof ApiError
              ? err.message
              : 'Could not send the reset email. Try again.',
          field: null,
        });
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (!password) {
      setAuthError({ text: 'Enter your password.', field: 'password' });
      return;
    }
    if (authMode === 'register' && password.length < 12) {
      setAuthError({
        text: 'Use at least 12 characters for your password.',
        field: 'password',
      });
      return;
    }

    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      if (authMode === 'register') {
        await api.register(cleanEmail, password);
        setPassword('');
        setAuthMode('login');
        setResendNotice(null);
        setResendError(null);
        setAwaitingEmail({
          email: cleanEmail,
          message: 'We sent a confirmation link to your email. Open the link to activate your account and sign in.',
        });
        showToast('Account created. Check your email to confirm it.');
        return;
      }
      await api.login(cleanEmail, password);
      setPassword('');
      const next = await api.getOwnerState();
      setState(next);
      showToast('Signed in.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'email_unconfirmed') {
        setPassword('');
        setResendNotice(null);
        setResendError(null);
        setAwaitingEmail({ email: cleanEmail, message: err.message });
        return;
      }
      setAuthError({
        text:
          err instanceof ApiError
            ? err.message
            : 'Could not sign you in. Try again.',
        field: null,
      });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleResendConfirmation() {
    if (resendBusy || !awaitingEmail) return;
    setResendBusy(true);
    setResendNotice(null);
    setResendError(null);
    try {
      const result = await api.resendConfirmation(awaitingEmail.email);
      setResendNotice(result.message);
    } catch (err) {
      setResendError(
        err instanceof ApiError
          ? err.message
          : 'Could not send the email. Try again.',
      );
    } finally {
      setResendBusy(false);
    }
  }

  async function handleResetSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resetBusy) return;
    if (!linkToken) {
      setResetError({
        text: 'This reset link is missing its token. Request a new link.',
        field: null,
      });
      return;
    }
    if (resetPasswordValue.length < 12) {
      setResetError({
        text: 'Use at least 12 characters for your password.',
        field: 'password',
      });
      return;
    }
    if (resetPasswordValue.length > 128) {
      setResetError({
        text: 'Keep the password under 128 characters.',
        field: 'password',
      });
      return;
    }
    if (resetPasswordValue !== resetConfirmValue) {
      setResetError({
        text: 'The two passwords do not match.',
        field: 'confirm',
      });
      return;
    }

    setResetBusy(true);
    setResetError(null);
    try {
      await api.resetPassword(linkToken, resetPasswordValue);
      setResetPasswordValue('');
      setResetConfirmValue('');
      setChecking(true);
      showToast('Password updated. You are signed in.');
      navigate('/owners', { replace: true });
    } catch (err) {
      setResetError({
        text:
          err instanceof ApiError
            ? err.message
            : 'Could not reset your password. Try again.',
        field: null,
      });
    } finally {
      setResetBusy(false);
    }
  }

  async function handleLogout() {
    if (busyAction) return;
    setBusyAction('logout');
    try {
      await api.logout();
      setState(null);
      closeAnalytics();
      setSubmitOpen(false);
      setConfirmDeleteId(null);
      setAuthMode('login');
      setEmail('');
      setPassword('');
      setAuthError(null);
      setAuthNotice(null);
      setAwaitingEmail(null);
      setResendNotice(null);
      setResendError(null);
      showToast('Signed out.');
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : 'Could not sign out. Try again.',
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((previous) => (previous === key ? null : previous));
      }, 2000);
      showToast('Copied to clipboard.');
    } catch {
      showToast('Could not copy. Select the text and copy it manually.');
    }
  }

  async function handleAddListing(draft: ServerDraft) {
    let server: OwnerServer;
    try {
      ({ server } = await api.addServer(draft));
    } catch (err) {
      handleAuthFailure(err);
      throw err;
    }
    setSubmitOpen(false);
    closeAnalytics();
    await reloadState().catch(() => undefined);
    showToast(
      `${server.name} was added. Add the DNS TXT record to verify the listing.`,
    );
  }

  async function handleClaim(serverId: string, scope: OwnerScope) {
    if (busyAction) return;
    setBusyAction(`${scope}-claim-${serverId}`);
    try {
      await api.claimServer(serverId);
      await reloadState();
      showToast(
        'TXT record ready. Add it at your DNS provider, then check verification.',
      );
    } catch (err) {
      if (!handleAuthFailure(err)) {
        showToast(
          err instanceof ApiError
            ? err.message
            : 'Could not start verification. Try again.',
        );
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerify(serverId: string, scope: OwnerScope) {
    if (busyAction) return;
    setBusyAction(`${scope}-verify-${serverId}`);
    try {
      await api.verifyServer(serverId);
      await reloadState();
      showToast('Website verified. The verified badge and analytics are unlocked.');
    } catch (err) {
      if (!handleAuthFailure(err)) {
        showToast(
          err instanceof ApiError
            ? err.message
            : 'Could not check the DNS record. Try again.',
        );
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDelete(serverId: string) {
    if (busyAction) return;
    setBusyAction(`delete-${serverId}`);
    try {
      await api.deleteServer(serverId);
      setConfirmDeleteId(null);
      if (analyticsId === serverId) closeAnalytics();
      await reloadState();
      showToast('Listing removed.');
    } catch (err) {
      if (!handleAuthFailure(err)) {
        showToast(
          err instanceof ApiError
            ? err.message
            : 'Could not remove the listing. Try again.',
        );
      }
    } finally {
      setBusyAction(null);
    }
  }

  function toggleAnalytics(server: OwnerServer) {
    if (analyticsId === server.id) {
      closeAnalytics();
      return;
    }
    setAnalyticsId(server.id);
    setAnalyticsDays(30);
    void loadAnalytics(server.id, 30);
  }

  function changeAnalyticsDays(days: DayRange) {
    setAnalyticsDays(days);
    if (analyticsId) void loadAnalytics(analyticsId, days);
  }

  function retryAnalytics() {
    if (analyticsId) void loadAnalytics(analyticsId, analyticsDays);
  }

  return (
    <div className="page owners-page">
      <section className="owners-hero">
        <div className="container owners-hero-grid">
          <div>
            <span className="eyebrow-pill">
              <ShieldCheck size={14} aria-hidden="true" />
              Owner dashboard
            </span>
            <h1>
              Claim your world.{' '}
              <span className="highlight">See what works.</span>
            </h1>
            <p className="owners-hero-lede">
              Add your server to the top list, verify your website with a DNS
              record, and follow your listing views, clicks and votes in one
              place.
            </p>
            <div className="hero-chips">
              <span className="hero-chip">
                <Eye size={15} aria-hidden="true" />
                Listing views
              </span>
              <span className="hero-chip">
                <TrendingUp size={15} aria-hidden="true" />
                Site clicks
              </span>
              <span className="hero-chip">
                <Check size={15} aria-hidden="true" />
                Votes
              </span>
              <span className="hero-chip">
                <BadgeCheck size={15} aria-hidden="true" />
                Verified badge
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="owners-main">
        <div className="container">
          {isConfirmRoute ? (
            <div className="auth-shell">
              <section className="auth-card" aria-labelledby="confirm-title">
                <header className="auth-head">
                  <span className="eyebrow">
                    <Mail size={13} aria-hidden="true" /> Email confirmation
                  </span>
                  <h2 id="confirm-title">
                    {confirmState === 'error'
                      ? 'Link not valid'
                      : 'Confirming your email'}
                  </h2>
                  <p>
                    {confirmState === 'error'
                      ? 'This link may have expired or was already used. Sign in with your password to request a new one.'
                      : 'One moment while we check your link.'}
                  </p>
                </header>
                <div className="auth-form">
                  {confirmState === 'error' ? (
                    <>
                      <p className="form-alert" role="alert">
                        {confirmError ?? 'This link is invalid or has expired.'}
                      </p>
                      <div className="auth-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => navigate('/owners', { replace: true })}
                        >
                          <ArrowLeft size={15} aria-hidden="true" />
                          Back to sign in
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="auth-note" role="status">
                      <Loader2 size={15} className="spin" aria-hidden="true" />
                      <span>Checking your confirmation link…</span>
                    </p>
                  )}
                </div>
              </section>
            </div>
          ) : isResetRoute ? (
            <div className="auth-shell">
              <section className="auth-card" aria-labelledby="reset-title">
                <header className="auth-head">
                  <span className="eyebrow">
                    <KeyRound size={13} aria-hidden="true" /> Password reset
                  </span>
                  <h2 id="reset-title">Choose a new password</h2>
                  <p>
                    This link works once and expires in 1 hour. You will be
                    signed in after the change.
                  </p>
                </header>
                <form
                  className="auth-form"
                  onSubmit={handleResetSubmit}
                  noValidate
                >
                  {resetError ? (
                    <p className="form-alert" id="reset-error" role="alert">
                      {resetError.text}
                    </p>
                  ) : null}
                  <div className="field">
                    <label htmlFor="reset-password">New password</label>
                    <input
                      id="reset-password"
                      type="password"
                      value={resetPasswordValue}
                      onChange={(event) => {
                        setResetPasswordValue(event.target.value);
                        if (resetError) setResetError(null);
                      }}
                      placeholder="At least 12 characters"
                      autoComplete="new-password"
                      maxLength={128}
                      aria-invalid={
                        resetError?.field === 'password' ? true : undefined
                      }
                      aria-describedby={
                        resetError?.field === 'password'
                          ? 'reset-error reset-password-hint'
                          : 'reset-password-hint'
                      }
                    />
                    <span className="field-hint" id="reset-password-hint">
                      12–128 characters. Do not reuse a password from another
                      site.
                    </span>
                  </div>
                  <div className="field">
                    <label htmlFor="reset-password-confirm">
                      Confirm new password
                    </label>
                    <input
                      id="reset-password-confirm"
                      type="password"
                      value={resetConfirmValue}
                      onChange={(event) => {
                        setResetConfirmValue(event.target.value);
                        if (resetError) setResetError(null);
                      }}
                      placeholder="Type it again"
                      autoComplete="new-password"
                      maxLength={128}
                      aria-invalid={
                        resetError?.field === 'confirm' ? true : undefined
                      }
                      aria-describedby={
                        resetError?.field === 'confirm'
                          ? 'reset-error'
                          : undefined
                      }
                    />
                  </div>
                  <div className="auth-actions">
                    <button
                      type="submit"
                      className="btn btn-primary auth-submit"
                      aria-disabled={resetBusy ? 'true' : undefined}
                      aria-busy={resetBusy ? 'true' : undefined}
                    >
                      {resetBusy ? (
                        <Loader2
                          size={16}
                          className="spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <KeyRound size={16} aria-hidden="true" />
                      )}
                      {resetBusy ? 'Updating password…' : 'Update password'}
                    </button>
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => {
                        if (!resetBusy) navigate('/owners', { replace: true });
                      }}
                      aria-disabled={resetBusy ? 'true' : undefined}
                    >
                      <ArrowLeft size={14} aria-hidden="true" />
                      Back to sign in
                    </button>
                  </div>
                </form>
              </section>
            </div>
          ) : checking ? (
            <div className="table-state" role="status">
              <Loader2 size={20} className="spin" aria-hidden="true" />
              <p>Checking your session…</p>
            </div>
          ) : loadError ? (
            <div className="table-state table-state-error" role="alert">
              <h3>Could not load the owner dashboard.</h3>
              <p>{loadError}</p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void checkSession()}
              >
                Try again
              </button>
            </div>
          ) : !state ? (
            awaitingEmail ? (
              <div className="auth-shell">
                <section className="auth-card" aria-labelledby="check-email-title">
                  <header className="auth-head">
                    <span className="eyebrow">
                      <Mail size={13} aria-hidden="true" /> Check your email
                    </span>
                    <h2 id="check-email-title">One more step.</h2>
                    <p>{awaitingEmail.message}</p>
                  </header>
                  <div className="auth-form">
                    <p className="auth-note">
                      <Mail size={15} aria-hidden="true" />
                      <span>
                        The link is sent to <strong>{awaitingEmail.email}</strong>.
                        It works once and expires in 24 hours. Check your spam
                        folder if you do not see it.
                      </span>
                    </p>
                    {resendNotice ? (
                      <p className="form-notice" role="status">
                        {resendNotice}
                      </p>
                    ) : null}
                    {resendError ? (
                      <p className="form-alert" role="alert">
                        {resendError}
                      </p>
                    ) : null}
                    <div className="auth-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleResendConfirmation()}
                        aria-disabled={resendBusy ? 'true' : undefined}
                        aria-busy={resendBusy ? 'true' : undefined}
                      >
                        {resendBusy ? (
                          <Loader2
                            size={15}
                            className="spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <RefreshCw size={15} aria-hidden="true" />
                        )}
                        {resendBusy
                          ? 'Sending…'
                          : 'Resend confirmation email'}
                      </button>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          setAwaitingEmail(null);
                          setResendNotice(null);
                          setResendError(null);
                          setAuthMode('login');
                          setAuthError(null);
                          setAuthNotice(null);
                        }}
                      >
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to sign in
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            ) : (
              <div className="auth-shell">
              <section className="auth-card" aria-labelledby="auth-title">
                <header className="auth-head">
                  <span className="eyebrow">Server owners</span>
                  <h2 id="auth-title">
                    {authMode === 'login'
                      ? 'Sign in to your dashboard'
                      : authMode === 'register'
                        ? 'Create an owner account'
                        : 'Forgot your password?'}
                  </h2>
                  <p>
                    {authMode === 'login'
                      ? 'Sign in to manage listings, verify your website and view analytics.'
                      : authMode === 'register'
                        ? 'Use an email address and a password of at least 12 characters. We will email you a confirmation link.'
                        : 'Enter your account email. We will send a one-time reset link that expires in 1 hour.'}
                  </p>
                </header>

                <div
                  className="auth-tabs"
                  role="group"
                  aria-label="Account action"
                >
                  <button
                    type="button"
                    className={`auth-tab${authMode !== 'register' ? ' active' : ''}`}
                    aria-pressed={authMode !== 'register'}
                    aria-disabled={authBusy ? 'true' : undefined}
                    onClick={() => {
                      if (authBusy) return;
                      setAuthMode('login');
                      setPassword('');
                      setAuthError(null);
                      setAuthNotice(null);
                    }}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    className={`auth-tab${authMode === 'register' ? ' active' : ''}`}
                    aria-pressed={authMode === 'register'}
                    aria-disabled={authBusy ? 'true' : undefined}
                    onClick={() => {
                      if (authBusy) return;
                      setAuthMode('register');
                      setPassword('');
                      setAuthError(null);
                      setAuthNotice(null);
                    }}
                  >
                    Create account
                  </button>
                </div>

                <form className="auth-form" onSubmit={handleAuth} noValidate>
                  {authError ? (
                    <p className="form-alert" id="auth-error" role="alert">
                      {authError.text}
                    </p>
                  ) : null}
                  {authNotice ? (
                    <p className="form-notice" role="status">
                      {authNotice}
                    </p>
                  ) : null}

                  <div className="field">
                    <label htmlFor="owner-email">Email</label>
                    <input
                      id="owner-email"
                      type="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        if (authError) setAuthError(null);
                        if (authNotice) setAuthNotice(null);
                      }}
                      placeholder="you@your-server.com"
                      autoComplete="email"
                      maxLength={254}
                      aria-invalid={
                        authError?.field === 'email' ? true : undefined
                      }
                      aria-describedby={
                        authError?.field === 'email' ? 'auth-error' : undefined
                      }
                    />
                  </div>

                  {authMode !== 'forgot' ? (
                    <div className="field">
                      <label htmlFor="owner-password">Password</label>
                      <input
                        id="owner-password"
                        type="password"
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          if (authError) setAuthError(null);
                        }}
                        placeholder={
                          authMode === 'login'
                            ? 'Your password'
                            : 'At least 12 characters'
                        }
                        autoComplete={
                          authMode === 'login'
                            ? 'current-password'
                            : 'new-password'
                        }
                        maxLength={128}
                        aria-invalid={
                          authError?.field === 'password' ? true : undefined
                        }
                        aria-describedby={
                          authError?.field === 'password'
                            ? 'auth-error owner-password-hint'
                            : 'owner-password-hint'
                        }
                      />
                      <span className="field-hint" id="owner-password-hint">
                        {authMode === 'login'
                          ? 'Use the password you signed up with.'
                          : '12–128 characters. Do not reuse a password from another site.'}
                      </span>
                    </div>
                  ) : null}

                  {authMode === 'register' ? (
                    <p className="auth-note">
                      <Info size={14} aria-hidden="true" />
                      <span>
                        We email a confirmation link before your account is
                        active. The link works once and expires in 24 hours.
                      </span>
                    </p>
                  ) : null}

                  <button
                    type="submit"
                    className="btn btn-primary auth-submit"
                    aria-disabled={authBusy ? 'true' : undefined}
                    aria-busy={authBusy ? 'true' : undefined}
                  >
                    {authBusy ? (
                      <Loader2 size={16} className="spin" aria-hidden="true" />
                    ) : authMode === 'forgot' ? (
                      <Mail size={16} aria-hidden="true" />
                    ) : (
                      <ShieldCheck size={16} aria-hidden="true" />
                    )}
                    {authBusy
                      ? authMode === 'login'
                        ? 'Signing in…'
                        : authMode === 'register'
                          ? 'Creating account…'
                          : 'Sending…'
                      : authMode === 'login'
                        ? 'Sign in'
                        : authMode === 'register'
                          ? 'Create account'
                          : 'Send reset link'}
                  </button>

                  {authMode === 'login' ? (
                    <div className="auth-links">
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          if (authBusy) return;
                          setAuthMode('forgot');
                          setAuthError(null);
                          setAuthNotice(null);
                          setPassword('');
                        }}
                      >
                        Forgot password?
                      </button>
                    </div>
                  ) : authMode === 'forgot' ? (
                    <div className="auth-links">
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          if (authBusy) return;
                          setAuthMode('login');
                          setAuthError(null);
                          setAuthNotice(null);
                        }}
                      >
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to sign in
                      </button>
                    </div>
                  ) : null}
                </form>
              </section>
              </div>
            )
          ) : (
            <div className="owner-dashboard">
              <div className="owner-bar">
                <div className="owner-who">
                  <span className="owner-avatar" aria-hidden="true">
                    {state.user.email.charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <strong>{state.user.email}</strong>
                    <span>Owner account</span>
                  </div>
                </div>
                <div className="owner-bar-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      if (!busyAction) setSubmitOpen(true);
                    }}
                    aria-disabled={busyAction ? 'true' : undefined}
                  >
                    <Plus size={15} strokeWidth={2.8} aria-hidden="true" />
                    Add a listing
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleLogout()}
                    aria-disabled={busyAction ? 'true' : undefined}
                    aria-busy={busyAction === 'logout' ? 'true' : undefined}
                  >
                    {busyAction === 'logout' ? (
                      <Loader2 size={15} className="spin" aria-hidden="true" />
                    ) : (
                      <LogOut size={15} aria-hidden="true" />
                    )}
                    {busyAction === 'logout' ? 'Signing out…' : 'Sign out'}
                  </button>
                </div>
              </div>

              <section className="owner-section" aria-labelledby="owned-title">
                <div className="owner-section-head">
                  <div>
                    <span className="eyebrow">Your listings</span>
                    <h2 id="owned-title" className="section-title">
                      Owned worlds.
                    </h2>
                  </div>
                  <p className="section-lede">
                    Verify your website to unlock analytics and show the
                    verified badge on the top list.
                  </p>
                </div>

                {state.owned.length === 0 ? (
                  <div className="empty-state owner-empty">
                    <h3>No listings yet.</h3>
                    <p>
                      Add your server with the button above, or claim an
                      existing world below.
                    </p>
                  </div>
                ) : (
                  <div className="owned-list">
                    {state.owned.map((server) => {
                      const isVerified = server.verified;
                      const analyticsOpen = analyticsId === server.id;
                      const claimBusy =
                        busyAction === `owned-claim-${server.id}`;
                      const verifyBusy =
                        busyAction === `owned-verify-${server.id}`;
                      const deleteBusy = busyAction === `delete-${server.id}`;
                      const visitHref = `/api/go/${encodeURIComponent(server.id)}`;

                      return (
                        <article className="owned-card" key={server.id}>
                          <div className="owned-card-head">
                            <div className="owned-title-row">
                              <h3>{server.name}</h3>
                              {isVerified ? (
                                <span className="status-badge verified">
                                  <BadgeCheck size={15} aria-hidden="true" />
                                  Verified
                                </span>
                              ) : (
                                <span className="status-badge pending">
                                  <Clock size={14} aria-hidden="true" />
                                  Pending verification
                                </span>
                              )}
                              {server.isCustom ? (
                                <span className="mini-tag">Custom listing</span>
                              ) : null}
                            </div>
                            <div className="owned-meta">
                              <span>{server.version}</span>
                              <span aria-hidden="true">·</span>
                              <span>{eraShort(server.era)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatCompact(server.votes)} votes</span>
                              <span aria-hidden="true">·</span>
                              <a
                                href={visitHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-link"
                              >
                                Visit site
                                <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            </div>
                          </div>

                          <p className="owned-desc">{server.description}</p>

                          {!isVerified ? (
                            server.claim ? (
                              <VerificationPanel
                                idPrefix={`owned-${server.id}`}
                                info={server.claim}
                                busy={Boolean(busyAction)}
                                verifying={verifyBusy}
                                copiedKey={copiedKey}
                                onVerify={() =>
                                  void handleVerify(server.id, 'owned')
                                }
                                onCopy={(text, key) => void copyText(text, key)}
                              />
                            ) : (
                              <div className="verify-panel verify-panel-idle">
                                <p>
                                  This listing needs a verification record.
                                  Start verification to get your TXT record.
                                </p>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => {
                                    if (!busyAction) {
                                      void handleClaim(server.id, 'owned');
                                    }
                                  }}
                                  aria-disabled={busyAction ? 'true' : undefined}
                                  aria-busy={claimBusy ? 'true' : undefined}
                                >
                                  {claimBusy ? (
                                    <Loader2
                                      size={14}
                                      className="spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <ShieldCheck
                                      size={14}
                                      aria-hidden="true"
                                    />
                                  )}
                                  {claimBusy
                                    ? 'Preparing…'
                                    : 'Start verification'}
                                </button>
                              </div>
                            )
                          ) : (
                            <div className="owned-verified-row">
                              <span className="verified-copy">
                                <ShieldCheck size={15} aria-hidden="true" />
                                Website verified. The verified badge is live on
                                the top list.
                              </span>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => toggleAnalytics(server)}
                                aria-expanded={analyticsOpen}
                                aria-controls={`analytics-${server.id}`}
                              >
                                {analyticsOpen
                                  ? 'Hide analytics'
                                  : 'View analytics'}
                              </button>
                            </div>
                          )}

                          {analyticsOpen && isVerified ? (
                            <div id={`analytics-${server.id}`}>
                              <AnalyticsPanel
                                serverName={server.name}
                                days={analyticsDays}
                                analytics={
                                  analytics?.server.id === server.id
                                    ? analytics
                                    : null
                                }
                                loading={analyticsLoading}
                                error={analyticsError}
                                onDaysChange={changeAnalyticsDays}
                                onRetry={retryAnalytics}
                              />
                            </div>
                          ) : null}

                          {server.isCustom ? (
                            <div className="owned-danger">
                              {confirmDeleteId === server.id ? (
                                <div
                                  className="confirm-row"
                                  role="group"
                                  aria-label={`Confirm removing ${server.name}`}
                                >
                                  <span>
                                    Remove this listing? Votes and stats are
                                    deleted.
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    onClick={() => {
                                      if (!busyAction) {
                                        void handleDelete(server.id);
                                      }
                                    }}
                                    aria-disabled={busyAction ? 'true' : undefined}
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
                                    {deleteBusy ? 'Removing…' : 'Yes, remove'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => {
                                      if (!busyAction) setConfirmDeleteId(null);
                                    }}
                                    aria-disabled={busyAction ? 'true' : undefined}
                                    autoFocus
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="text-btn danger-link"
                                  onClick={() => {
                                    if (!busyAction) {
                                      setConfirmDeleteId(server.id);
                                    }
                                  }}
                                  aria-disabled={busyAction ? 'true' : undefined}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                  Remove listing
                                </button>
                              )}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="owner-section" aria-labelledby="claim-title">
                <div className="owner-section-head">
                  <div>
                    <span className="eyebrow">Claim a world</span>
                    <h2 id="claim-title" className="section-title">
                      Already listed?
                    </h2>
                  </div>
                  <p className="section-lede">
                    Claim an unowned listing. Verify the website with DNS to
                    take control and unlock analytics.
                  </p>
                </div>

                {state.available.length === 0 ? (
                  <p className="owner-note">
                    Every current listing already has an owner.
                  </p>
                ) : (
                  <div className="claim-list">
                    {state.available.map((item) => {
                      const claimBusy =
                        busyAction === `available-claim-${item.id}`;
                      const verifyBusy =
                        busyAction === `available-verify-${item.id}`;

                      return (
                        <article className="claim-card" key={item.id}>
                          <div className="claim-head">
                            <div>
                              <h3>{item.name}</h3>
                              <p className="claim-site">
                                <span>{item.website}</span>
                                {item.verified ? (
                                  <span className="status-badge verified">
                                    <BadgeCheck size={14} aria-hidden="true" />
                                    Seed checked
                                  </span>
                                ) : (
                                  <span className="status-badge pending">
                                    Unverified
                                  </span>
                                )}
                              </p>
                            </div>
                            {!item.claim ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => {
                                  if (!busyAction) {
                                    void handleClaim(item.id, 'available');
                                  }
                                }}
                                aria-disabled={busyAction ? 'true' : undefined}
                                aria-busy={claimBusy ? 'true' : undefined}
                              >
                                {claimBusy ? (
                                  <Loader2
                                    size={14}
                                    className="spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <ShieldCheck size={14} aria-hidden="true" />
                                )}
                                {claimBusy ? 'Preparing…' : 'Start claim'}
                              </button>
                            ) : null}
                          </div>

                          {item.claim ? (
                            <VerificationPanel
                              idPrefix={`available-${item.id}`}
                              info={item.claim}
                              busy={Boolean(busyAction)}
                              verifying={verifyBusy}
                              copiedKey={copiedKey}
                              onVerify={() =>
                                void handleVerify(item.id, 'available')
                              }
                              onCopy={(text, key) => void copyText(text, key)}
                            />
                          ) : (
                            <p className="claim-hint">
                              Get a TXT record, add it at your DNS provider,
                              then verify to claim this listing.
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </section>

      {state ? (
        <SubmitServerModal
          open={submitOpen}
          onClose={() => setSubmitOpen(false)}
          onSubmit={handleAddListing}
        />
      ) : null}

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
