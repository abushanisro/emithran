export const RAW_MATERIAL_COST_CONSTANTS = {
  PRECISION: {
    COST: 6,
    RATE: 6,
    USAGE: 2,
    PERCENTAGE: 2,
  },

  VALIDATION: {
    UNIT_COST: {
      MIN: 0,
      MAX: 10000000,
    },
    USAGE: {
      MIN: 0,
      MAX: 1000000000,
    },
    SCRAP: {
      MIN: 0,
      MAX: 100,
    },
    OVERHEAD: {
      MIN: 0,
      MAX: 500,
    },
    RECLAIM_RATE: {
      MIN: 0,
      MAX: 10000000,
    },
  },

  DEFAULTS: {
    RECLAIM_RATE: 0,
    UOM: 'KG',
    SCRAP: 0,
    OVERHEAD: 0,
  },

  UNITS_OF_MEASURE: {
    KG: 'Kilogram',
    G: 'Gram',
    MT: 'Metric Ton',
    QUINTAL: 'Quintal',
    TON: 'Tonne',

    M: 'Meter',
    CM: 'Centimeter',
    MM: 'Millimeter',
    FT: 'Foot',
    IN: 'Inch',

    SQM: 'Square Meter',
    SQFT: 'Square Foot',

    L: 'Liter',
    ML: 'Milliliter',
    CUM: 'Cubic Meter',

    EA: 'Each',
    PC: 'Piece',
    NOS: 'Numbers',
  } as const,

  MATERIAL_CATEGORIES: {
    METALS_FERROUS: 'Metals - Ferrous',
    METALS_NON_FERROUS: 'Metals - Non Ferrous',
    PLASTICS: 'Plastics',
    COMPOSITES: 'Composites',
    RUBBER: 'Rubber',
    PAINT: 'Paint & Coatings',
    WOOD: 'Wood & Timber',
    CERAMICS: 'Ceramics',
    GLASS: 'Glass',
    TEXTILES: 'Textiles & Fabrics',
    CHEMICALS: 'Chemicals',
    ELECTRONICS: 'Electronic Components',
  } as const,

  FERROUS_TYPES: {
    STEEL_BILLET: 'Steel - Billet',
    STEEL_HOT_WORKED: 'Steel - Hot Worked',
    STEEL_COLD_DRAWN: 'Steel - Cold Drawn Bright',
    STAINLESS_STEEL: 'Stainless Steel',
    CAST_IRON: 'Cast Iron',
    MILD_STEEL: 'Mild Steel',
  } as const,

  NON_FERROUS_TYPES: {
    ALUMINUM: 'Aluminum',
    COPPER: 'Copper',
    BRASS: 'Brass',
    BRONZE: 'Bronze',
    ZINC: 'Zinc',
  } as const,
} as const;
