export function quoteFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

export function escapeLikePattern(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function ilikeContains(text: string): string {
  return quoteFilterValue(`%${escapeLikePattern(text)}%`);
}

export function orIlikeContains(columns: readonly string[], text: string): string {
  const pattern = ilikeContains(text);
  return columns.map((column) => `${column}.ilike.${pattern}`).join(',');
}
