import { formatProjectMoney } from '@/lib/costing/project-costs';

export interface CostedItem {
  computedCost?: number | undefined;
  computedCostCurrency?: string | undefined;
  unitCost?: number | undefined;
}

export const shownCostOf = (
  item: CostedItem,
): { amount: number | undefined; currency: string | undefined } =>
  item.computedCost !== undefined && item.computedCost > 0
    ? { amount: item.computedCost, currency: item.computedCostCurrency }
    : { amount: item.unitCost, currency: undefined };

export function moneyOf(
  amount: number | undefined,
  currency?: string,
): string | undefined {
  if (amount === undefined) return undefined;
  if (currency) {
    try {
      return formatProjectMoney(amount, currency);
    } catch {
      return `${currency} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }
  return amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const BOM_TOTAL_CURRENCY = 'USD';

export const bomTotalCurrency = (
  bom: { totalCostCurrency?: string | undefined } | null | undefined,
): string => bom?.totalCostCurrency ?? BOM_TOTAL_CURRENCY;

export function bomsTotalLabel(
  boms: readonly {
    totalCost?: number | null | undefined;
    totalCostCurrency?: string | undefined;
  }[],
): string {
  const sums = new Map<string, number>();
  for (const bom of boms) {
    if (bom.totalCost == null) continue;
    const currency = bomTotalCurrency(bom);
    sums.set(currency, (sums.get(currency) ?? 0) + bom.totalCost);
  }
  if (sums.size === 0) return moneyOf(0, BOM_TOTAL_CURRENCY) ?? '';
  return [...sums]
    .map(([currency, amount]) => moneyOf(amount, currency) ?? '')
    .join(' + ');
}
