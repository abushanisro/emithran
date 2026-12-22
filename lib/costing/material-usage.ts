import type { BlankSpecDto } from '@/lib/api/hooks/useBOMItems';

const STOCK_DRIVEN_FORMS: readonly BlankSpecDto['form'][] = [
  'round_bar',
  'hex_bar',
  'rectangular_bar',
  'square_bar',
  'plate',
  'round_tube',
  'billet',
  'extrusion',
];

export function isStockDrivenBlank(
  blankSpec:
    Pick<BlankSpecDto, 'form' | 'grossWeightKg' | 'netWeightKg'> | null | undefined,
): boolean {
  if (!blankSpec || !STOCK_DRIVEN_FORMS.includes(blankSpec.form)) return false;
  return (
    blankSpec.grossWeightKg > 0 &&
    blankSpec.netWeightKg > 0 &&
    blankSpec.grossWeightKg >= blankSpec.netWeightKg
  );
}

export function scrapPctOf(grossKg: number, netKg: number): number | null {
  return grossKg > 0 ? Number((((grossKg - netKg) / grossKg) * 100).toFixed(2)) : null;
}

export function grossForScrap(netKg: number, scrapPct: number): number | null {
  if (!(netKg > 0) || !(scrapPct >= 0) || scrapPct >= 100) return null;
  return Number((netKg / (1 - scrapPct / 100)).toFixed(4));
}
