import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../../common/database/database.service';

import type { PriceSource } from './price-index-reader';
import type { Observation } from './price-sources';

export interface PriceIndex {
  code: string;
  source: PriceSource;
  series: string;
}

@Injectable()
export class MaterialPriceStore {
  constructor(private readonly database: DatabaseService) {}

  private get admin() {
    return this.database.getPrivilegedClient(
      'material prices: the refresh that reads public price indices and prices the catalog',
    );
  }

  async claim(): Promise<boolean> {
    const { data, error } = await this.admin.rpc('claim_material_price_refresh');
    if (error)
      throw new Error(`could not claim the material price refresh: ${error.message}`);
    return data === true;
  }

  async finish(ok: boolean, outcome: string): Promise<void> {
    const { error } = await this.admin.rpc('finish_material_price_refresh', {
      p_ok: ok,
      p_outcome: outcome,
    });
    if (error)
      throw new Error(`could not finish the material price refresh: ${error.message}`);
  }

  async indices(): Promise<PriceIndex[]> {
    const { data, error } = await this.admin
      .from('price_indices')
      .select('code, source, series')
      .order('code');
    if (error) throw new Error(`could not read the price indices: ${error.message}`);
    const rows: PriceIndex[] = data;
    return rows;
  }

  async lastStored(code: string): Promise<Observation | null> {
    const { data, error } = await this.admin
      .from('price_index_observations')
      .select('period, value')
      .eq('index_code', code)
      .order('period', { ascending: false })
      .limit(1);
    if (error)
      throw new Error(`could not read the stored values of ${code}: ${error.message}`);
    const row = (data as { period: string; value: unknown }[] | null)?.[0];
    return row ? { period: row.period, value: Number(row.value) } : null;
  }

  async save(code: string, observations: readonly Observation[]): Promise<void> {
    const fetchedAt = new Date().toISOString();
    const { error } = await this.admin.from('price_index_observations').upsert(
      observations.map((one) => ({
        index_code: code,
        period: one.period,
        value: one.value,
        fetched_at: fetchedAt,
      })),
      { onConflict: 'index_code,period' },
    );
    if (error) throw new Error(`could not store the values of ${code}: ${error.message}`);
    const { error: markError } = await this.admin
      .from('price_indices')
      .update({ last_success_at: fetchedAt, last_error: null, last_error_at: null })
      .eq('code', code);
    if (markError)
      throw new Error(`could not mark ${code} as read: ${markError.message}`);
  }

  async failed(code: string, why: string): Promise<void> {
    const { error } = await this.admin
      .from('price_indices')
      .update({ last_error: why.slice(0, 500), last_error_at: new Date().toISOString() })
      .eq('code', code);
    if (error)
      throw new Error(`could not record the failure of ${code}: ${error.message}`);
  }

  async apply(): Promise<number> {
    const { data, error } = await this.admin.rpc('apply_material_index_prices');
    if (error)
      throw new Error(`could not price the materials from the indices: ${error.message}`);
    return Number(data ?? 0);
  }
}
