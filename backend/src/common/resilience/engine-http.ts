import { setTimeout as sleep } from 'node:timers/promises';

import axios, { isAxiosError, type AxiosAdapter } from 'axios';

import { breakerFor, CAD_ENGINE, isServiceUnavailable } from './circuit-breaker';

const transport: AxiosAdapter = axios.getAdapter(axios.defaults.adapter);

const RETRY_DELAYS_MS = [15_000, 20_000, 30_000];
const MAX_RETRY_AFTER_MS = 60_000;

export function engineMayAnswerLater(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return (
    typeof status !== 'number' ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

export async function retryOnRateLimit<T>(
  attempt: () => Promise<T>,
  delaysMs: readonly number[] = RETRY_DELAYS_MS,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await attempt();
    } catch (error) {
      if (
        !isAxiosError(error) ||
        error.response?.status !== 429 ||
        retry >= delaysMs.length
      )
        throw error;
      const retryAfterS = Number(error.response.headers['retry-after']);
      await wait(
        retryAfterS > 0
          ? Math.min(retryAfterS * 1000, MAX_RETRY_AFTER_MS)
          : delaysMs[retry],
      );
    }
  }
}

interface MultipartBody {
  getBuffer(): Buffer;
  getHeaders(): Record<string, string>;
}

const isMultipart = (data: unknown): data is MultipartBody =>
  typeof data === 'object' &&
  data !== null &&
  typeof (data as MultipartBody).getBuffer === 'function';

export interface EngineWatch {
  fromTimeoutMs: number;
  everyMs: number;
  probeTimeoutMs: number;
  silentMs: number;
}

function envMs(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const engineWatch = (): EngineWatch => {
  const silentMs = envMs('ENGINE_SILENT_MS', 90_000);
  return {
    fromTimeoutMs: 60_000,
    everyMs: envMs('ENGINE_WATCH_EVERY_MS', 10_000),
    probeTimeoutMs: Math.min(5_000, silentMs),
    silentMs,
  };
};

export class EngineSilentError extends Error {
  readonly code = 'ENGINE_SILENT';
  constructor(readonly silentMs: number) {
    super(`the CAD engine has not answered for ${Math.round(silentMs / 1000)} s`);
    this.name = 'EngineSilentError';
  }
}

export async function watched<T>(
  call: (signal: AbortSignal) => Promise<T>,
  answers: () => Promise<boolean>,
  watch: EngineWatch,
  now: () => number = Date.now,
): Promise<T> {
  const ending = new AbortController();
  let heardAt = now();
  const ended: { silent: EngineSilentError | null } = { silent: null };
  let asking = false;
  const timer = setInterval(() => {
    if (asking) return;
    asking = true;
    void answers()
      .then(
        (heard) => heard,
        () => false,
      )
      .then((heard) => {
        asking = false;
        if (heard) heardAt = now();
        else if (!ended.silent && now() - heardAt >= watch.silentMs) {
          ended.silent = new EngineSilentError(now() - heardAt);
          ending.abort(ended.silent);
        }
      });
  }, watch.everyMs);
  timer.unref();
  try {
    return await call(ending.signal);
  } catch (error) {
    throw ended.silent ?? error;
  } finally {
    clearInterval(timer);
  }
}

async function engineAnswers(
  url: string,
  headers: Record<string, unknown>,
  timeoutMs: number,
): Promise<boolean> {
  const apiKey = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === 'x-api-key',
  )?.[1];
  await axios.get(new URL('/health', url).toString(), {
    adapter: transport,
    timeout: timeoutMs,
    validateStatus: () => true,
    ...(typeof apiKey === 'string' ? { headers: { 'X-API-Key': apiKey } } : {}),
  });
  return true;
}

const sent: AxiosAdapter = (config) => {
  const watch = engineWatch();
  const url = config.url ? axios.getUri(config) : '';
  if (
    !/^https?:/i.test(url) ||
    !(typeof config.timeout === 'number' && config.timeout >= watch.fromTimeoutMs)
  )
    return transport(config);
  const own = config.signal as AbortSignal | undefined;
  return watched(
    (signal) =>
      transport({ ...config, signal: own ? AbortSignal.any([own, signal]) : signal }),
    () =>
      engineAnswers(
        url,
        config.headers.toJSON() as Record<string, unknown>,
        watch.probeTimeoutMs,
      ),
    watch,
  );
};

export const cadEngineHttp = axios.create({
  adapter: (config) => {
    const send = () =>
      breakerFor(CAD_ENGINE).exec(() => sent(config), isServiceUnavailable);
    if (!isMultipart(config.data)) return retryOnRateLimit(send);
    try {
      const form = config.data;
      config.headers.set(form.getHeaders());
      config.data = form.getBuffer();
    } catch {
      return send();
    }
    return retryOnRateLimit(send);
  },
});
