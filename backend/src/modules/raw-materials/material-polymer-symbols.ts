export const POLYMER_SYMBOL_NAMES: Readonly<Record<string, readonly string[]>> = {
  PA6: ['Nylon, Type 6'],
  PA66: ['Nylon, Type 66'],
  POM: ['Acetal'],
  PC: ['Polycarbonate'],
  PP: ['Polypropylene'],
  PE: ['Polyethylene'],
  PS: ['Polystyrene'],
  PBT: ['Polybutylene Terephthalate'],
};

function symbolPattern(symbol: string): RegExp {
  const written = symbol.replace(/^([A-Z]+)(\d+)$/, '$1[\\s-]?$2');
  return new RegExp(`(?<![a-z0-9])${written}(?![a-z0-9]|[/.]\\d)`, 'gi');
}

export function polymerNamesIn(term: string): string[] {
  return Object.entries(POLYMER_SYMBOL_NAMES)
    .filter(([symbol]) => symbolPattern(symbol).test(term))
    .flatMap(([, names]) => names);
}

export function polymerSymbolVariants(term: string): string[] {
  let variants = [term];
  for (const [symbol, names] of Object.entries(POLYMER_SYMBOL_NAMES)) {
    if (!symbolPattern(symbol).test(term)) continue;
    variants = variants.flatMap((v) =>
      names.map((name) => v.replace(symbolPattern(symbol), name)),
    );
  }
  return variants.filter((v) => v !== term);
}
