import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => ({
  id: 'm1',
  location: 'India',
  machineDescription: 'Vacuum casting machine',
  machineName: 'Vacuum casting machine',
  shiftsPerDay: 3,
  hoursPerShift: 8,
  workingDaysPerYear: 260,
  plannedMaintenanceHoursPerYear: 0,
  capacityUtilizationRate: 95,
  landedMachineCost: null,
  accessoriesCostPercentage: 6,
  installationCostPercentage: 20,
  paybackPeriodYears: 10,
  interestRatePercentage: 8,
  insuranceRatePercentage: 1,
  machineFootprintSqm: 0,
  rentPerSqmPerMonth: 0,
  maintenanceCostPercentage: 6,
  powerKwhPerHour: 0,
  electricityCostPerKwh: 0,
  adminOverheadPercentage: 0,
  profitMarginPercentage: 0,
  isManualEntry: false,
  machinePriceUsd: 4790.8,
  currency: 'USD',
  mhrUsdPerHour: 1.3011,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'm1' }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/mhr-database/m1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/hooks', () => ({
  useMHRRecord: () => ({ data: record, isLoading: false, error: null, isError: false }),
  useUpdateMHR: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/lib/api/hooks/useFx', () => ({ useFxRatesForCurrencies: () => ({}) }));
vi.mock('@/components/features/mhr/MachineCapabilityCard', () => ({
  MachineCapabilityCard: () => null,
}));
vi.mock('@/components/features/mhr/MHRFormDialog', () => ({ MHRFormDialog: () => null }));

const { default: MHRDetailPage } =
  await import('@/app/(dashboard)/mhr-database/[id]/page');
const { calculateMHR } = await import('@/lib/utils/mhrCalculations');
Object.assign(record, {
  calculations: calculateMHR({ ...record, landedMachineCost: 0 }),
});

describe('Machine-rate detail page', () => {
  it('renders a record that has no landed machine cost, with a dash for it', () => {
    const html = renderToStaticMarkup(createElement(MHRDetailPage));
    expect(html).toContain('Vacuum casting machine');
    expect(html).toContain('Landed Machine Cost');
    expect(html).toContain('—');
  });
});
