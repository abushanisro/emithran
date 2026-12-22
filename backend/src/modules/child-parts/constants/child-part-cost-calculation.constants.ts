export const CHILD_PART_COST_PRECISION = {
  COST: 6,
  RATE: 2,
  PERCENTAGE: 4,
  QUANTITY: 4,
  TIME: 2,
} as const;

export const CHILD_PART_COST_DEFAULTS = {
  CURRENCY: 'USD',
  FREIGHT: 0,
  DUTY: 0,
  OVERHEAD: 0,
  SCRAP: 0,
  DEFECT_RATE: 0,
  QUANTITY: 1,
  LEAD_TIME: 0,
  MOQ: 1,
} as const;

export const CHILD_PART_COST_VALIDATION = {
  UNIT_COST: {
    MIN: 0,
    MAX: 1000000,
    DESCRIPTION: 'Unit cost must be between ₹0 and ₹1,000,000',
  },

  QUANTITY: {
    MIN: 0.0001,
    MAX: 1000000,
    DESCRIPTION: 'Quantity must be between 0.0001 and 1,000,000 units',
  },

  PERCENTAGE: {
    MIN: 0,
    MAX: 100,
    DESCRIPTION: 'Percentage must be between 0% and 100%',
  },

  FREIGHT: {
    MIN: 0,
    MAX: 100,
    DESCRIPTION: 'Freight percentage must be between 0% and 100%',
  },

  DUTY: {
    MIN: 0,
    MAX: 100,
    DESCRIPTION: 'Duty percentage must be between 0% and 100%',
  },

  OVERHEAD: {
    MIN: 0,
    MAX: 500,
    DESCRIPTION: 'Overhead percentage must be between 0% and 500%',
  },

  SCRAP: {
    MIN: 0,
    MAX: 50,
    DESCRIPTION: 'Scrap percentage must be between 0% and 50%',
  },

  DEFECT_RATE: {
    MIN: 0,
    MAX: 50,
    DESCRIPTION: 'Defect rate must be between 0% and 50%',
  },

  LEAD_TIME: {
    MIN: 0,
    MAX: 365,
    DESCRIPTION: 'Lead time must be between 0 and 365 days',
  },

  MOQ: {
    MIN: 1,
    MAX: 1000000,
    DESCRIPTION: 'MOQ must be between 1 and 1,000,000 units',
  },
} as const;

export const CHILD_PART_COST_ERROR_MESSAGES = {
  INVALID_UNIT_COST: 'Invalid unit cost value',
  INVALID_QUANTITY: 'Invalid quantity value',
  INVALID_FREIGHT: 'Invalid freight percentage',
  INVALID_DUTY: 'Invalid duty percentage',
  INVALID_OVERHEAD: 'Invalid overhead percentage',
  INVALID_SCRAP: 'Invalid scrap percentage',
  INVALID_DEFECT_RATE: 'Invalid defect rate',
  INVALID_LEAD_TIME: 'Invalid lead time',
  INVALID_MOQ: 'Invalid minimum order quantity',
  MISSING_COST_INPUT:
    'Either unitCost (for purchased parts) or rawMaterialCost + processCost (for manufactured parts) must be provided',
  NEGATIVE_COST: 'Calculated cost cannot be negative',
} as const;

export const MAKE_BUY_OPTIONS = {
  BUY: 'buy',
  MAKE: 'make',
} as const;
