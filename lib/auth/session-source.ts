export interface SessionSource {
  signOutThisDevice(): Promise<void>;
  onSessionChange(listener: (sessionId: string | null) => void): () => void;
}

const PROFILE_WAIT_MS = 5_000;
const END_SESSION_WAIT_MS = 3_000;

async function profileSessionId(): Promise<string | null> {
  try {
    const res = await fetch('/auth/profile', {
      cache: 'no-store',
      signal: AbortSignal.timeout(PROFILE_WAIT_MS),
    });
    if (!res.ok) return null;
    const profile = (await res.json()) as { sid?: unknown };
    return typeof profile.sid === 'string' ? profile.sid : null;
  } catch {
    return null;
  }
}

export const sessionSource: SessionSource = {
  async signOutThisDevice() {
    await fetch('/api/v1/auth/session/end', {
      method: 'POST',
      signal: AbortSignal.timeout(END_SESSION_WAIT_MS),
    }).catch(() => undefined);
    window.location.assign('/auth/logout');
    await new Promise(() => undefined);
  },
  onSessionChange(listener) {
    let last: string | null | undefined;
    const check = async () => {
      const id = await profileSessionId();
      if (id !== last) {
        last = id;
        listener(id);
      }
    };
    const onFocus = () => {
      void check();
    };
    onFocus();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  },
};
