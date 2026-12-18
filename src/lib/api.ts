import type {
  AnalyticsResponse,
  AuthUser,
  OwnerServer,
  OwnerState,
  ServerDraft,
  ToplistResponse,
  VerificationInfo,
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(
      'Could not reach the server. Check your connection and try again.',
      0,
    );
  }

  const text = await response.text();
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
  getToplist(): Promise<ToplistResponse> {
    return request<ToplistResponse>('/api/toplist');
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
    return request<{ ok: true; message: string }>(
      '/api/auth/confirm/resend',
      {
        method: 'POST',
        body: jsonBody({ email }),
      },
    );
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

  getOwnerState(): Promise<OwnerState> {
    return request<OwnerState>('/api/owner/state');
  },

  addServer(draft: ServerDraft): Promise<{ server: OwnerServer }> {
    return request<{ server: OwnerServer }>('/api/servers', {
      method: 'POST',
      body: jsonBody(draft),
    });
  },

  claimServer(id: string): Promise<{ claim: VerificationInfo | null }> {
    return request<{ claim: VerificationInfo | null }>(
      `/api/owner/servers/${encodeId(id)}/claim`,
      { method: 'POST' },
    );
  },

  verifyServer(id: string): Promise<{ verified: boolean; serverId: string }> {
    return request<{ verified: boolean; serverId: string }>(
      `/api/owner/servers/${encodeId(id)}/verify`,
      { method: 'POST' },
    );
  },

  getAnalytics(id: string, days: 7 | 30 | 90): Promise<AnalyticsResponse> {
    return request<AnalyticsResponse>(
      `/api/owner/servers/${encodeId(id)}/analytics?days=${days}`,
    );
  },

  deleteServer(id: string): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/owner/servers/${encodeId(id)}`, {
      method: 'DELETE',
    });
  },
};
