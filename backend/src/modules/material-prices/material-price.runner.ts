import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import { MaterialPriceStore, type PriceIndex } from './material-price.store';
import { PriceIndexReader, type PriceSource } from './price-index-reader';
import { whyNotStorable } from './price-sources';
import { recordJobDuration } from '../../telemetry/metrics';

const CHECK_MS = 60 * 60 * 1000;
const FIRST_CHECK_MS = 60_000;
const QUEUE = 'material_price';

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

@Injectable()
export class MaterialPriceRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaterialPriceRunner.name);
  private timer?: NodeJS.Timeout;
  private firstCheck?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly store: MaterialPriceStore,
    private readonly reader: PriceIndexReader,
  ) {}

  private get off(): boolean {
    return process.env.MATERIAL_PRICE_RUNNER === 'off';
  }

  onModuleInit(): void {
    if (this.off) return;
    this.timer = setInterval(() => void this.tick(), CHECK_MS);
    this.firstCheck = setTimeout(() => void this.tick(), FIRST_CHECK_MS);
    this.timer.unref();
    this.firstCheck.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    clearTimeout(this.firstCheck);
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (await this.store.claim()) await this.refresh();
    } catch (error) {
      this.logger.error(`Material price refresh: ${messageOf(error)}`);
    } finally {
      this.busy = false;
    }
  }

  async refresh(): Promise<{ read: number; failed: string[]; changed: number }> {
    const started = process.hrtime.bigint();
    const failed: string[] = [];
    const close = async (outcome: string) => {
      await this.store.finish(failed.length === 0, outcome).catch((error: unknown) => {
        this.logger.error(
          `Material price refresh could not be closed: ${messageOf(error)}`,
        );
      });
      try {
        recordJobDuration(
          Number(process.hrtime.bigint() - started) / 1e9,
          QUEUE,
          failed.length ? 'error' : 'ok',
        );
      } catch {
        /* a metric that cannot be recorded must not fail the refresh */
      }
    };
    try {
      let read = 0;
      const bySource = new Map<PriceSource, PriceIndex[]>();
      for (const index of await this.store.indices())
        bySource.set(index.source, [...(bySource.get(index.source) ?? []), index]);
      for (const [source, indices] of bySource) {
        const results = await this.readSource(source, indices);
        read += results.read;
        failed.push(...results.failed);
      }
      const changed = await this.store.apply();
      const outcome = `${read} indices read, ${changed} prices changed${failed.length ? `; not read: ${failed.join('; ')}` : ''}`;
      if (failed.length) this.logger.warn(`Material price refresh: ${outcome}`);
      else this.logger.log(`Material price refresh: ${outcome}`);
      await close(outcome);
      return { read, failed, changed };
    } catch (error) {
      failed.push(messageOf(error));
      await close(`stopped: ${messageOf(error)}`);
      throw error;
    }
  }

  private async readSource(
    source: PriceSource,
    indices: readonly PriceIndex[],
  ): Promise<{ read: number; failed: string[] }> {
    const failed: string[] = [];
    let read = 0;
    const fail = async (index: PriceIndex, why: string) => {
      failed.push(`${index.code} (${why})`);
      await this.store.failed(index.code, why);
    };
    let values: Awaited<ReturnType<PriceIndexReader['read']>>;
    try {
      values = await this.reader.read(
        source,
        indices.map((index) => index.series),
      );
    } catch (error) {
      for (const index of indices) await fail(index, messageOf(error));
      return { read, failed };
    }
    for (const index of indices) {
      const observations = values.get(index.series) ?? [];
      const why = whyNotStorable(
        observations,
        await this.store.lastStored(index.code),
        new Date(),
      );
      if (why) {
        await fail(index, why);
        continue;
      }
      await this.store.save(index.code, observations);
      read += 1;
    }
    return { read, failed };
  }
}
