import { QueryClient } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';

import {
  invalidateBOMItemUpdateQueries,
  type BOMItem,
} from '@/lib/api/hooks/useBOMItems';

function updatedItem(overrides: Partial<BOMItem> = {}): BOMItem {
  return {
    id: 'item-1',
    bomId: 'bom-1',
    name: 'Test Part',
    itemType: 'child_part',
    quantity: 1,
    annualVolume: 100,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('invalidateBOMItemUpdateQueries — P0.5 material-grade DFM staleness fix', () => {
  it('invalidates dfm-scores alongside cost-summary and route-comparison after any BOM item update', () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');

    invalidateBOMItemUpdateQueries(queryClient, updatedItem());

    const invalidatedKeys = spy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(['bom-items', 'item-1', 'dfm-scores']);
    expect(invalidatedKeys).toContainEqual(['bom-items', 'item-1', 'cost-summary']);
    expect(invalidatedKeys).toContainEqual(['bom-items', 'item-1', 'route-comparison']);
  });

  it('seeds the detail cache from the response so an annual-volume edit shows up without a refetch', () => {
    const queryClient = new QueryClient();
    const fresh = updatedItem({ annualVolume: 1_000 });

    invalidateBOMItemUpdateQueries(queryClient, fresh);

    expect(queryClient.getQueryData(['bom-items', 'detail', 'item-1'])).toEqual(fresh);
  });

  it('still invalidates the detail key it seeded, so a partial payload self-corrects', () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');

    invalidateBOMItemUpdateQueries(queryClient, updatedItem());

    const invalidatedKeys = spy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(['bom-items', 'detail', 'item-1']);
  });

  it('scopes the dfm-scores invalidation to the specific item that was updated, not every item', () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');

    invalidateBOMItemUpdateQueries(
      queryClient,
      updatedItem({ id: 'item-42', bomId: 'bom-7' }),
    );

    const invalidatedKeys = spy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(['bom-items', 'item-42', 'dfm-scores']);
    expect(invalidatedKeys.some((k) => k[0] === 'bom-items' && k[1] === 'item-1')).toBe(
      false,
    );
  });
});
