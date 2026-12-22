export const MATERIAL_CLASSES = ['Ferrous', 'Non-Ferrous', 'Plastic & Rubber'] as const;
export type MaterialClass = (typeof MATERIAL_CLASSES)[number];

export enum MaterialShape {
  GRANULES = 'GRANULES',
  PELLETS = 'PELLETS',
  POWDER = 'POWDER',
  FLAKES = 'FLAKES',
  SHEETS = 'SHEETS',
  RODS = 'RODS',
  TUBES = 'TUBES',
  PROFILES = 'PROFILES',
  INGOTS = 'INGOTS',
  BARS = 'BARS',
  PLATES = 'PLATES',
  COILS = 'COILS',
  WIRE = 'WIRE',
  FOAM = 'FOAM',
  LIQUID = 'LIQUID',
}

export enum Currency {
  INR = 'INR',
  USD = 'USD',
  EUR = 'EUR',
  CNY = 'CNY',
  GBP = 'GBP',
}
