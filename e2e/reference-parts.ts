import { test, type Page } from '@playwright/test';

interface Item {
  id: string;
  bomId: string;
  name?: string;
  partNumber?: string;
}

const PAGE_SIZE = 100;

async function getJson<T>(page: Page, path: string): Promise<T | null> {
  const res = await page.request.get(path);
  if (!res.ok())
    throw new Error(
      `GET ${path} answered ${res.status()}: the app's API must be up to find the reference part`,
    );
  return (await res.json()) as T;
}

function itemsOf(body: unknown): Item[] {
  if (Array.isArray(body)) return body as Item[];
  const b = body as { items?: Item[]; data?: Item[] | { items?: Item[] } } | null;
  if (Array.isArray(b?.items)) return b.items;
  if (Array.isArray(b?.data)) return b.data;
  return b?.data && Array.isArray(b.data.items) ? b.data.items : [];
}

async function itemUrl(page: Page, item: Item): Promise<string | null> {
  const bom = await getJson<{ projectId?: string; data?: { projectId?: string } }>(
    page,
    `/api/v1/boms/${item.bomId}`,
  );
  const projectId = bom?.projectId ?? bom?.data?.projectId;
  return projectId ? `/projects/${projectId}/bom/${item.bomId}` : null;
}

export async function anyBomUrl(page: Page): Promise<string> {
  const items = itemsOf(
    await getJson<unknown>(page, `/api/v1/bom-items?limit=${PAGE_SIZE}`),
  );
  for (const item of items) {
    const url = await itemUrl(page, item);
    if (url) return url;
  }
  test.skip(true, 'This account can see no BOM items to open a BOM page on.');
  return '';
}
