import {
  Injectable,
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../common/database/database.service';
import {
  ExchangeRateService,
  organizationIdOf,
} from '../../common/exchange-rate/exchange-rate.service';
import { readSellingPriceSettings } from './cost-aggregation.service';
import { LOCATION_INFO } from '../bom-items/costing/shared/core/location-info';
import {
  MACHINE_RATE_COLUMNS,
  machineRateUsd,
  type MachineRateColumns,
} from '../bom-items/costing/shared/capability/machine-selection/machine-rate-usd';

interface LocationProcessLine {
  operation: string;
  processGroup: string;
  mhrUsd: number;
  lhrUsd: number;
  setupCostUsd: number;
  cycleCostUsd: number;
  totalCostUsd: number;
}

interface LocationCostEntry {
  location: string;
  currency: string;
  currencySymbol: string;
  avgMhrUsd: number;
  avgLhrUsd: number;
  machineCostUsd: number;
  labourCostUsd: number;
  processCostUsd: number;
  processCostLocal: number;
  rawMaterialCostUsd: number;
  totalMfgCostUsd: number;
  sgaCostUsd: number;
  sellingPriceUsd: number;
  vsCurrentPct: number;
  ratesSource: 'db' | 'default' | 'mixed';
  processLines: LocationProcessLine[];
}

export interface LocationComparisonDto {
  bomItemId: string;
  processLinesCount: number;
  locations: LocationCostEntry[];
  cheapestLocation: string;
  mostExpensiveLocation: string;
  warnings: string[];
}

const ALL_LOCATIONS = [
  'India',
  'USA',
  'China',
  'Germany',
  'France',
  'W. Europe',
  'E. Europe',
  'UK',
  'Vietnam',
  'Mexico',
] as const;

export function averageMachineRateUsd(
  rows: readonly (MachineRateColumns & {
    location?: string | null;
    process_group?: string | null;
  })[],
): Map<string, number> {
  const sums = new Map<string, { sumUsd: number; count: number }>();
  for (const row of rows) {
    if (!row.location || !row.process_group) continue;
    const rate = machineRateUsd(row);
    if (rate <= 0) continue;
    const key = `${row.location}||${row.process_group}`;
    const sum = sums.get(key) ?? { sumUsd: 0, count: 0 };
    sum.sumUsd += rate;
    sum.count += 1;
    sums.set(key, sum);
  }
  return new Map([...sums].map(([key, sum]) => [key, sum.sumUsd / sum.count]));
}

@Injectable()
export class LocationComparisonService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly exchangeRateService: ExchangeRateService,
  ) {}

  async computeLocationComparison(
    bomItemId: string,
    token: string,
  ): Promise<LocationComparisonDto> {
    const db = this.databaseService.getClient(token);
    const adminDb = this.databaseService.getPrivilegedClient(
      'reference-data: costing_settings and rate benchmarks, global',
    );
    const serviceWarnings: string[] = [];

    const { data: item, error: itemError } = await db
      .from('bom_items')
      .select('organization_id')
      .eq('id', bomItemId)
      .maybeSingle();
    if (itemError)
      throw new InternalServerErrorException(
        `Unable to read the BOM item: ${itemError.message}`,
      );
    if (!item) throw new NotFoundException('BOM item not found');

    const [rates, settingsResult] = await Promise.all([
      this.exchangeRateService.getSnapshot(token, organizationIdOf(item)),
      adminDb.from('costing_settings').select('key, value'),
    ]);

    if (settingsResult.error) {
      throw new InternalServerErrorException(
        `Unable to read costing_settings (SG&A and profit): ${settingsResult.error.message}`,
      );
    }
    const { sgaPct, profitPct, pricingGaps } = readSellingPriceSettings(
      settingsResult.data ?? [],
    );
    serviceWarnings.push(...pricingGaps);

    const { data: processRows, error: pcErr } = await db
      .from('process_cost_records')
      .select(
        'op_nbr, operation, process_group, setup_manning, setup_time, batch_size, heads, cycle_time, parts_per_cycle, scrap',
      )
      .eq('bom_item_id', bomItemId)
      .eq('is_active', true)
      .order('op_nbr', { ascending: true });

    if (pcErr)
      throw new BadRequestException(`Failed to fetch process records: ${pcErr.message}`);
    if (!processRows?.length) {
      throw new BadRequestException(
        'No route applied to this part — apply a route from Process Planning first',
      );
    }

    const { data: rmRows } = await db
      .from('raw_material_cost_records')
      .select('gross_usage, unit_cost, overhead')
      .eq('bom_item_id', bomItemId)
      .eq('is_active', true);

    const rawMaterialCostUsd = (rmRows ?? []).reduce((sum, r) => {
      return (
        sum +
        (parseFloat(r.gross_usage) || 0) *
          (parseFloat(r.unit_cost) || 0) *
          (1 + (parseFloat(r.overhead) || 0) / 100)
      );
    }, 0);

    const processGroups = [
      ...new Set(
        processRows
          .map((r) => r.process_group as string | null)
          .filter((g): g is string => !!g),
      ),
    ];

    if (!processGroups.length) {
      serviceWarnings.push(
        'No process_group set on any route operation — MHR/LHR rates cannot be matched; set process_group on each operation row',
      );
    }

    const mhrQuery = db
      .from('mhr_records')
      .select(`location, process_group, ${MACHINE_RATE_COLUMNS}`)
      .in('location', [...ALL_LOCATIONS]);

    if (processGroups.length) mhrQuery.in('process_group', processGroups);

    const { data: mhrRows } = await mhrQuery;

    const lhrQuery = db
      .from('lhr_benchmark_rates')
      .select('location, process_group, lhr, lhr_usd_effective, currency')
      .in('location', [...ALL_LOCATIONS]);

    if (processGroups.length) lhrQuery.in('process_group', processGroups);

    const { data: LhrRows } = await lhrQuery;

    const mhrRateMap = new Map<
      string,
      Map<string, { usd: number; source: 'db' | 'default' }>
    >();
    const lhrRateMap = new Map<
      string,
      Map<string, { usd: number; source: 'db' | 'default' }>
    >();

    for (const loc of ALL_LOCATIONS) {
      mhrRateMap.set(loc, new Map());
      lhrRateMap.set(loc, new Map());
    }

    for (const [key, usd] of averageMachineRateUsd(mhrRows ?? [])) {
      const [loc, pg] = key.split('||');
      mhrRateMap.get(loc)?.set(pg, { usd, source: 'db' });
    }

    for (const loc of ALL_LOCATIONS) {
      if (!LOCATION_INFO[loc]) continue;
      for (const pg of processGroups) {
        if (!mhrRateMap.get(loc)!.has(pg)) {
          mhrRateMap.get(loc)!.set(pg, { usd: 0, source: 'default' });
        }
      }
    }

    for (const row of LhrRows ?? []) {
      if (!row.location || !row.process_group) continue;
      const usd = parseFloat(row.lhr_usd_effective) || 0;
      if (usd > 0) {
        lhrRateMap.get(row.location)?.set(row.process_group, { usd, source: 'db' });
      }
    }

    for (const loc of ALL_LOCATIONS) {
      if (!LOCATION_INFO[loc]) continue;
      for (const pg of processGroups) {
        if (!lhrRateMap.get(loc)!.has(pg)) {
          lhrRateMap.get(loc)!.set(pg, { usd: 0, source: 'default' });
        }
      }
    }

    const locationEntries: LocationCostEntry[] = [];

    for (const loc of ALL_LOCATIONS) {
      const locInfo = LOCATION_INFO[loc];
      if (!locInfo) continue;

      const mhrMap = mhrRateMap.get(loc)!;
      const lhrMap = lhrRateMap.get(loc)!;

      let totalMachineUsd = 0;
      let totalLabourUsd = 0;
      let dbCount = 0;
      let defaultCount = 0;
      const lines: LocationProcessLine[] = [];

      for (const row of processRows) {
        const pg = (row.process_group as string | null) ?? '';
        const mhrEntry = mhrMap.get(pg) ?? { usd: 0, source: 'default' as const };
        const lhrEntry = lhrMap.get(pg) ?? { usd: 0, source: 'default' as const };
        const mhrUsd = mhrEntry.usd;
        const lhrUsd = lhrEntry.usd;

        const setupManning = parseFloat(row.setup_manning) || 0;
        const setupTimeMin = parseFloat(row.setup_time) || 0;
        const batchSize = Math.max(parseFloat(row.batch_size) || 1, 1);
        const heads = parseFloat(row.heads) || 0;
        const cycleTimeSec = parseFloat(row.cycle_time) || 0;
        const ppc = Math.max(parseFloat(row.parts_per_cycle) || 1, 1);
        const scrap = parseFloat(row.scrap) || 0;

        const setupCostUsd =
          ((setupTimeMin / 60) * (mhrUsd + lhrUsd * setupManning)) / batchSize;
        const cycleCostUsd = ((cycleTimeSec / 3600) * (mhrUsd + lhrUsd * heads)) / ppc;
        const totalCostUsd = (setupCostUsd + cycleCostUsd) * (1 + scrap / 100);

        const setupMachine = ((setupTimeMin / 60) * mhrUsd) / batchSize;
        const cycleMachine = ((cycleTimeSec / 3600) * mhrUsd) / ppc;
        const setupLabour = ((setupTimeMin / 60) * lhrUsd * setupManning) / batchSize;
        const cycleLabour = ((cycleTimeSec / 3600) * lhrUsd * heads) / ppc;
        totalMachineUsd += (setupMachine + cycleMachine) * (1 + scrap / 100);
        totalLabourUsd += (setupLabour + cycleLabour) * (1 + scrap / 100);

        if (mhrEntry.source === 'db' || lhrEntry.source === 'db') dbCount++;
        else defaultCount++;

        lines.push({
          operation: String(row.operation ?? '—'),
          processGroup: pg,
          mhrUsd,
          lhrUsd,
          setupCostUsd,
          cycleCostUsd,
          totalCostUsd,
        });
      }

      const processCostUsd = lines.reduce((s, l) => s + l.totalCostUsd, 0);
      const totalMfgCostUsd = rawMaterialCostUsd + processCostUsd;
      const sgaCostUsd = sgaPct != null ? totalMfgCostUsd * sgaPct : 0;
      const sellingPriceUsd = totalMfgCostUsd * (1 + (sgaPct ?? 0) + (profitPct ?? 0));

      const processCostLocal = processCostUsd * rates.convertStrict('USD', locInfo.code);

      const avgMhrUsd = lines.length
        ? lines.reduce((s, l) => s + l.mhrUsd, 0) / lines.length
        : 0;
      const avgLhrUsd = lines.length
        ? lines.reduce((s, l) => s + l.lhrUsd, 0) / lines.length
        : 0;

      const ratesSource: 'db' | 'default' | 'mixed' =
        dbCount > 0 && defaultCount > 0 ? 'mixed' : dbCount > 0 ? 'db' : 'default';

      locationEntries.push({
        location: loc,
        currency: locInfo.code,
        currencySymbol: locInfo.symbol,
        avgMhrUsd,
        avgLhrUsd,
        machineCostUsd: totalMachineUsd,
        labourCostUsd: totalLabourUsd,
        processCostUsd,
        processCostLocal,
        rawMaterialCostUsd,
        totalMfgCostUsd,
        sgaCostUsd,
        sellingPriceUsd,
        vsCurrentPct: 0,
        ratesSource,
        processLines: lines,
      });
    }

    locationEntries.sort((a, b) => a.totalMfgCostUsd - b.totalMfgCostUsd);
    const baseUsd = locationEntries[0]?.totalMfgCostUsd ?? 1;
    for (const entry of locationEntries) {
      entry.vsCurrentPct =
        baseUsd > 0 ? ((entry.totalMfgCostUsd - baseUsd) / baseUsd) * 100 : 0;
    }

    return {
      bomItemId,
      processLinesCount: processRows.length,
      locations: locationEntries,
      cheapestLocation: locationEntries[0]?.location ?? '',
      mostExpensiveLocation: locationEntries[locationEntries.length - 1]?.location ?? '',
      warnings: serviceWarnings,
    };
  }
}
