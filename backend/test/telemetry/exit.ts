import * as http from 'http';
import * as https from 'https';

export async function finish(code = 0, failsafeMs = 15_000): Promise<void> {
  process.exitCode = code;
  http.globalAgent.destroy();
  https.globalAgent.destroy();
  try {
    const dispatcher = (
      globalThis as Record<symbol, { close?: () => Promise<void> } | undefined>
    )[Symbol.for('undici.globalDispatcher.1')];
    await dispatcher?.close?.();
  } catch {
    // nothing left to close
  }
  setTimeout(() => process.exit(code), failsafeMs).unref();
}
