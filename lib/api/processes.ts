import { apiClient } from './client';

export type Process = {
  id: string;
  processName: string;
  processCategory: string;
  description?: string;
  standardTimeMinutes?: number;
  setupTimeMinutes?: number;
  cycleTimeMinutes?: number;
  machineRequired?: boolean;
  machineType?: string;
  laborRequired?: boolean;
  skillLevelRequired?: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
};

export type ColumnDefinition = {
  name: string;
  type: string;
  label: string;
};

export type ReferenceTable = {
  id: string;
  processId: string;
  tableName: string;
  tableDescription?: string;
  columnDefinitions: ColumnDefinition[];
  displayOrder: number;
  isEditable: boolean;
  createdAt: string;
  updatedAt: string;
  rows?: TableRow[];
};

export type TableRow = {
  id: string;
  tableId: string;
  rowData: Record<string, any>;
  rowOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type CreateProcessData = {
  processName: string;
  processCategory: string;
  description?: string;
  standardTimeMinutes?: number;
  setupTimeMinutes?: number;
  cycleTimeMinutes?: number;
  machineRequired?: boolean;
  machineType?: string;
  laborRequired?: boolean;
  skillLevelRequired?: string;
};

export type UpdateProcessData = Partial<CreateProcessData>;

export type CreateReferenceTableData = {
  processId: string;
  tableName: string;
  tableDescription?: string;
  columnDefinitions: ColumnDefinition[];
  displayOrder?: number;
  isEditable?: boolean;
};

export type CreateTableRowData = {
  tableId: string;
  rowData: Record<string, any>;
  rowOrder?: number;
};

export type BulkUpdateTableRowsData = {
  tableId: string;
  rows: Array<{
    row_data: Record<string, any>;
    row_order: number;
  }>;
};

export type ProcessQuery = {
  category?: string;
  search?: string;
  machineType?: string;
  page?: number;
  limit?: number;
};

export type ProcessListResponse = {
  processes: Process[];
  count: number;
  page: number;
  limit: number;
};

export const processesApi = {
  getAll: async (query?: ProcessQuery): Promise<ProcessListResponse> => {
    const params = new URLSearchParams();
    if (query?.category) params.append('category', query.category);
    if (query?.search) params.append('search', query.search);
    if (query?.machineType) params.append('machineType', query.machineType);
    if (query?.page) params.append('page', query.page.toString());
    if (query?.limit) params.append('limit', query.limit.toString());

    const queryString = params.toString();
    return apiClient.get<ProcessListResponse>(
      `/processes${queryString ? `?${queryString}` : ''}`,
    );
  },

  getById: async (id: string): Promise<Process> => {
    return apiClient.get<Process>(`/processes/${id}`);
  },

  create: async (data: CreateProcessData): Promise<Process> => {
    return apiClient.post<Process>('/processes', data);
  },

  update: async (id: string, data: UpdateProcessData): Promise<Process> => {
    return apiClient.put<Process>(`/processes/${id}`, data);
  },

  delete: async (id: string): Promise<void> => {
    return apiClient.delete(`/processes/${id}`);
  },

  getReferenceTables: async (processId: string): Promise<ReferenceTable[]> => {
    return apiClient.get<ReferenceTable[]>(`/processes/${processId}/reference-tables`);
  },

  getReferenceTable: async (tableId: string): Promise<ReferenceTable> => {
    return apiClient.get<ReferenceTable>(`/processes/reference-tables/${tableId}`);
  },

  getMachiningLookupTableByName: async (
    table: string,
    outputColumn?: string,
  ): Promise<ReferenceTable> => {
    const q = outputColumn ? `?outputColumn=${encodeURIComponent(outputColumn)}` : '';
    return apiClient.get<ReferenceTable>(
      `/processes/machining-lookup-tables/by-name/${encodeURIComponent(table)}${q}`,
    );
  },

  getDeslagAllowanceTable: async (): Promise<ReferenceTable> => {
    return apiClient.get<ReferenceTable>('/processes/deslag-allowance-table');
  },

  getTurretMachinesTable: async (): Promise<ReferenceTable> => {
    return apiClient.get<ReferenceTable>('/processes/turret-machines-table');
  },

  getWaterjetMachinesTable: async (): Promise<ReferenceTable> => {
    return apiClient.get<ReferenceTable>('/processes/waterjet-machines-table');
  },

  getDomainVariables: async (domain: string) =>
    apiClient.get<{
      variables: {
        key: string;
        category: string | null;
        value: string | null;
        unitType: string | null;
        notes: string | null;
      }[];
    }>(`/processes/variables?${new URLSearchParams({ domain }).toString()}`),

  getReferenceLookup: async (domain: string, key: string) =>
    apiClient.get<{ key: string; columns: string[]; rows: Record<string, unknown>[] }>(
      `/processes/reference-lookup?${new URLSearchParams({ domain, key }).toString()}`,
    ),

  getRecordSourceTable: async (
    kind: 'machine' | 'material',
    id: string,
    column: string,
  ) =>
    apiClient.get<{
      tableName: string;
      columnDefinitions: { name: string; label: string; unit?: string }[];
      rows: Record<string, unknown>[];
      matchedRowKeys: Record<string, unknown>;
    }>(
      kind === 'machine'
        ? `/processes/source-tables/machine/${encodeURIComponent(id)}?${new URLSearchParams({ column }).toString()}`
        : `/processes/source-tables/material/${encodeURIComponent(id)}?${new URLSearchParams({ column }).toString()}`,
    ),

  getStrokeRateFactorTable: async (): Promise<ReferenceTable> => {
    return apiClient.get<ReferenceTable>('/processes/stroke-rate-factor-table');
  },

  getPressBrakeMachinesTable: async (): Promise<ReferenceTable> =>
    apiClient.get<ReferenceTable>('/processes/press-brake-machines-table'),

  getSmLookupTableByName: async (table: string): Promise<ReferenceTable> => {
    return apiClient.get<ReferenceTable>(
      `/processes/sm-lookup-tables/by-name/${encodeURIComponent(table)}`,
    );
  },

  createReferenceTable: async (
    data: CreateReferenceTableData,
  ): Promise<ReferenceTable> => {
    const { processId, ...tableData } = data;
    return apiClient.post<ReferenceTable>(
      `/processes/${processId}/reference-tables`,
      tableData,
    );
  },

  deleteReferenceTable: async (tableId: string): Promise<void> => {
    return apiClient.delete(`/processes/reference-tables/${tableId}`);
  },

  createTableRow: async (data: CreateTableRowData): Promise<TableRow> => {
    const { tableId, ...rowData } = data;
    return apiClient.post<TableRow>(
      `/processes/reference-tables/${tableId}/rows`,
      rowData,
    );
  },

  bulkUpdateTableRows: async (data: BulkUpdateTableRowsData): Promise<TableRow[]> => {
    const { tableId, ...bulkData } = data;
    return apiClient.post<TableRow[]>(
      `/processes/reference-tables/${tableId}/row-batches`,
      bulkData,
    );
  },
};
