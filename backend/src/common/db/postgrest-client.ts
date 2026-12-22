import { PostgrestClient } from '@supabase/postgrest-js';

export type DbClient = PostgrestClient;

export function createDbClient(
  baseUrl: string,
  token: string | (() => string),
): DbClient {
  const url = baseUrl.replace(/\/+$/, '');
  if (typeof token === 'string')
    return new PostgrestClient(url, { headers: { Authorization: `Bearer ${token}` } });
  return new PostgrestClient(url, {
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token()}`);
      return fetch(input, { ...init, headers });
    },
  });
}
