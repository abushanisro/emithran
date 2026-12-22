export const MATERIAL_SEARCH_SPELLING_VARIANTS: ReadonlyArray<readonly [string, string]> =
  [
    ['aluminum', 'aluminium'],
    ['fiber', 'fibre'],
    ['sulfur', 'sulphur'],
  ];

export function expandSearchTermSpellingVariants(term: string): string[] {
  const lower = term.toLowerCase();
  let towardUs = lower;
  let towardUk = lower;
  for (const [us, uk] of MATERIAL_SEARCH_SPELLING_VARIANTS) {
    towardUs = towardUs.replace(new RegExp(uk, 'g'), us);
    towardUk = towardUk.replace(new RegExp(us, 'g'), uk);
  }
  return [...new Set([term, lower, towardUs, towardUk])];
}
