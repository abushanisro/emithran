import { apiClient } from './client';

export type CalculatorType = 'single' | 'multi_step' | 'dashboard';
export type FieldType =
  | 'number'
  | 'text'
  | 'select'
  | 'database_lookup'
  | 'calculated'
  | 'multi_select'
  | 'const'
  | 'bom'
  | 'table_lookup';
export type DataSource =
  | 'lhr'
  | 'mhr'
  | 'raw_materials'
  | 'processes'
  | 'manual'
  | 'sheet_metal_lookup'
  | 'machining_lookup';
export type FormulaType = 'expression' | 'multi_step' | 'conditional';
export type DisplayFormat = 'number' | 'currency' | 'percentage';

export type Calculator = {
  id: string;
  userId: string;
  name: string;
  description?: string;
  calcCategory?: string;
  calculatorType: CalculatorType;
  isTemplate: boolean;
  isPublic: boolean;
  templateCategory?: string;
  displayConfig: Record<string, any>;
  associatedProcessId?: string;
  processGroups?: string[];
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  fields?: CalculatorField[];
  formulas?: CalculatorFormula[];
};

export type CalculatorField = {
  id: string;
  calculatorId: string;
  fieldName: string;
  displayLabel: string;
  fieldType: FieldType;
  dataSource?: DataSource;
  sourceTable?: string;
  sourceField?: string;
  sourceProperty?: string;
  lookupConfig: Record<string, any>;
  defaultValue?: string;
  unit?: string;
  minValue?: number;
  maxValue?: number;
  isRequired: boolean;
  validationRules: Record<string, any>;
  inputConfig: Record<string, any>;
  displayOrder: number;
  fieldGroup?: string;
  createdAt: string;
  updatedAt: string;
};

export type CalculatorFormula = {
  id: string;
  calculatorId: string;
  formulaName: string;
  displayLabel: string;
  description?: string;
  formulaType: FormulaType;
  formulaExpression: string;
  visualFormula: Record<string, any>;
  dependsOnFields: string[];
  dependsOnFormulas: string[];
  outputUnit?: string;
  decimalPlaces: number;
  displayFormat: DisplayFormat;
  executionOrder: number;
  displayInResults: boolean;
  isPrimaryResult: boolean;
  resultGroup?: string;
  createdAt: string;
  updatedAt: string;
};

export type CreateCalculatorData = {
  name: string;
  description?: string;
  calcCategory?: string;
  calculatorType: CalculatorType;
  isTemplate?: boolean;
  isPublic?: boolean;
  templateCategory?: string;
  displayConfig?: Record<string, any>;
  fields?: CreateFieldData[];
  formulas?: CreateFormulaData[];
};

export type UpdateCalculatorData = Partial<CreateCalculatorData>;

export type CreateFieldData = {
  calculatorId?: string;
  fieldName: string;
  displayLabel: string;
  fieldType: FieldType;
  dataSource?: DataSource;
  sourceTable?: string;
  sourceField?: string;
  sourceProperty?: string;
  lookupConfig?: Record<string, any>;
  defaultValue?: string;
  unit?: string;
  minValue?: number;
  maxValue?: number;
  isRequired?: boolean;
  validationRules?: Record<string, any>;
  inputConfig?: Record<string, any>;
  displayOrder?: number;
  fieldGroup?: string;
};

export type UpdateFieldData = Partial<CreateFieldData>;

export type CreateFormulaData = {
  calculatorId?: string;
  formulaName: string;
  displayLabel: string;
  description?: string;
  formulaType?: FormulaType;
  formulaExpression: string;
  visualFormula?: Record<string, any>;
  dependsOnFields?: string[];
  dependsOnFormulas?: string[];
  outputUnit?: string;
  decimalPlaces?: number;
  displayFormat?: DisplayFormat;
  executionOrder?: number;
  displayInResults?: boolean;
  isPrimaryResult?: boolean;
  resultGroup?: string;
};

export type ExecuteCalculatorData = {
  calculatorId: string;
  inputValues: Record<string, any>;
  databaseReferences?: Record<string, any>;
  itemId?: string;
};

export type CalculatorQuery = {
  search?: string;
  calcCategory?: string;
  calculatorType?: CalculatorType;
  isTemplate?: boolean;
  isPublic?: boolean;
  page?: number;
  limit?: number;
  summary?: boolean;
};

export type ExecutionQuery = {
  calculatorId?: string;
  search?: string;
  tags?: string[];
  projectReference?: string;
  page?: number;
  limit?: number;
};

export type CalculatorListResponse = {
  calculators: Calculator[];
  total: number;
  page: number;
  limit: number;
  hasMore?: boolean;
};

export type ExecutionResult = {
  success: boolean;
  results: Record<string, any>;
  durationMs: number;
  error?: string;
  warnings?: string[];
};

export const CALCULATOR_PAGE_LIMIT = 100;
const MAX_CALCULATOR_PAGES = 50;

export const calculatorsApi = {
  getAll: async (query?: CalculatorQuery): Promise<CalculatorListResponse> => {
    if (query?.page !== undefined) return calculatorsApi.getPage(query);
    const limit = CALCULATOR_PAGE_LIMIT;
    const first = await calculatorsApi.getPage({ ...query, page: 1, limit });
    const calculators = [...first.calculators];
    let more = first.hasMore !== false && first.calculators.length > 0;
    for (let page = 2; more && page <= MAX_CALCULATOR_PAGES; page++) {
      const next = await calculatorsApi.getPage({ ...query, page, limit });
      calculators.push(...next.calculators);
      more = next.hasMore !== false && next.calculators.length > 0;
    }
    return {
      ...first,
      calculators,
      total: calculators.length,
      page: 1,
      limit: calculators.length,
    };
  },

  getPage: async (query: CalculatorQuery): Promise<CalculatorListResponse> => {
    const params = new URLSearchParams();
    if (query?.search) params.append('search', query.search);
    if (query?.calcCategory) params.append('calcCategory', query.calcCategory);
    if (query?.calculatorType) params.append('calculatorType', query.calculatorType);
    if (query?.isTemplate !== undefined)
      params.append('isTemplate', query.isTemplate.toString());
    if (query?.isPublic !== undefined)
      params.append('isPublic', query.isPublic.toString());
    if (query?.page) params.append('page', query.page.toString());
    if (query?.limit) params.append('limit', query.limit.toString());
    if (query?.summary) params.append('summary', 'true');

    const queryString = params.toString();
    return apiClient.get<CalculatorListResponse>(
      `/calculators${queryString ? `?${queryString}` : ''}`,
    ) as Promise<CalculatorListResponse>;
  },

  getById: async (id: string): Promise<Calculator> => {
    return apiClient.get<Calculator>(`/calculators/${id}`) as Promise<Calculator>;
  },

  create: async (data: CreateCalculatorData): Promise<Calculator> => {
    return apiClient.post<Calculator>('/calculators', data) as Promise<Calculator>;
  },

  update: async (id: string, data: UpdateCalculatorData): Promise<Calculator> => {
    return apiClient.put<Calculator>(`/calculators/${id}`, data) as Promise<Calculator>;
  },

  delete: async (id: string): Promise<void> => {
    return apiClient.delete<void>(`/calculators/${id}`) as Promise<void>;
  },

  createField: async (data: CreateFieldData): Promise<CalculatorField> => {
    const { calculatorId, ...fieldData } = data;
    return apiClient.post<CalculatorField>(
      `/calculators/${calculatorId}/fields`,
      fieldData,
    ) as Promise<CalculatorField>;
  },

  updateField: async (
    calculatorId: string,
    fieldId: string,
    data: UpdateFieldData,
  ): Promise<CalculatorField> => {
    return apiClient.put<CalculatorField>(
      `/calculators/${calculatorId}/fields/${fieldId}`,
      data,
    ) as Promise<CalculatorField>;
  },

  deleteField: async (calculatorId: string, fieldId: string): Promise<void> => {
    return apiClient.delete<void>(
      `/calculators/${calculatorId}/fields/${fieldId}`,
    ) as Promise<void>;
  },

  execute: async (data: ExecuteCalculatorData): Promise<ExecutionResult> => {
    const { calculatorId, ...executeData } = data;
    return apiClient.post<ExecutionResult>(
      `/calculators/${calculatorId}/execute`,
      executeData,
    ) as Promise<ExecutionResult>;
  },

  sheetMetalLookup: async (
    tableName: string,
    params: Record<string, any>,
  ): Promise<{
    value: number | null;
    kerf?: number;
    sampleQty?: number;
    setupTimeMin?: number;
    row?: any;
    resolution?: {
      policy?: string;
      nearestRows?: { columns: Record<string, string | number> }[];
    };
    fromMachineSpec?: boolean;
  }> => {
    return apiClient.post('/calculators/sheet-metal/lookups', {
      tableName,
      params,
    }) as Promise<any>;
  },
};
