import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestAuth {
  accessToken: string;
  userId: string;
  organizationId?: string;
  ip?: string;
  requestId?: string;
}

const storage = new AsyncLocalStorage<RequestAuth>();

export function runWithRequestAuth<T>(auth: RequestAuth, fn: () => T): T {
  return storage.run(auth, fn);
}

export function currentRequestAuth(): RequestAuth | undefined {
  return storage.getStore();
}
