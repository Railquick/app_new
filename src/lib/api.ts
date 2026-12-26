import { getAuthHeaders } from './supabase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export function resolveApiUrl(input: string): string {
  if (!API_BASE) return input;
  if (/^https?:\/\//i.test(input)) return input;
  return input.startsWith('/') ? `${API_BASE}${input}` : `${API_BASE}/${input}`;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const baseHeaders: Record<string, string> = {};
  if (init.headers) {
    new Headers(init.headers).forEach((v, k) => {
      baseHeaders[k] = v;
    });
  }
  const authHeaders = await getAuthHeaders(baseHeaders);
  if (
    import.meta.env.DEV &&
    !authHeaders.Authorization
  ) {
    authHeaders['x-dev-preview'] = '1';
  }
  return fetch(resolveApiUrl(input), {
    ...init,
    headers: authHeaders,
  });
}
