export interface ReferenceColumn {
  name: string;
  label: string;
  unit?: string;
}

export function withOutputColumnLast<T extends ReferenceColumn>(
  columns: readonly T[],
  outputColumn: string | undefined,
): T[] {
  if (!outputColumn || !columns.some((c) => c.name === outputColumn)) return [...columns];
  return [
    ...columns.filter((c) => c.name !== outputColumn),
    ...columns.filter((c) => c.name === outputColumn),
  ];
}
