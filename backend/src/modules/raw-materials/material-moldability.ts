export interface MoldabilityMaterial {
  grade: string | null;
  stockForm: string | null;
  matlState: string | null;
  injectionPressureMaxMpa: number | null;
  flowLengthRatio: number | null;
  meltingTempC: number | null;
  moldTempC: number | null;
  densityOfMeltKgM3: number | null;
  cureTimeMin: number | null;
  materialType?: string | null;
}

export type MoldabilityKind =
  | 'metal'
  | 'additive_feedstock'
  | 'casting_resin'
  | 'not_molding_feedstock'
  | 'no_injection_data';

const METAL_TYPE =
  /\b(alumin(i)?um|steel|iron|copper|brass|bronze|magnesium|zinc|titanium|inconel|nickel|cobalt|lead|tin|tungsten|manganese|super alloys?)\b/i;

export const isMetalType = (materialType: string | null | undefined): boolean =>
  METAL_TYPE.test(materialType ?? '');

export interface MoldabilityGap {
  kind: MoldabilityKind;
  reason: string;
  missing: string[];
}

const ADDITIVE_FORM_WORDS = ['resin', 'powder', 'wax'] as const;

const ADDITIVE_FORM = new RegExp(
  `\\((?:SLA|SLS|DLP|MJP|PolyJet|FDM|FFF)\\)|photopolymer|${ADDITIVE_FORM_WORDS.join('|')}`,
  'i',
);

export const MOLDING_FEEDSTOCK_WORDS = [
  'granule',
  'pellet',
  'compound',
  'prepreg',
] as const;

export const CASTING_RESIN_FORM = 'vacuum casting';

export function isCastingResin(stockForm: string | null | undefined): boolean {
  return (stockForm ?? '').toLowerCase().includes(CASTING_RESIN_FORM);
}

export function castingResinFilter(): string {
  return `stock_form.ilike.*${CASTING_RESIN_FORM}*`;
}

export function isAdditiveFeedstock(
  stockForm: string | null,
  matlState: string | null,
): boolean {
  return (
    ADDITIVE_FORM.test(stockForm ?? '') || /photopolymer|powder/i.test(matlState ?? '')
  );
}

function isMoldingFeedstockForm(stockForm: string | null): boolean {
  if (stockForm == null || stockForm.trim() === '') return true;
  return MOLDING_FEEDSTOCK_WORDS.some((w) => stockForm.toLowerCase().includes(w));
}

export function missingInjectionData(m: MoldabilityMaterial): string[] {
  const missing: string[] = [];
  if (m.injectionPressureMaxMpa == null) missing.push('injection pressure');
  if (m.flowLengthRatio == null) missing.push('flow length ratio');
  if (!(m.meltingTempC != null && m.meltingTempC > 0)) missing.push('melt temperature');
  if (!(m.moldTempC != null && m.moldTempC > 0)) missing.push('mold temperature');
  if (!(m.densityOfMeltKgM3 != null && m.densityOfMeltKgM3 > 0))
    missing.push('melt density');
  return missing;
}

export function injectionMoldabilityGap(
  m: MoldabilityMaterial,
  isLsr = false,
): MoldabilityGap | null {
  const label = m.grade ? `"${m.grade}"` : 'This material';
  if (isMetalType(m.materialType)) {
    return {
      kind: 'metal',
      reason: `${label} is a metal (${m.materialType}), not a moldable plastic: injection and insert molding mold plastics. Choose a plastic grade in Material Grade.`,
      missing: [],
    };
  }
  const form = [m.stockForm, m.matlState]
    .filter((s): s is string => !!s && s.trim() !== '')
    .join(', ');
  if (isAdditiveFeedstock(m.stockForm, m.matlState)) {
    return {
      kind: 'additive_feedstock',
      reason: `${label} is 3D-printing feedstock (${form}), not an injection-molding material: it has no injection pressure, flow length, melt or mold temperature on file. Choose an injection-molding grade in Material Grade.`,
      missing: [],
    };
  }
  if (isCastingResin(m.stockForm)) {
    return {
      kind: 'casting_resin',
      reason: `${label} is a casting resin for vacuum casting (${form}): it is poured into a silicone mould, not injected. Choose an injection-molding grade in Material Grade, or cost the part as a vacuum casting.`,
      missing: [],
    };
  }
  const missing = missingInjectionData(m);
  if (missing.length === 0) return null;
  if (!isMoldingFeedstockForm(m.stockForm)) {
    return {
      kind: 'not_molding_feedstock',
      reason: `${label} is supplied as ${m.stockForm}, which is not injection-molding feedstock (granules or pellets). Choose an injection-molding grade in Material Grade.`,
      missing: [],
    };
  }
  if (isLsr && m.cureTimeMin != null && m.cureTimeMin > 0) return null;
  return {
    kind: 'no_injection_data',
    reason: `No injection-molding reference data is on file for ${label}: missing ${missing.join(', ')}. Add it in Raw Materials or choose a grade that has it.`,
    missing,
  };
}

export function moldingFeedstockFilter(): string {
  const words = MOLDING_FEEDSTOCK_WORDS.map((w) => `stock_form.ilike.*${w}*`);
  const notAdditive = ADDITIVE_FORM_WORDS.map((w) => `stock_form.not.ilike.*${w}*`).join(
    ',',
  );
  return `stock_form.is.null,and(or(${words.join(',')}),${notAdditive})`;
}

export function moldingCostableFilter(): string {
  return 'im_injection_pressure_max_mpa.not.is.null,cure_time_min.not.is.null';
}

export const MOLDING_PROCESS_GROUPS: ReadonlySet<string> = new Set([
  'Plastic Molding',
  'Assembly Molding',
  'Assembly Plastic Molding',
]);
