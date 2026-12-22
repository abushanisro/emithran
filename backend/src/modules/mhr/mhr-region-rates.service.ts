import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../common/database/database.service';
import { readAllRows } from '../../common/database/read-all-rows';
import { CostRegionDto, MachineRegionRateDto } from './dto/region-rates.dto';
import { MachineRateBasisDto } from './dto/rate-basis.dto';
import {
  gradeOf,
  toRateBasisClass,
  toRateBasisLabour,
  toRateBasisMachine,
  toRateBasisMarket,
  toRateBasisParameters,
  toRateBasisRate,
  toRateBasisRegion,
  unratedBasis,
} from './rate-basis';
import { numberOrNull } from './region-rates';
import {
  CostRegionRow,
  MachineRegionRateRow,
  RegionCostInputRow,
  toCostRegions,
  toMachineRegionRate,
} from './region-rates';

@Injectable()
export class MhrRegionRatesService {
  private readonly logger = new Logger(MhrRegionRatesService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  async regions(location: string, accessToken: string): Promise<CostRegionDto[]> {
    const client = this.databaseService.getUserClient(accessToken);
    const [regions, inputs] = await Promise.all([
      client
        .from('cost_regions')
        .select('location, region, name, state, cluster, is_default')
        .eq('location', location)
        .overrideTypes<CostRegionRow[], { merge: false }>(),
      client
        .from('region_cost_inputs')
        .select('region, currency, electricity_per_kwh, rent_per_m2_month, as_of')
        .eq('location', location)
        .overrideTypes<RegionCostInputRow[], { merge: false }>(),
    ]);
    const error = regions.error ?? inputs.error;
    if (error) {
      this.logger.error(
        `Error reading cost regions of ${JSON.stringify(location)}: ${error.message}`,
      );
      throw new InternalServerErrorException(
        'Unable to retrieve the regions. Please try again later.',
      );
    }
    return toCostRegions(regions.data ?? [], inputs.data ?? []);
  }

  async machineRates(
    location: string,
    region: string,
    accessToken: string,
  ): Promise<MachineRegionRateDto[]> {
    const { data, error } = await readAllRows<MachineRegionRateRow>((from, to) =>
      this.databaseService
        .getUserClient(accessToken)
        .from('machine_region_rates')
        .select(
          'machine_id, region, currency, machine_price, direct_rate, indirect_rate, machine_rate, labour_rate, components, machine:mhr_records!inner(location, rate_fx:specs->>rate_fx)',
        )
        .eq('region', region)
        .eq('machine.location', location)
        .order('machine_id', { ascending: true })
        .range(from, to)
        .overrideTypes<MachineRegionRateRow[], { merge: false }>(),
    );
    if (error) {
      this.logger.error(
        `Error reading machine rates of ${JSON.stringify(region)}, ${JSON.stringify(location)}: ${error.message}`,
      );
      throw new InternalServerErrorException(
        'Unable to retrieve the machine rates of the region. Please try again later.',
      );
    }
    return data
      .map(toMachineRegionRate)
      .filter((rate): rate is MachineRegionRateDto => rate !== null);
  }

  async ratesOfMachines(
    machineIds: readonly string[],
    accessToken: string,
  ): Promise<
    {
      machineId: string;
      region: string;
      currency: string;
      machineRate: number;
      labourRate: number | null;
    }[]
  > {
    if (machineIds.length === 0) return [];
    const { data, error } = await this.databaseService
      .getUserClient(accessToken)
      .from('machine_region_rates')
      .select('machine_id, region, currency, machine_rate, labour_rate')
      .in('machine_id', [...machineIds]);
    if (error) {
      this.logger.error(
        `Error reading the region rates of ${machineIds.length} machines: ${error.message}`,
      );
      throw new InternalServerErrorException(
        'Unable to retrieve the machine rates by region. Please try again later.',
      );
    }
    return ((data ?? []) as Record<string, unknown>[]).flatMap((row) => {
      const machineRate = numberOrNull(row['machine_rate']);
      return machineRate == null
        ? []
        : [
            {
              machineId: String(row['machine_id']),
              region: String(row['region']),
              currency: String(row['currency'] ?? '').trim(),
              machineRate,
              labourRate: numberOrNull(row['labour_rate']),
            },
          ];
    });
  }

  async rateBasis(
    machineId: string,
    region: string | undefined,
    accessToken: string,
  ): Promise<MachineRateBasisDto> {
    const client = this.databaseService.getUserClient(accessToken);
    type Row = Record<string, unknown>;
    const one = async (
      what: string,
      query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
    ): Promise<Row | null> => {
      const { data, error } = await query;
      if (error) {
        this.logger.error(
          `Error reading ${what} for the rate basis of ${machineId}: ${error.message}`,
        );
        throw new InternalServerErrorException(
          'Unable to retrieve how this rate is worked out. Please try again later.',
        );
      }
      return (data as Row | null) ?? null;
    };

    const machineRow = await one(
      'the machine',
      client
        .from('mhr_records')
        .select(
          'id, machine_name, machine_class, process_group, commodity_code, location, wage_grade, operators, machine_price_usd, machine_life_yr, machine_length_mm, machine_width_mm, machine_power_kw, organization_id, rate_fx:specs->>rate_fx',
        )
        .eq('id', machineId)
        .maybeSingle(),
    );
    if (!machineRow) throw new NotFoundException('MHR record not found');
    const machine = toRateBasisMachine(machineRow);

    const regions = await client
      .from('cost_regions')
      .select('location, region, name, state, cluster, is_default')
      .eq('location', machine.location);
    if (regions.error) {
      this.logger.error(
        `Error reading the regions of ${JSON.stringify(machine.location)}: ${regions.error.message}`,
      );
      throw new InternalServerErrorException(
        'Unable to retrieve how this rate is worked out. Please try again later.',
      );
    }
    const regionRow = ((regions.data ?? []) as Row[]).find((r) =>
      region ? r['region'] === region : r['is_default'] === true,
    );
    if (!regionRow || !machine.machineClass) return unratedBasis(machine);
    const regionKey = String(regionRow['region']);

    const [rate, inputs, parameters, classRow, market] = await Promise.all([
      one(
        'the rate',
        client
          .from('machine_region_rates')
          .select('*')
          .eq('machine_id', machineId)
          .eq('region', regionKey)
          .maybeSingle(),
      ),
      one(
        'the region inputs',
        client
          .from('region_cost_inputs')
          .select('*')
          .eq('location', machine.location)
          .eq('region', regionKey)
          .maybeSingle(),
      ),
      one(
        'the parameters',
        client
          .from('location_cost_parameters')
          .select('*')
          .eq('location', machine.location)
          .maybeSingle(),
      ),
      one(
        'the class',
        client
          .from('location_machine_class_economics')
          .select('*')
          .eq('location', machine.location)
          .eq('machine_class', machine.machineClass)
          .maybeSingle(),
      ),
      one(
        'the market range',
        client
          .from('machine_rate_market_bands')
          .select('*')
          .eq('location', machine.location)
          .eq('machine_class', machine.machineClass)
          .maybeSingle(),
      ),
    ]);
    if (!rate || !inputs || !parameters || !classRow) return unratedBasis(machine);

    const group = machine.processGroup;
    const classmates = await client
      .from('mhr_records')
      .select('machine_price_usd, process_group, commodity_code')
      .eq('location', machine.location)
      .eq('machine_class', machine.machineClass)
      .is('organization_id', null);
    const classPrices = ((classmates.data ?? []) as Row[])
      .filter(
        (r) =>
          ((typeof r['process_group'] === 'string' && r['process_group']) ||
            r['commodity_code'] ||
            null) === group,
      )
      .map((r) => numberOrNull(r['machine_price_usd']));

    const classEconomics = toRateBasisClass(
      classRow,
      machine.referencePriceUsd,
      classPrices,
    );
    const grade = classEconomics.labourGrade ?? gradeOf(machine.wageGrade);
    const labourRow =
      grade == null
        ? null
        : await one(
            'the labour rate',
            client
              .from('region_labour_rates')
              .select('*')
              .eq('location', machine.location)
              .eq('region', regionKey)
              .eq('wage_grade', grade)
              .maybeSingle(),
          );

    return {
      rated: true,
      machine,
      region: toRateBasisRegion(regionRow, inputs),
      parameters: toRateBasisParameters(parameters, classRow),
      classEconomics,
      rate: toRateBasisRate(rate, numberOrNull(machineRow['rate_fx'])),
      labour: labourRow ? toRateBasisLabour(labourRow) : null,
      market: market
        ? toRateBasisMarket(market, numberOrNull(parameters['market_margin_pct']) ?? 0)
        : null,
    };
  }
}
