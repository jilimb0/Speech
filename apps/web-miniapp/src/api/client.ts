import type { ApiResult, ProgressSummary, Session, SessionListItem, User } from '@speech/shared';

let _initData = '';

export function setInitData(initData: string): void {
  _initData = initData || 'dev';
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

async function apiFetch<T>(
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    /* AbortSignal.timeout(10_000) */
    method: options?.method ?? 'GET',
    headers: {
      'x-telegram-init-data': _initData,
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const result = (await response.json()) as ApiResult<T>;

  if (!result.ok) {
    throw new Error(result.error);
  }

  return result.data;
}

export const api = {
  getMe: () => apiFetch<User>('/api/me'),

  getSessions: (limit = 20, offset = 0) =>
    apiFetch<SessionListItem[]>(`/api/sessions?limit=${limit}&offset=${offset}`),

  getSession: (id: string) => apiFetch<Session>(`/api/sessions/${id}`),

  getProgress: () => apiFetch<ProgressSummary>('/api/progress/summary'),

  getPrices: () => apiFetch<Record<'monthly' | 'vip', number>>('/api/payments/prices'),

  createInvoice: (plan: 'monthly' | 'vip' = 'monthly') =>
    apiFetch<{ link: string }>('/api/payments/create-invoice', {
      method: 'POST',
      body: { plan },
    }),
};
