import { useEffect, useRef } from 'react';
import { correlationManager, generateCorrelationContext } from '../utils/tracing';

export function useCorrelationContext(userId?: string) {
  const initialized = useRef(false);
  const sessionId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!initialized.current) {
      if (!sessionId.current) {
        sessionId.current = generateSessionId();
      }

      const context = generateCorrelationContext({
        sessionId: sessionId.current,
        ...(userId !== undefined ? { userId } : {}),
      });

      initialized.current = true;

      try {
        sessionStorage.setItem(
          'correlationContext',
          JSON.stringify({
            sessionId: sessionId.current,
            traceId: context.trace.traceId,
            correlationId: context.correlationId,
          }),
        );
      } catch (error) {
        // Ignore storage errors
      }
    }
  }, [userId]);

  useEffect(() => {
    if (initialized.current && userId) {
      const current = correlationManager.get();
      if (current && current.userId !== userId) {
        generateCorrelationContext({
          ...(sessionId.current !== undefined ? { sessionId: sessionId.current } : {}),
          userId,
        });
      }
    }
  }, [userId]);

  return {
    isInitialized: initialized.current,
    sessionId: sessionId.current,
    getContext: () => correlationManager.get(),
    getHeaders: () => correlationManager.getHeaders(),
  };
}

function generateSessionId(): string {
  try {
    const stored = sessionStorage.getItem('correlationContext');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed.sessionId) {
        return parsed.sessionId;
      }
    }
  } catch (error) {
    // Ignore parsing errors
  }

  const timestamp = Date.now().toString(36);
  const random = crypto.randomUUID().slice(0, 8);
  return `ses_${timestamp}_${random}`;
}
