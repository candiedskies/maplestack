import type { SubmissionKind, SubmissionStatus } from '../types.ts';
import { toHttpUrl } from './format.ts';

export interface NormalizedRepo {
  repo: string;
  key: string;
}

export interface NormalizedResourceUrl {
  url: string;
  key: string;
}

export function normalizeGitHubRepo(value: string): NormalizedRepo | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  let path = trimmed;
  if (/^(?:https?:\/\/|(?:www\.)?github\.com\/)/i.test(trimmed)) {
    const candidate = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    path = url.pathname;
  }

  if (/[?#]/.test(path) || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  const segments = path.replace(/^\/+|\/+$/g, '').split('/');
  if (segments.length !== 2) return null;

  const owner = segments[0] ?? '';
  let name = segments[1] ?? '';
  if (name.toLowerCase().endsWith('.git')) name = name.slice(0, -4);

  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === '.' || name === '..') {
    return null;
  }

  const repo = `${owner}/${name}`;
  return { repo, key: repo.toLowerCase() };
}

export function normalizeResourceUrl(
  value: string,
): NormalizedResourceUrl | null {
  const normalized = toHttpUrl(value);
  if (!normalized) return null;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  if (url.pathname !== '/') {
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  }
  const clean = url.toString();
  return { url: clean, key: clean.toLowerCase() };
}

export const SUBMISSION_KIND_LABEL: Record<SubmissionKind, string> = {
  project: 'Project suggestion',
  resource: 'Resource suggestion',
};

export const SUBMISSION_STATUS_LABEL: Record<SubmissionStatus, string> = {
  pending: 'Pending review',
  approved: 'Approved',
  rejected: 'Rejected',
};

export function submissionTitle(
  kind: SubmissionKind,
  payload: Record<string, unknown>,
  targetKey: string,
): string {
  const value = kind === 'project' ? payload.name : payload.title;
  return typeof value === 'string' && value.trim() ? value : targetKey;
}

export function submissionDetail(
  kind: SubmissionKind,
  payload: Record<string, unknown>,
  targetKey: string,
): string {
  const reference =
    kind === 'project'
      ? typeof payload.repo === 'string'
        ? payload.repo
        : targetKey
      : typeof payload.url === 'string'
        ? payload.url
        : targetKey;
  const category =
    typeof payload.category === 'string' ? payload.category : '';
  return [reference, category].filter(Boolean).join(' · ');
}

export function submissionSummary(payload: Record<string, unknown>): string {
  const value =
    typeof payload.summary === 'string'
      ? payload.summary
      : payload.description;
  return typeof value === 'string' ? value : '';
}

export function submissionNotes(payload: Record<string, unknown>): string {
  return typeof payload.notes === 'string' ? payload.notes : '';
}
