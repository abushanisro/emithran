import { apiClient } from './client';

export interface ToolingCatalogItem {
  id: string;
  kind: string;
  name: string;
  details: string;
  unitCostUsd: number;
  unit: 'each' | 'kg' | 'cavity';
  typicalQuantity: number | null;
  source: { dataset: string; table: string; row: number };
  listPrice?: { amount: number; currency: string };
}

export interface ToolingCatalogDomain {
  key: string;
  label: string;
}

export interface ToolingCatalog {
  domain: string;
  label: string;
  items: ToolingCatalogItem[];
  unpriced: Array<{ table: string; name: string }>;
  missingTables: string[];
}

export const toolingCatalogsApi = {
  domains(): Promise<ToolingCatalogDomain[]> {
    return apiClient.get('/tooling-catalogs');
  },
  get(domain: string): Promise<ToolingCatalog> {
    return apiClient.get(`/tooling-catalogs/${encodeURIComponent(domain)}`);
  },
};
