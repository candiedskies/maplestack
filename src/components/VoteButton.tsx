import { Check, Plus } from 'lucide-react';
import { VOTE_COOLDOWN_MS } from '../data/servers';
import { timeUntil } from '../lib/format';

interface VoteButtonProps {
  serverName: string;
  votedAt?: string;
  now: number;
  cooldownMs?: number;
  compact?: boolean;
  busy?: boolean;
  onVote: () => void;
}

export function VoteButton({
  serverName,
  votedAt,
  now,
  cooldownMs = VOTE_COOLDOWN_MS,
  compact = false,
  busy = false,
  onVote,
}: VoteButtonProps) {
  const eligibleAt = votedAt ? new Date(votedAt).getTime() + cooldownMs : 0;
  const cooling = eligibleAt > now;
  const remaining = cooling
    ? timeUntil(new Date(eligibleAt).toISOString(), now)
    : '';

  if (cooling) {
    return (
      <button
        type="button"
        className={`btn btn-sm vote-btn voted${compact ? ' vote-btn-compact' : ''}`}
        aria-disabled="true"
        title={`You can vote for ${serverName} again in ${remaining}`}
        aria-label={`Voted for ${serverName}. You can vote again in ${remaining}.`}
        onClick={onVote}
      >
        <Check size={15} strokeWidth={2.8} aria-hidden="true" />
        Voted
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`btn btn-primary btn-sm vote-btn${compact ? ' vote-btn-compact' : ''}`}
      onClick={() => {
        if (!busy) onVote();
      }}
      aria-disabled={busy ? 'true' : undefined}
      aria-busy={busy ? 'true' : undefined}
      aria-label={
        busy ? `Casting vote for ${serverName}` : `Vote for ${serverName}`
      }
    >
      <Plus size={15} strokeWidth={2.8} aria-hidden="true" />
      {busy ? 'Voting…' : 'Vote +1'}
    </button>
  );
}
