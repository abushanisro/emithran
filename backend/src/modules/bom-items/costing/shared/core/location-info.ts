interface LocationCurrencyInfo {
  readonly code: string;
  readonly symbol: string;
  readonly materialCol: string;
}

export const LOCATION_INFO: Readonly<Record<string, LocationCurrencyInfo>> = {
  India: { code: 'INR', symbol: '₹', materialCol: 'cost_india' },
  USA: { code: 'USD', symbol: '$', materialCol: 'cost_usa' },
  China: { code: 'CNY', symbol: '¥', materialCol: 'cost_china' },
  Germany: { code: 'EUR', symbol: '€', materialCol: 'cost_germany' },
  France: { code: 'EUR', symbol: '€', materialCol: 'cost_france' },
  'W. Europe': { code: 'EUR', symbol: '€', materialCol: 'cost_w_europe' },
  'E. Europe': { code: 'EUR', symbol: '€', materialCol: 'cost_e_europe' },
  UK: { code: 'GBP', symbol: '£', materialCol: 'cost_uk' },
  Vietnam: { code: 'USD', symbol: '$', materialCol: 'cost_vietnam' },
  Mexico: { code: 'MXN', symbol: 'MX$', materialCol: 'cost_mexico' },
  Other: { code: 'USD', symbol: '$', materialCol: 'cost_usa' },
} as const;

export const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(LOCATION_INFO).map((info) => [info.code, info.symbol]),
);

export function listFactoryLocations(): {
  location: string;
  code: string;
  symbol: string;
}[] {
  return Object.entries(LOCATION_INFO).map(([location, info]) => ({
    location,
    code: info.code,
    symbol: info.symbol,
  }));
}
