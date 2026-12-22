const FAMILY_PREFERRED_SHAPES: Record<string, string[]> = {
  sheet_metal: ['sheets', 'coils', 'plates'],
  milled: ['plates', 'blocks', 'bars', 'ingots'],
  turned: ['bars', 'rods', 'tubes', 'profiles'],
  mill_turn: ['bars', 'rods', 'tubes', 'profiles'],
  casting: ['ingots'],
  forging: ['bars', 'rods', 'ingots'],
  injection_moulded: ['granules', 'pellets'],
  stamping: ['coils', 'sheets'],
};

const FAMILY_DISCOURAGED_SHAPES: Record<string, string[]> = {
  milled: ['sheets', 'coils'],
  turned: ['sheets', 'coils', 'plates'],
  mill_turn: ['sheets', 'coils', 'plates'],
  sheet_metal: ['bars', 'rods', 'blocks', 'ingots'],
};

export function shapeRankForFamily(
  shape: string | null | undefined,
  family: string,
): number {
  if (!shape) return 99;
  const s = shape.toLowerCase();
  if ((FAMILY_DISCOURAGED_SHAPES[family] ?? []).includes(s)) return 100;
  const idx = (FAMILY_PREFERRED_SHAPES[family] ?? []).indexOf(s);
  return idx === -1 ? 50 : idx;
}

export function isDiscouragedShapeForFamily(
  shape: string | null | undefined,
  family: string,
): boolean {
  return shapeRankForFamily(shape, family) === 100;
}
