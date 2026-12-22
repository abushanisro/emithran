export const PROCESS_COST_CONSTANTS = {
  PRECISION: {
    COST: 6,
    RATE: 2,
    TIME: 4,
    PERCENTAGE: 4,
  },

  TIME: {
    MINUTES_PER_HOUR: 60,
    SECONDS_PER_HOUR: 3600,
    SECONDS_PER_MINUTE: 60,
    HOURS_PER_DAY: 24,
    DAYS_PER_YEAR: 365,
  },

  VALIDATION: {
    RATES: {
      MIN: 0,
      MAX: 100000,
    },
    MANNING: {
      MIN: 0,
      MAX: 1000,
    },
    SETUP_TIME: {
      MIN: 0,
      MAX: 100000,
    },
    BATCH_SIZE: {
      MIN: 1,
      MAX: 100000000,
    },
    HEADS: {
      MIN: 0,
      MAX: 1000,
    },
    CYCLE_TIME: {
      EXCLUSIVE_MIN: 0,
      MAX: 1000000,
    },
    PARTS_PER_CYCLE: {
      MIN: 1,
      MAX: 100000,
    },
    SCRAP: {
      MIN: 0,
      MAX: 99.99,
    },
  },

  DEFAULTS: {
    INDIRECT_RATE: 0,
    FRINGE_RATE: 0,
    MACHINE_RATE: 0,
    CURRENCY: 'USD',
    SHIFT_HOURS_PER_DAY: 8,
  },

  CURRENCIES: {
    USD: { symbol: '$', name: 'US Dollar' },
    INR: { symbol: '₹', name: 'Indian Rupee' },
    EUR: { symbol: '€', name: 'Euro' },
    GBP: { symbol: '£', name: 'British Pound' },
    JPY: { symbol: '¥', name: 'Japanese Yen' },
    CNY: { symbol: '¥', name: 'Chinese Yuan' },
  },

  SHIFT_PATTERNS: {
    SINGLE_DAY_SHIFT: 8,
    DOUBLE_DAY_SHIFT: 16,
    TRIPLE_SHIFT: 24,
    SINGLE_NIGHT_SHIFT: 8,
    DOUBLE_WITH_NIGHT: 16,
  },
} as const;
