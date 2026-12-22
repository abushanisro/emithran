export type RollupInputKind =
  | 'raw_material'
  | 'packaging_logistics'
  | 'procured_parts'
  | 'process'
  | 'tooling'
  | 'direct_children';

type RollupSourceBasis = 'legacy_unverified' | 'converted' | 'local';

export interface RollupSourceAmount {
  kind: RollupInputKind;
  amount: number;
  currency: string | null;
  basis: RollupSourceBasis | null;
  ref?: string | null;
}

type RollupIntegrity = 'consistent' | 'unverified' | 'mixed';

interface RollupProvenance {
  reportingCurrency: string;
  fxRates: Record<string, number>;
  inputs: Array<{
    kind: RollupInputKind;
    ref: string | null;
    currency: string | null;
    basis: RollupSourceBasis | null;
    amountSource: number;
    amountReporting: number | null;
    reason?: string;
  }>;
  untrustedKinds: RollupInputKind[];
  declaredCurrencies: string[];
  computedAt: string;
}

interface RollupResult {
  trusted: boolean;
  integrity: RollupIntegrity;
  reportingCurrency: string;
  totals:
    | null
    | (Record<RollupInputKind, number> & {
        own_cost: number;
        total_cost: number;
        unit_cost: number;
      });
  provenance: RollupProvenance;
}

const isIsoCode = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Z]{3}$/.test(v);
const isTrustedBasis = (b: RollupSourceBasis | null): boolean =>
  b === 'local' || b === 'converted';

const contributes = (amount: number): boolean => Number.isFinite(amount) && amount !== 0;

export function computeCurrencyAwareRollup(input: {
  amounts: RollupSourceAmount[];
  reportingCurrency: string;
  rateToReporting: (fromCurrency: string) => number | null;
  now?: () => string;
}): RollupResult {
  const { amounts, reportingCurrency, rateToReporting } = input;
  const computedAt = (input.now ?? (() => new Date().toISOString()))();

  if (!isIsoCode(reportingCurrency)) {
    throw new Error(
      `computeCurrencyAwareRollup: reportingCurrency must be an ISO 4217 code, got ${String(reportingCurrency)}`,
    );
  }

  const fxRates: Record<string, number> = {};
  const provInputs: RollupProvenance['inputs'] = [];
  const untrusted = new Set<RollupInputKind>();
  const declared = new Set<string>();
  const sums: Record<RollupInputKind, number> = {
    raw_material: 0,
    packaging_logistics: 0,
    procured_parts: 0,
    process: 0,
    tooling: 0,
    direct_children: 0,
  };

  for (const a of amounts) {
    const ref = a.ref ?? null;
    if (isIsoCode(a.currency)) declared.add(a.currency);

    if (!contributes(a.amount)) {
      provInputs.push({
        kind: a.kind,
        ref,
        currency: a.currency,
        basis: a.basis,
        amountSource: Number.isFinite(a.amount) ? a.amount : 0,
        amountReporting: 0,
      });
      continue;
    }

    if (!isTrustedBasis(a.basis)) {
      untrusted.add(a.kind);
      provInputs.push({
        kind: a.kind,
        ref,
        currency: a.currency,
        basis: a.basis,
        amountSource: a.amount,
        amountReporting: null,
        reason: `basis ${a.basis ?? 'null'} cannot take part in a trusted total`,
      });
      continue;
    }

    if (!isIsoCode(a.currency)) {
      untrusted.add(a.kind);
      provInputs.push({
        kind: a.kind,
        ref,
        currency: a.currency,
        basis: a.basis,
        amountSource: a.amount,
        amountReporting: null,
        reason: 'no declared currency',
      });
      continue;
    }

    let rate: number | null;
    if (a.currency === reportingCurrency) {
      rate = 1;
    } else if (fxRates[a.currency] != null) {
      rate = fxRates[a.currency];
    } else {
      rate = rateToReporting(a.currency);
      if (rate != null && Number.isFinite(rate) && rate > 0) fxRates[a.currency] = rate;
    }

    if (rate == null || !Number.isFinite(rate) || rate <= 0) {
      untrusted.add(a.kind);
      provInputs.push({
        kind: a.kind,
        ref,
        currency: a.currency,
        basis: a.basis,
        amountSource: a.amount,
        amountReporting: null,
        reason: `no ${a.currency} to ${reportingCurrency} rate in the resolved FX snapshot`,
      });
      continue;
    }

    const converted = a.amount * rate;
    sums[a.kind] += converted;
    provInputs.push({
      kind: a.kind,
      ref,
      currency: a.currency,
      basis: a.basis,
      amountSource: a.amount,
      amountReporting: converted,
    });
  }

  const provenance: RollupProvenance = {
    reportingCurrency,
    fxRates,
    inputs: provInputs,
    untrustedKinds: [...untrusted],
    declaredCurrencies: [...declared].sort(),
    computedAt,
  };

  if (untrusted.size > 0) {
    return {
      trusted: false,
      integrity: declared.size > 1 ? 'mixed' : 'unverified',
      reportingCurrency,
      totals: null,
      provenance,
    };
  }

  const own =
    sums.raw_material +
    sums.packaging_logistics +
    sums.procured_parts +
    sums.process +
    sums.tooling;
  const total = own + sums.direct_children;

  return {
    trusted: true,
    integrity: 'consistent',
    reportingCurrency,
    totals: { ...sums, own_cost: own, total_cost: total, unit_cost: total },
    provenance,
  };
}
