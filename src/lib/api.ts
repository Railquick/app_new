import { getAuthHeaders } from './supabase';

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
  return fetch(input, {
    ...init,
    headers: authHeaders,
  });
}
