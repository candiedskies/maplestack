import { useRef, useState, type FormEvent } from 'react';
import { KeyRound, Loader2, LogOut, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../lib/api';

type PasswordField = 'current' | 'new' | 'confirm';
type PasswordErrors = Partial<Record<PasswordField, string>>;
type DeleteField = 'password' | 'confirm';
type DeleteErrors = Partial<Record<DeleteField, string>>;

const DELETE_CONFIRM_TEXT = 'DELETE';

interface AccountSettingsProps {
  onNotify: (text: string) => void;
  onAuthFailure: (err: unknown) => Promise<boolean>;
  onSignOut: () => void;
  signOutBusy: boolean;
  onDeleted: () => Promise<void>;
}

export function AccountSettings({
  onNotify,
  onAuthFailure,
  onSignOut,
  signOutBusy,
  onDeleted,
}: AccountSettingsProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<PasswordErrors>({});
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteErrors, setDeleteErrors] = useState<DeleteErrors>({});
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const currentPasswordRef = useRef<HTMLInputElement>(null);
  const newPasswordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const deletePasswordRef = useRef<HTMLInputElement>(null);
  const deleteConfirmRef = useRef<HTMLInputElement>(null);

  function focusPasswordField(field: PasswordField) {
    if (field === 'current') currentPasswordRef.current?.focus();
    else if (field === 'new') newPasswordRef.current?.focus();
    else confirmPasswordRef.current?.focus();
  }

  function focusDeleteField(field: DeleteField) {
    if (field === 'password') deletePasswordRef.current?.focus();
    else deleteConfirmRef.current?.focus();
  }

  function clearPasswordFieldError(field: PasswordField) {
    setPasswordErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setPasswordError(null);
  }

  function clearDeleteFieldError(field: DeleteField) {
    setDeleteErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setDeleteError(null);
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordBusy) return;

    const nextErrors: PasswordErrors = {};
    if (!currentPassword) {
      nextErrors.current = 'Enter your current password.';
    } else if (currentPassword.length > 128) {
      nextErrors.current = 'Keep the password under 128 characters.';
    }
    if (newPassword.length < 12) {
      nextErrors.new = 'Use at least 12 characters for your password.';
    } else if (newPassword.length > 128) {
      nextErrors.new = 'Keep the password under 128 characters.';
    }
    if (newPassword !== confirmPassword) {
      nextErrors.confirm = 'The two passwords do not match.';
    }

    const errorFields = Object.keys(nextErrors) as PasswordField[];
    if (errorFields.length > 0) {
      setPasswordErrors(nextErrors);
      setPasswordError(null);
      focusPasswordField(errorFields[0]);
      return;
    }

    setPasswordBusy(true);
    setPasswordErrors({});
    setPasswordError(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('Password updated. Other sessions were signed out.');
    } catch (err) {
      if (await onAuthFailure(err)) return;
      if (err instanceof ApiError && err.status === 400) {
        if (/current password/i.test(err.message)) {
          setPasswordErrors({ current: err.message });
          focusPasswordField('current');
          return;
        }
        if (/password/i.test(err.message)) {
          setPasswordErrors({ new: err.message });
          focusPasswordField('new');
          return;
        }
      }
      setPasswordError(
        err instanceof ApiError
          ? err.message
          : 'Could not update your password. Try again.',
      );
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleDeleteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleteBusy) return;

    const nextErrors: DeleteErrors = {};
    if (!deletePassword) {
      nextErrors.password = 'Enter your password.';
    }
    if (deleteConfirm.trim() !== DELETE_CONFIRM_TEXT) {
      nextErrors.confirm = `Type ${DELETE_CONFIRM_TEXT} to confirm.`;
    }

    const errorFields = Object.keys(nextErrors) as DeleteField[];
    if (errorFields.length > 0) {
      setDeleteErrors(nextErrors);
      setDeleteError(null);
      focusDeleteField(errorFields[0]);
      return;
    }

    setDeleteBusy(true);
    setDeleteErrors({});
    setDeleteError(null);
    try {
      await api.deleteAccount(deletePassword);
      setDeletePassword('');
      setDeleteConfirm('');
      await onDeleted();
    } catch (err) {
      if (await onAuthFailure(err)) return;
      if (err instanceof ApiError && err.status === 400) {
        setDeleteErrors({ password: err.message });
        focusDeleteField('password');
        return;
      }
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : 'Could not delete your account. Try again.',
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <section
      className="owner-section settings-section"
      aria-labelledby="settings-title"
    >
      <div className="owner-section-head">
        <div>
          <span className="eyebrow">Settings</span>
          <h2 id="settings-title" className="section-title">
            Account settings.
          </h2>
        </div>
        <p className="section-lede">
          Change your password, sign out of this browser or delete your
          account.
        </p>
      </div>

      <div className="settings-grid">
        <article className="settings-panel">
          <header className="moderation-head">
            <div>
              <h3>Change password</h3>
              <p>
                Use at least 12 characters. Changing your password signs out
                your other sessions.
              </p>
            </div>
          </header>

          {passwordError ? (
            <p className="form-alert" role="alert">
              {passwordError}
            </p>
          ) : null}

          <form
            className="settings-form"
            onSubmit={handlePasswordSubmit}
            noValidate
          >
            <div className="field">
              <label htmlFor="settings-current-password">
                Current password
              </label>
              <input
                id="settings-current-password"
                ref={currentPasswordRef}
                type="password"
                value={currentPassword}
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  clearPasswordFieldError('current');
                }}
                autoComplete="current-password"
                maxLength={128}
                aria-invalid={Boolean(passwordErrors.current)}
                aria-describedby={
                  passwordErrors.current
                    ? 'settings-current-password-error'
                    : undefined
                }
              />
              {passwordErrors.current ? (
                <span
                  className="field-error"
                  id="settings-current-password-error"
                >
                  {passwordErrors.current}
                </span>
              ) : null}
            </div>

            <div className="field">
              <label htmlFor="settings-new-password">New password</label>
              <input
                id="settings-new-password"
                ref={newPasswordRef}
                type="password"
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  clearPasswordFieldError('new');
                }}
                autoComplete="new-password"
                maxLength={128}
                aria-invalid={Boolean(passwordErrors.new)}
                aria-describedby={
                  passwordErrors.new
                    ? 'settings-new-password-error'
                    : 'settings-new-password-hint'
                }
              />
              {passwordErrors.new ? (
                <span className="field-error" id="settings-new-password-error">
                  {passwordErrors.new}
                </span>
              ) : (
                <span className="field-hint" id="settings-new-password-hint">
                  12–128 characters. Do not include your email address.
                </span>
              )}
            </div>

            <div className="field">
              <label htmlFor="settings-confirm-password">
                Confirm new password
              </label>
              <input
                id="settings-confirm-password"
                ref={confirmPasswordRef}
                type="password"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  clearPasswordFieldError('confirm');
                }}
                autoComplete="new-password"
                maxLength={128}
                aria-invalid={Boolean(passwordErrors.confirm)}
                aria-describedby={
                  passwordErrors.confirm
                    ? 'settings-confirm-password-error'
                    : undefined
                }
              />
              {passwordErrors.confirm ? (
                <span
                  className="field-error"
                  id="settings-confirm-password-error"
                >
                  {passwordErrors.confirm}
                </span>
              ) : null}
            </div>

            <div className="settings-actions">
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                aria-disabled={passwordBusy ? 'true' : undefined}
                aria-busy={passwordBusy ? 'true' : undefined}
              >
                {passwordBusy ? (
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                ) : (
                  <KeyRound size={14} aria-hidden="true" />
                )}
                {passwordBusy ? 'Updating password…' : 'Update password'}
              </button>
            </div>
          </form>

          <div className="settings-session">
            <div>
              <strong>Sign out</strong>
              <p>Sign out of this browser. Your account data stays saved.</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onSignOut}
              aria-disabled={signOutBusy ? 'true' : undefined}
              aria-busy={signOutBusy ? 'true' : undefined}
            >
              {signOutBusy ? (
                <Loader2 size={14} className="spin" aria-hidden="true" />
              ) : (
                <LogOut size={14} aria-hidden="true" />
              )}
              {signOutBusy ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </article>

        <article className="settings-panel settings-danger">
          <header className="moderation-head">
            <div>
              <h3>Delete account</h3>
              <p>This cannot be undone.</p>
            </div>
          </header>

          <div className="settings-explain">
            <p>Deleting your account removes:</p>
            <ul>
              <li>Your email address, password and sign-in sessions.</li>
              <li>Saved projects, saved resources and launch progress.</li>
              <li>
                Your project and resource suggestions and their staff notes.
              </li>
              <li>Server listings you added, with their votes and stats.</li>
            </ul>
            <p>Seed servers stay on the list.</p>
          </div>

          {deleteError ? (
            <p className="form-alert" role="alert">
              {deleteError}
            </p>
          ) : null}

          <form
            className="settings-form"
            onSubmit={handleDeleteSubmit}
            noValidate
          >
            <div className="field">
              <label htmlFor="settings-delete-password">Your password</label>
              <input
                id="settings-delete-password"
                ref={deletePasswordRef}
                type="password"
                value={deletePassword}
                onChange={(event) => {
                  setDeletePassword(event.target.value);
                  clearDeleteFieldError('password');
                }}
                autoComplete="current-password"
                maxLength={128}
                aria-invalid={Boolean(deleteErrors.password)}
                aria-describedby={
                  deleteErrors.password
                    ? 'settings-delete-password-error'
                    : undefined
                }
              />
              {deleteErrors.password ? (
                <span
                  className="field-error"
                  id="settings-delete-password-error"
                >
                  {deleteErrors.password}
                </span>
              ) : null}
            </div>

            <div className="field">
              <label htmlFor="settings-delete-confirm">
                Type {DELETE_CONFIRM_TEXT} to confirm
              </label>
              <input
                id="settings-delete-confirm"
                ref={deleteConfirmRef}
                type="text"
                value={deleteConfirm}
                onChange={(event) => {
                  setDeleteConfirm(event.target.value);
                  clearDeleteFieldError('confirm');
                }}
                placeholder={DELETE_CONFIRM_TEXT}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={20}
                aria-invalid={Boolean(deleteErrors.confirm)}
                aria-describedby={
                  deleteErrors.confirm
                    ? 'settings-delete-confirm-error'
                    : 'settings-delete-confirm-hint'
                }
              />
              {deleteErrors.confirm ? (
                <span
                  className="field-error"
                  id="settings-delete-confirm-error"
                >
                  {deleteErrors.confirm}
                </span>
              ) : (
                <span className="field-hint" id="settings-delete-confirm-hint">
                  Type DELETE in capital letters.
                </span>
              )}
            </div>

            <div className="settings-actions">
              <button
                type="submit"
                className="btn btn-danger btn-sm"
                aria-disabled={deleteBusy ? 'true' : undefined}
                aria-busy={deleteBusy ? 'true' : undefined}
              >
                {deleteBusy ? (
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                ) : (
                  <Trash2 size={14} aria-hidden="true" />
                )}
                {deleteBusy ? 'Deleting account…' : 'Delete my account'}
              </button>
            </div>
          </form>
        </article>
      </div>
    </section>
  );
}
