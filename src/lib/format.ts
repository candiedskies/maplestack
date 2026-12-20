import type { ProjectStatus, RepoStats } from '../types';

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

export function formatCompact(value: number): string {
  if (value >= 10000) {
    return new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }
  return formatNumber(value);
}

export function formatOnline(value: number | null): string {
  if (value === null) return '—';
  if (value >= 1000) {
    const rounded = Math.round((value / 1000) * 10) / 10;
    return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}K`;
  }
  return formatNumber(value);
}

export function formatDate(
  iso: string | undefined,
  options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  },
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    ...options,
  }).format(date);
}

export function formatRelative(
  iso: string | undefined,
  from: string | number | Date,
): string {
  if (!iso) return '—';
  const target = new Date(iso).getTime();
  const reference = new Date(from).getTime();
  if (!Number.isFinite(target) || !Number.isFinite(reference)) return '—';
  const diff = Math.max(0, reference - target);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

export function timeUntil(iso: string, now: number = Date.now()): string {
  const target = new Date(iso).getTime();
  if (!Number.isFinite(target)) return 'now';
  const remaining = target - now;
  if (remaining <= 0) return 'now';
  const totalMinutes = Math.ceil(remaining / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 1) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatLicense(license: string | null): string {
  if (!license) return 'No license';
  if (license === 'NOASSERTION') return 'Other / custom';
  return license;
}

export function getProjectStatus(
  stats: RepoStats,
  syncedAt: string,
): ProjectStatus {
  if (stats.archived) return 'archived';
  const synced = new Date(syncedAt).getTime();
  const pushed = new Date(stats.pushedAt).getTime();
  if (!Number.isFinite(synced) || !Number.isFinite(pushed)) return 'quiet';
  const days = (synced - pushed) / 86400000;
  if (days <= 120) return 'active';
  if (days <= 365) return 'recent';
  return 'quiet';
}

export function statusHint(status: ProjectStatus): string {
  switch (status) {
    case 'archived':
      return 'Archived on GitHub';
    case 'active':
      return 'Pushed within 120 days of the sync';
    case 'recent':
      return 'Pushed within a year of the sync';
    default:
      return 'No push in the year before the sync';
  }
}

export function toHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const isHttp = /^https?:\/\//i.test(trimmed);
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const looksLikeHostPort = /^[^/?#\s]+:\d+(?:[/?#]|$)/.test(trimmed);
  if (hasScheme && !isHttp && !looksLikeHostPort) return null;
  const candidate = isHttp ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
