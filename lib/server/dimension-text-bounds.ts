export const MAX_DIMENSION_TEXT_CHARS = 64;
export const MAX_ITEMS_PER_BALLOON = 20;

export function boundDimensionText(text: string): string {
  return text.trim().slice(0, MAX_DIMENSION_TEXT_CHARS);
}
