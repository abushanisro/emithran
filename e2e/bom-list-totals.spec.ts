import { test, expect } from '@playwright/test';

test('BOM list shows a total or a dash for every BOM', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const apiFailures: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes(':4000') && /\/boms(\?|$)/.test(r.url()) && r.status() >= 400)
      apiFailures.push(`${r.status()} ${r.url()}`);
  });

  await page.goto('/bom');
  await expect(page.getByRole('table').first()).toBeVisible({ timeout: 60_000 });
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });

  const headers = await page.locator('thead th').allTextContents();
  const costColumn = headers.findIndex((h) => h.trim() === 'Total Cost');
  expect(costColumn).toBeGreaterThanOrEqual(0);
  const costCells = await rows.evaluateAll(
    (trs, i) => trs.map((tr) => tr.querySelectorAll('td')[i]?.textContent.trim() ?? ''),
    costColumn,
  );
  expect(costCells.length).toBeGreaterThan(0);
  for (const cell of costCells) expect(cell).toMatch(/^(\D{1,3}[\d,]+\.\d{2}|—)$/);
  expect(apiFailures).toEqual([]);
  expect(errors).toEqual([]);
});
