import { useState, type MouseEvent } from 'react';
import { Bookmark, BookmarkCheck, Loader2 } from 'lucide-react';
import { useAccount } from '../context/AccountContext';
import { ApiError } from '../lib/api';
import type { SavedKind } from '../types';

interface BookmarkButtonProps {
  kind: SavedKind;
  id: string;
  label: string;
  showLabel?: boolean;
  className?: string;
}

export function BookmarkButton({
  kind,
  id,
  label,
  showLabel = false,
  className = '',
}: BookmarkButtonProps) {
  const { saved, saveItem, removeItem, loading, ready } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = kind === 'project' ? saved.projects : saved.resources;
  const active = list.includes(id);
  const blocked = !ready;
  const unavailable = busy || blocked;
  const spinning = busy || loading;

  async function handleToggle(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || loading || blocked) return;

    setBusy(true);
    setError(null);
    try {
      if (active) {
        await removeItem(kind, id);
      } else {
        await saveItem(kind, id);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not update saved items. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const actionLabel = loading
    ? `Loading saved items for ${label}`
    : blocked
      ? `Saved items unavailable for ${label}`
      : active
        ? `Remove ${label} from My Stack`
        : `Save ${label} to My Stack`;
  const accessibleLabel =
    loading || blocked ? actionLabel : (error ?? actionLabel);

  return (
    <button
      type="button"
      className={`bookmark-btn${active ? ' active' : ''}${showLabel ? ' bookmark-btn-labeled' : ''}${className ? ` ${className}` : ''}`}
      aria-pressed={active}
      aria-label={accessibleLabel}
      aria-disabled={unavailable ? 'true' : undefined}
      aria-busy={spinning ? 'true' : undefined}
      title={accessibleLabel}
      onClick={handleToggle}
    >
      {spinning ? (
        <Loader2 size={16} className="spin" aria-hidden="true" />
      ) : active ? (
        <BookmarkCheck size={17} aria-hidden="true" />
      ) : (
        <Bookmark size={17} aria-hidden="true" />
      )}
      {showLabel ? (
        <span>
          {loading
            ? 'Loading saved items…'
            : blocked
              ? 'Saved items unavailable'
              : error
                ? 'Try again'
                : active
                  ? 'Saved in My Stack'
                  : 'Save to My Stack'}
        </span>
      ) : null}
    </button>
  );
}
