const SHAPE_ENTITIES = [
  'MANIFOLD_SOLID_BREP',
  'BREP_WITH_VOIDS',
  'FACETED_BREP',
  'SHELL_BASED_SURFACE_MODEL',
  'OPEN_SHELL',
  'CLOSED_SHELL',
  'ADVANCED_FACE',
  'FACE_SURFACE',
  'TESSELLATED_SOLID',
  'TESSELLATED_SHELL',
  'TRIANGULATED_FACE',
  'COMPLEX_TRIANGULATED_FACE',
] as const;

const SHAPE_ENTITY = new RegExp(`\\b(?:${SHAPE_ENTITIES.join('|')})\\s*\\(`, 'i');

export function stepHoldsNoShape(text: string): boolean {
  if (!/^\s*ISO-10303-21\s*;/.test(text) || !/\bDATA\s*;/.test(text)) return false;
  return !SHAPE_ENTITY.test(text);
}
