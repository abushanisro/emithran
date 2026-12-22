import { parentPort, workerData } from 'node:worker_threads';

import { runHeavyTask, transferables, type HeavyTask } from './heavy-tasks';

void runHeavyTask(workerData as HeavyTask).then((result) =>
  parentPort?.postMessage(result, transferables(result)),
);
