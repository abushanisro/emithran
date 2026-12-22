export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  const part = (v: unknown): string =>
    v instanceof SafeHtml
      ? v.value
      : Array.isArray(v)
        ? v.map(part).join('')
        : escapeHtml(v);
  return new SafeHtml(
    strings.reduce(
      (out, s, i) => out + s + (i < values.length ? part(values[i]) : ''),
      '',
    ),
  );
}
