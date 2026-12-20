import type {
  AccountServer,
  AccountState,
  AccountSubmission,
  AnalyticsResponse,
  AuthUser,
  DiscoveredProjectCandidate,
  DiscoveryScanSummary,
  ModerationSubmission,
  Project,
  ProjectCandidateStatus,
  ProjectCandidatesResponse,
  PublicServer,
  SavedKind,
  ServerDraft,
  SubmissionDraft,
  SubmissionStatus,
  ToplistResponse,
  VoteResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ApiRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15000;

export function isAbortError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'aborted';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: ApiRequestOptions = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  const timeoutSignal = AbortSignal.timeout(
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  let response: Response;
  let text: string;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
      signal,
    });
    text = await response.text();
  } catch (error) {
    if (options.signal?.aborted) {
      throw new ApiError('Request cancelled.', 0, 'aborted');
    }
    const name =
      error instanceof DOMException || error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new ApiError(
        'The server took too long to respond. Try again.',
        0,
        'timeout',
      );
    }
    throw new ApiError(
      'Could not reach the server. Check your connection and try again.',
      0,
    );
  }

  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const body = isRecord(data) ? data : null;
    const message =
      typeof body?.error === 'string' && body.error
        ? body.error
        : `Request failed (${response.status}). Try again.`;
    const code = typeof body?.code === 'string' ? body.code : undefined;
    const retryAfterSeconds =
      typeof body?.retryAfterSeconds === 'number'
        ? body.retryAfterSeconds
        : undefined;
    throw new ApiError(message, response.status, code, retryAfterSeconds);
  }

  return data as T;
}

function jsonBody(payload: unknown): string {
  return JSON.stringify(payload);
}

function encodeId(id: string): string {
  return encodeURIComponent(id);
}

export const api = {
  getProjects(
    options: ApiRequestOptions = {},
  ): Promise<{ projects: Project[] }> {
    return request<{ projects: Project[] }>('/api/projects', {}, options);
  },

  getToplist(options: ApiRequestOptions = {}): Promise<ToplistResponse> {
    return request<ToplistResponse>('/api/toplist', {}, options);
  },

  trackToplistView(): Promise<{ ok: true }> {
    return request<{ ok: true }>('/api/toplist/view', { method: 'POST' });
  },

  vote(id: string): Promise<VoteResponse> {
    return request<VoteResponse>(`/api/servers/${encodeId(id)}/vote`, {
      method: 'POST',
    });
  },

  register(email: string, password: string): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: jsonBody({ email, password }),
    });
  },

  login(email: string, password: string): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: jsonBody({ email, password }),
    });
  },

  logout(): Promise<{ ok: true }> {
    return request<{ ok: true }>('/api/auth/logout', { method: 'POST' });
  },

  confirmEmail(token: string): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/api/auth/confirm', {
      method: 'POST',
      body: jsonBody({ token }),
    });
  },

  resendConfirmation(email: string): Promise<{ ok: true; message: string }> {
    return request<{ ok: true; message: string }>('/api/auth/confirm/resend', {
      method: 'POST',
      body: jsonBody({ email }),
    });
  },

  forgotPassword(email: string): Promise<{ ok: true; message: string }> {
    return request<{ ok: true; message: string }>('/api/auth/password/forgot', {
      method: 'POST',
      body: jsonBody({ email }),
    });
  },

  resetPassword(token: string, password: string): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/api/auth/password/reset', {
      method: 'POST',
      body: jsonBody({ token, password }),
    });
  },

  getAccountState(options: ApiRequestOptions = {}): Promise<AccountState> {
    return request<AccountState>('/api/account/state', {}, options);
  },

  mergeAccount(payload: {
    projects: string[];
    resources: string[];
    progress: string[];
  }): Promise<AccountState> {
    return request<AccountState>('/api/account/merge', {
      method: 'POST',
      body: jsonBody(payload),
    });
  },

  addSavedItem(kind: SavedKind, id: string): Promise<AccountState> {
    return request<AccountState>(
      `/api/account/saved/${encodeId(kind)}/${encodeId(id)}`,
      { method: 'PUT' },
    );
  },

  removeSavedItem(kind: SavedKind, id: string): Promise<AccountState> {
    return request<AccountState>(
      `/api/account/saved/${encodeId(kind)}/${encodeId(id)}`,
      { method: 'DELETE' },
    );
  },

  setStep(stepId: string): Promise<AccountState> {
    return request<AccountState>(`/api/account/progress/${encodeId(stepId)}`, {
      method: 'PUT',
    });
  },

  clearStep(stepId: string): Promise<AccountState> {
    return request<AccountState>(`/api/account/progress/${encodeId(stepId)}`, {
      method: 'DELETE',
    });
  },

  changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ ok: true }> {
    return request<{ ok: true }>('/api/account/password', {
      method: 'POST',
      body: jsonBody({ currentPassword, newPassword }),
    });
  },

  deleteAccount(password: string): Promise<{ ok: true }> {
    return request<{ ok: true }>('/api/account', {
      method: 'DELETE',
      body: jsonBody({ password }),
    });
  },

  createSubmission(draft: SubmissionDraft): Promise<AccountSubmission> {
    return request<AccountSubmission>('/api/account/submissions', {
      method: 'POST',
      body: jsonBody(draft),
    });
  },

  getAdminSubmissions(
    status?: SubmissionStatus,
    options: ApiRequestOptions = {},
  ): Promise<{ submissions: ModerationSubmission[] }> {
    const query = status ? `?status=${encodeId(status)}` : '';
    return request<{ submissions: ModerationSubmission[] }>(
      `/api/admin/submissions${query}`,
      {},
      options,
    );
  },

  reviewSubmission(
    id: string,
    input: { status: 'approved' | 'rejected'; staffNote?: string },
  ): Promise<ModerationSubmission> {
    return request<ModerationSubmission>(
      `/api/admin/submissions/${encodeId(id)}`,
      { method: 'PATCH', body: jsonBody(input) },
    );
  },

  getAdminProjectCandidates(
    status?: ProjectCandidateStatus,
    options: ApiRequestOptions = {},
  ): Promise<ProjectCandidatesResponse> {
    const query = status ? `?status=${encodeId(status)}` : '';
    return request<ProjectCandidatesResponse>(
      `/api/admin/project-candidates${query}`,
      {},
      options,
    );
  },

  scanProjectCandidates(): Promise<{ scan: DiscoveryScanSummary }> {
    return request<{ scan: DiscoveryScanSummary }>(
      '/api/admin/project-candidates/scan',
      { method: 'POST' },
    );
  },

  reviewProjectCandidate(
    id: string,
    input: {
      status: 'approved' | 'rejected';
      category?: DiscoveredProjectCandidate['category'];
    },
  ): Promise<DiscoveredProjectCandidate> {
    return request<DiscoveredProjectCandidate>(
      `/api/admin/project-candidates/${encodeId(id)}`,
      { method: 'PATCH', body: jsonBody(input) },
    );
  },

  getAdminServers(
    options: ApiRequestOptions = {},
  ): Promise<{ servers: AccountServer[] }> {
    return request<{ servers: AccountServer[] }>(
      '/api/admin/servers',
      {},
      options,
    );
  },

  setServerVisibility(id: string, hidden: boolean): Promise<AccountServer> {
    return request<AccountServer>(
      `/api/admin/servers/${encodeId(id)}/visibility`,
      { method: 'PATCH', body: jsonBody({ hidden }) },
    );
  },

  deleteServerAsAdmin(id: string): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/admin/servers/${encodeId(id)}`, {
      method: 'DELETE',
    });
  },

  addServer(draft: ServerDraft): Promise<PublicServer> {
    return request<PublicServer>('/api/servers', {
      method: 'POST',
      body: jsonBody(draft),
    });
  },

  updateServer(id: string, draft: ServerDraft): Promise<PublicServer> {
    return request<PublicServer>(`/api/account/servers/${encodeId(id)}`, {
      method: 'PATCH',
      body: jsonBody(draft),
    });
  },

  getAnalytics(
    id: string,
    days: 7 | 30 | 90,
    options: ApiRequestOptions = {},
  ): Promise<AnalyticsResponse> {
    return request<AnalyticsResponse>(
      `/api/account/servers/${encodeId(id)}/analytics?days=${days}`,
      {},
      options,
    );
  },

  deleteServer(id: string): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/account/servers/${encodeId(id)}`, {
      method: 'DELETE',
    });
  },
};
