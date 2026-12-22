export interface RowSummaryItem {
  itemType?: string | null;
  material?: string | null;
  materialGrade?: string | null;
  quantity?: number | null;
  unit?: string | null;
  makeBuy?: 'make' | 'buy' | null;
  weight?: number | null;
  annualVolume?: number | null;
  description?: string | null;
}

export function rowFacts(item: RowSummaryItem, level: string): string[] {
  if (item.itemType === 'specification') {
    const qty =
      typeof item.quantity === 'number'
        ? `Qty ${item.quantity}${item.unit ? ` ${item.unit}` : ''}`
        : null;
    return [
      qty,
      'Document listed in the assembly · not costed',
      item.description?.trim(),
    ].filter((f): f is string => !!f);
  }
  const material = [item.materialGrade, item.material]
    .map((v) => v?.trim())
    .find((v) => !!v);
  const facts: (string | null | undefined)[] = [
    material,
    typeof item.quantity === 'number'
      ? `Qty ${item.quantity}${item.unit ? ` ${item.unit}` : ''}`
      : null,
    item.makeBuy === 'buy' ? 'Buy' : 'Make',
    level,
    item.weight && item.weight > 0 ? `${item.weight.toFixed(3)} kg` : null,
    typeof item.annualVolume === 'number'
      ? `${item.annualVolume.toLocaleString()}/yr`
      : null,
    item.description?.trim(),
  ];
  return facts.filter((f): f is string => !!f);
}
