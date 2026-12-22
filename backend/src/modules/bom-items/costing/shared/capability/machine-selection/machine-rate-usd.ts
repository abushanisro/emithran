export interface MachineRateColumns {
  total_machine_hour_rate?: number | string | null;
  manual_mhr_value?: number | string | null;
  is_manual_entry?: boolean | null;
  mhr_usd_per_hour?: number | string | null;
  currency?: string | null;
}

export type RatePick = 'total_then_manual' | 'manual_when_flagged';

const positive = (value: number | string | null | undefined): number => {
  const n = typeof value === 'string' ? parseFloat(value) : value;
  return n != null && Number.isFinite(n) && n > 0 ? n : 0;
};

export function machineRateUsd(
  row: MachineRateColumns,
  pick: RatePick = 'total_then_manual',
): number {
  const currency = (row.currency ?? 'USD').trim().toUpperCase();
  if (currency === '' || currency === 'USD') {
    const total = positive(row.total_machine_hour_rate);
    const manual = positive(row.manual_mhr_value);
    if (pick === 'manual_when_flagged') return row.is_manual_entry ? manual : total;
    return total > 0 ? total : manual;
  }
  return positive(row.mhr_usd_per_hour);
}

export const MACHINE_RATE_COLUMNS =
  'total_machine_hour_rate, manual_mhr_value, is_manual_entry, mhr_usd_per_hour, currency';
