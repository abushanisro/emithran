type Listener = () => void;

const listeners = new Set<Listener>();

export function modelPreviewsChanged(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // a listener's failure is never the writer's
    }
  }
}

export function onModelPreviewsChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
