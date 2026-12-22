const AI_USAGE_EVENT = 'emithran:ai-usage';

export function notifyAiUsage(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(AI_USAGE_EVENT));
}

export function onAiUsage(listener: () => void): () => void {
  window.addEventListener(AI_USAGE_EVENT, listener);
  return () => {
    window.removeEventListener(AI_USAGE_EVENT, listener);
  };
}

export function spendingAi<T>(call: Promise<T>): Promise<T> {
  return call.finally(notifyAiUsage);
}
