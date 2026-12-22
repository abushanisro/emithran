import * as path from 'node:path';
import { Worker } from 'node:worker_threads';

import {
  BadRequestException,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';

import {
  type ArchiveLimits,
  type ExpandedArchive,
  type PickLimits,
  type PickedArchive,
} from '../archive/expand-archive';
import { xlsxZipLimits } from '../archive/xlsx-limits';
import { TryAgainLaterException } from '../http/try-again-later.exception';
import { currentRequestAuth } from '../request-context/request-auth-context';
import { RESOURCE_LIMITS, type HeavyWorkLimits } from '../resource-limits';
import { workbookFromData } from './workbook-data';

import type { HeavyResult, HeavyTask } from './heavy-tasks';
import type * as ExcelJS from 'exceljs';

export class HeavyWorkSlots {
  private running = 0;
  private readonly perTenant = new Map<string, number>();

  constructor(
    private readonly limits: Pick<
      HeavyWorkLimits,
      'maxConcurrent' | 'maxPerTenant' | 'retryAfterSeconds'
    >,
    private readonly messages = {
      tenant: 'Another file of yours is still being read. Try again shortly.',
      server: 'The server is reading other files. Try again shortly.',
    },
  ) {}

  acquire(tenant: string): () => void {
    const mine = this.perTenant.get(tenant) ?? 0;
    if (mine >= this.limits.maxPerTenant) {
      throw new TryAgainLaterException(
        HttpStatus.TOO_MANY_REQUESTS,
        this.messages.tenant,
        this.limits.retryAfterSeconds,
      );
    }
    if (this.running >= this.limits.maxConcurrent) {
      throw new TryAgainLaterException(
        HttpStatus.SERVICE_UNAVAILABLE,
        this.messages.server,
        this.limits.retryAfterSeconds,
      );
    }
    this.running++;
    this.perTenant.set(tenant, mine + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.running--;
      const left = (this.perTenant.get(tenant) ?? 1) - 1;
      if (left > 0) this.perTenant.set(tenant, left);
      else this.perTenant.delete(tenant);
    };
  }
}

const slots = new HeavyWorkSlots(RESOURCE_LIMITS.heavyWork);

export function currentTenant(): string {
  const auth = currentRequestAuth();
  if (auth?.organizationId) return `org:${auth.organizationId}`;
  if (auth?.userId) return `user:${auth.userId}`;
  throw new Error('Heavy work must run inside an authenticated request.');
}

export async function withHeavyWorkSlot<T>(
  fn: () => Promise<T>,
  slotPool: HeavyWorkSlots = slots,
): Promise<T> {
  const release = slotPool.acquire(currentTenant());
  try {
    return await fn();
  } finally {
    release();
  }
}

const WORKER_FILE = path.join(__dirname, `heavy-work.worker${path.extname(__filename)}`);
const WORKER_EXEC_ARGV =
  path.extname(__filename) === '.ts'
    ? ['--require', 'ts-node/register/transpile-only']
    : undefined;

const tooBig = () =>
  new PayloadTooLargeException(
    'The file needs more memory or time to read than this server allows. Split it into smaller files.',
  );

export function runInWorker(
  task: HeavyTask,
  limits: Pick<HeavyWorkLimits, 'workerHeapMb' | 'timeoutMs'> = RESOURCE_LIMITS.heavyWork,
): Promise<HeavyResult> {
  return new Promise<HeavyResult>((resolve, reject) => {
    const worker = new Worker(WORKER_FILE, {
      workerData: task,
      execArgv: WORKER_EXEC_ARGV,
      resourceLimits: { maxOldGenerationSizeMb: limits.workerHeapMb },
    });
    let settled = false;
    const settle = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      void worker.terminate();
      outcome();
    };
    const deadline = setTimeout(() => {
      settle(() => {
        reject(tooBig());
      });
    }, limits.timeoutMs);
    worker.once('message', (result: HeavyResult) => {
      settle(() => {
        resolve(result);
      });
    });
    worker.once('error', (error: Error & { code?: string }) => {
      settle(() => {
        reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooBig() : error);
      });
    });
    worker.once('exit', (code) => {
      settle(() => {
        reject(
          new Error(`Heavy-work worker stopped (exit code ${code}) without a result.`),
        );
      });
    });
  });
}

export function readWorkbook(
  bytes: Buffer,
  limits = xlsxZipLimits(),
): Promise<ExcelJS.Workbook> {
  return withHeavyWorkSlot(() => readWorkbookInWorker(bytes, limits));
}

export async function readWorkbookInWorker(
  bytes: Buffer,
  limits = xlsxZipLimits(),
): Promise<ExcelJS.Workbook> {
  const result = await runInWorker({ kind: 'workbook', bytes, limits });
  if (result.kind !== 'workbook')
    throw new Error('Heavy-work worker answered a workbook with something else.');
  if (!result.ok) throw new BadRequestException(result.message);
  return workbookFromData(result.sheets);
}

export async function expandArchiveInWorker(
  name: string,
  bytes: Buffer,
  limits: ArchiveLimits,
): Promise<ExpandedArchive> {
  const result = await runInWorker({ kind: 'archive', name, bytes, limits });
  if (result.kind !== 'archive')
    throw new Error('Heavy-work worker answered an archive with something else.');
  const { archive } = result;
  if (!archive.ok) return archive;
  const entries = archive.entries.map((e) => ({
    ...e,
    bytes: Buffer.from(e.bytes.buffer, e.bytes.byteOffset, e.bytes.byteLength),
  }));
  return { ...archive, entries };
}

export async function pickFromArchiveInWorker(
  bytes: Buffer,
  limits: PickLimits,
): Promise<PickedArchive> {
  const result = await runInWorker({ kind: 'archive-pick', bytes, limits });
  if (result.kind !== 'archive-pick')
    throw new Error(
      'Heavy-work worker answered a pick from an archive with something else.',
    );
  const { archive } = result;
  if (!archive.ok) return archive;
  return {
    ...archive,
    picked: archive.picked.map((e) => ({
      ...e,
      bytes: Buffer.from(e.bytes.buffer, e.bytes.byteOffset, e.bytes.byteLength),
    })),
  };
}
