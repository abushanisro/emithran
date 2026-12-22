export type ProtectedJob = 'cad-autofill' | 'apply-scenario' | 'bom-batch-create';

type Listener = (count: number) => void;

const running = new Map<number, ProtectedJob>();
const listeners = new Set<Listener>();
let nextId = 1;

function notify() {
  for (const l of listeners) l(running.size);
}

export function beginProtectedJob(job: ProtectedJob): () => void {
  const id = nextId++;
  running.set(id, job);
  notify();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    running.delete(id);
    notify();
  };
}

export async function runProtectedJob<T>(
  job: ProtectedJob,
  fn: () => Promise<T>,
): Promise<T> {
  const end = beginProtectedJob(job);
  try {
    return await fn();
  } finally {
    end();
  }
}

export function protectedJobCount(): number {
  return running.size;
}

export function subscribeProtectedJobs(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
