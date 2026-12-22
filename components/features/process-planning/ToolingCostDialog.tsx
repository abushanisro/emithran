'use client';

import { useState, useEffect, useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Calculator as CalculatorIcon, Eye, Loader2, Play } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { BOMItem } from '@/lib/api/hooks/useBOMItems';
import {
  useCalculators,
  useCalculator,
  useExecuteCalculator,
} from '@/lib/api/hooks/useCalculators';
import { useProcessCalculatorMappings } from '@/lib/api/hooks/useProcessCalculatorMappings';
import {
  useToolingCatalog,
  useToolingCatalogDomains,
} from '@/lib/api/hooks/useToolingCatalogs';
import type { ToolingCatalogItem } from '@/lib/api/tooling-catalogs';
import {
  CUSTOM_ITEM,
  ROUTE_ITEM,
  catalogItemFields,
  catalogSourceLine,
  defaultAmortization,
  domainForProcessGroup,
  processLabel,
  savedItemChoice,
  toolingTypeLabel,
  toolingTypeOptions,
} from '@/lib/costing/tooling-catalog';

import { ReferenceTable } from './ReferenceTable';

interface ToolingCostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: any) => void;
  initialData?: any;
  bomItem?: any;
  selectedProcess?: string | null;
  selectedSubProcess?: string | null;
  partProcessGroup?: string | null;
}

interface SubProcessDefinition {
  label: string;
}

interface SavedOrigin {
  isCustom?: boolean;
  catalogSource?: string | null;
  fromAppliedRoute?: boolean;
  manufacturingProcess?: string | null;
}

export function ToolingCostDialog({
  open,
  onOpenChange,
  onSubmit,
  initialData,
  bomItem,
  selectedProcess,
  selectedSubProcess,
  partProcessGroup = null,
}: ToolingCostDialogProps) {
  const [formData, setFormData] = useState({
    manufacturingProcess: '',
    subProcess: '',
    toolingType: '',
    description: '',
    specifications: '',
    unitCost: '',
    quantity: '1',
    amortizationParts: '',
    usagePercentage: '100',
    isCustom: false,
    supplier: '',
    leadTime: '',
    notes: '',
  });

  const [catalogItemId, setCatalogItemId] = useState<string>('');
  const saved = (initialData ?? null) as SavedOrigin | null;
  const amortizationDefault = defaultAmortization(
    (bomItem as Partial<BOMItem> | undefined)?.resolvedCostingInputs,
  );

  const [calculatorOpen, setCalculatorOpen] = useState<boolean>(false);
  const [calculatorTarget, setCalculatorTarget] = useState<string | null>(null);
  const [selectedCalculatorId, setSelectedCalculatorId] = useState<string>('');
  const [calculatorInputs, setCalculatorInputs] = useState<Record<string, any>>({});
  const [calculatorResults, setCalculatorResults] = useState<Record<string, any> | null>(
    null,
  );
  const [lookupTableOpen, setLookupTableOpen] = useState<boolean>(false);
  const [selectedLookupField, setSelectedLookupField] = useState<any>(null);

  useEffect(() => {
    if (initialData) {
      setFormData({
        manufacturingProcess: initialData.manufacturingProcess || '',
        subProcess: initialData.subProcess || '',
        toolingType: initialData.toolingType || '',
        description: initialData.description || '',
        specifications: initialData.specifications || '',
        unitCost: initialData.unitCost?.toString() || '',
        quantity: initialData.quantity?.toString() || '1',
        amortizationParts: initialData.amortizationParts?.toString() || '',
        usagePercentage: initialData.usagePercentage?.toString() || '100',
        isCustom: initialData.isCustom || false,
        supplier: initialData.supplier || '',
        leadTime: initialData.leadTime?.toString() || '',
        notes: initialData.notes || '',
      });
      setCatalogItemId(savedItemChoice(initialData as SavedOrigin));
    } else {
      setCatalogItemId('');
      setFormData({
        manufacturingProcess: selectedProcess || '',
        subProcess: selectedSubProcess || '',
        toolingType: '',
        description: '',
        specifications: '',
        unitCost: '',
        quantity: '1',
        amortizationParts: amortizationDefault ? String(amortizationDefault.parts) : '',
        usagePercentage: '100',
        isCustom: false,
        supplier: '',
        leadTime: '',
        notes: '',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open; the default is read from the part as it is then
  }, [initialData, open, selectedProcess, selectedSubProcess]);

  const calculateTotalCost = () => {
    const unitCost = parseFloat(formData.unitCost) || 0;
    const quantity = parseFloat(formData.quantity) || 1;
    const amortizationParts = parseFloat(formData.amortizationParts) || 1;
    const usagePercentage = parseFloat(formData.usagePercentage) || 100;

    const totalToolingCost = unitCost * quantity;
    const costPerPart = (totalToolingCost / amortizationParts) * (usagePercentage / 100);

    return {
      totalToolingCost,
      costPerPart,
    };
  };

  const { totalToolingCost, costPerPart } = calculateTotalCost();

  const { data: calculatorsData } = useCalculators();
  const { data: selectedCalculator } = useCalculator(selectedCalculatorId);
  const executeCalculator = useExecuteCalculator();

  const { data: machiningMappingsData } = useProcessCalculatorMappings(
    { processGroup: 'Machining', limit: 1000 },
    { enabled: open },
  );
  const machiningOperations = useMemo<Array<[string, SubProcessDefinition]>>(() => {
    const rows = machiningMappingsData?.mappings ?? [];
    const seen = new Set<string>();
    const ops: Array<[string, SubProcessDefinition]> = [];
    for (const m of rows) {
      if (!m.operation || seen.has(m.operation)) continue;
      seen.add(m.operation);
      ops.push([m.operation, { label: m.operation }]);
    }
    return ops.sort((a, b) => a[0].localeCompare(b[0]));
  }, [machiningMappingsData]);

  const { data: catalogDomains = [] } = useToolingCatalogDomains(open);
  const { data: catalog, isLoading: catalogLoading } = useToolingCatalog(
    open && formData.manufacturingProcess ? formData.manufacturingProcess : undefined,
  );
  const catalogItemsByKind = useMemo(() => {
    const groups = new Map<string, ToolingCatalogItem[]>();
    for (const item of catalog?.items ?? [])
      groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);
    return [...groups.entries()];
  }, [catalog]);
  const pickedItem = catalog?.items.find((i) => i.id === catalogItemId) ?? null;

  const partDomain = domainForProcessGroup(partProcessGroup, catalogDomains);
  const routeToolWithoutProcess =
    saved?.fromAppliedRoute === true && !saved.manufacturingProcess;
  useEffect(() => {
    if (!open || selectedProcess || !partDomain) return;
    if (initialData && !routeToolWithoutProcess) return;
    setFormData((prev) =>
      prev.manufacturingProcess ? prev : { ...prev, manufacturingProcess: partDomain },
    );
  }, [open, initialData, selectedProcess, partDomain, routeToolWithoutProcess]);
  const isCustom = catalogItemId === CUSTOM_ITEM;
  const isRouteItem = catalogItemId === ROUTE_ITEM;
  const fromDatabase = !isCustom && catalogItemId !== '';
  const typed = isCustom || (catalogItemId === '' && !!initialData);
  const showDetails = fromDatabase || typed;
  const savedSourceGone =
    !!catalog &&
    !!saved?.catalogSource &&
    !catalog.items.some((i) => i.id === saved.catalogSource)
      ? saved.catalogSource
      : null;
  const typeOptions = toolingTypeOptions(catalog?.items, formData.toolingType);

  const pickCatalogItem = (id: string) => {
    setCatalogItemId(id);
    const item = catalog?.items.find((i) => i.id === id);
    if (item)
      setFormData((prev) => ({ ...prev, ...catalogItemFields(item), isCustom: false }));
    else if (id === CUSTOM_ITEM) setFormData((prev) => ({ ...prev, isCustom: true }));
  };

  const [lookupTableData, setLookupTableData] = useState<any>(null);

  useEffect(() => {
    if (!open) {
      setCalculatorOpen(false);
      setCalculatorTarget(null);
      setSelectedCalculatorId('');
      setCalculatorInputs({});
      setCalculatorResults(null);
      setLookupTableOpen(false);
      setSelectedLookupField(null);
    }
  }, [open]);

  const autoPopulateFromBOM = () => {
    if (!bomItem || !selectedCalculator) return;

    const bomFieldMapping: Record<string, any> = {
      weight:
        bomItem.weight || bomItem.unitWeight || bomItem.netWeight || bomItem.grossWeight,
      length: bomItem.length || bomItem.maxLength || bomItem.overallLength,
      width: bomItem.width || bomItem.maxWidth || bomItem.overallWidth,
      height: bomItem.height || bomItem.maxHeight || bomItem.overallHeight,
      diameter: bomItem.diameter || bomItem.maxDiameter || bomItem.outerDiameter,
      thickness: bomItem.thickness || bomItem.wallThickness,
      quantity: bomItem.quantity || 1,
      volume: bomItem.volume || bomItem.totalVolume,
      surface_area: bomItem.surfaceArea || bomItem.totalSurfaceArea,
      material_grade: bomItem.materialGrade || bomItem.material,
      hardness: bomItem.hardness,
      tolerance: bomItem.tolerance || bomItem.surfaceFinish,
      batch_size: bomItem.batchSize || bomItem.quantity,
    };

    const newInputs: Record<string, any> = {};
    selectedCalculator.fields
      ?.filter((field: any) => field.fieldType !== 'calculated')
      .forEach((field: any) => {
        const bomValue = bomFieldMapping[field.fieldName];
        if (bomValue !== undefined && bomValue !== null && bomValue !== '') {
          newInputs[field.fieldName] = bomValue;
        }
      });

    setCalculatorInputs(newInputs);
  };

  const handleExecuteCalculator = async () => {
    try {
      const result = await executeCalculator.mutateAsync({
        calculatorId: selectedCalculatorId,
        inputValues: calculatorInputs,
      });

      if (result.success) {
        setCalculatorResults(result.results);
      }
    } catch (error) {
      console.error('Calculator execution failed:', error);
    }
  };

  const handleUseCalculatorValue = (value: number, targetField?: string) => {
    const fieldToUpdate = targetField || calculatorTarget;
    if (fieldToUpdate) {
      setFormData((prev) => ({
        ...prev,
        [fieldToUpdate]: value.toString(),
      }));
      setCalculatorOpen(false);
      setCalculatorTarget(null);
    }
  };

  const handleViewLookupTable = async (field: any) => {
    setSelectedLookupField(field);
    setLookupTableOpen(true);

    try {
      const { processesApi } = await import('@/lib/api/processes');

      if (field.sourceField) {
        let tableId = field.sourceField;
        if (field.sourceField.startsWith('from_')) {
          tableId = field.sourceField.replace('from_', '');
        }
        const table = await processesApi.getReferenceTable(tableId);
        if (table) {
          const processedRows =
            table.rows?.map((row: any) => (row.rowData ? row.rowData : row)) || [];
          const tableData = {
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: table.tableName,
            tableId: table.id,
            column_definitions: table.columnDefinitions || [],
            rows: processedRows,
          };
          setLookupTableData(tableData);
          return;
        }
      }

      const processId: string | undefined =
        (selectedCalculator as any)?.associatedProcessId ||
        (selectedCalculator as any)?.processId;

      if (processId) {
        const tables = await processesApi.getReferenceTables(processId);
        const fieldLabel = (field.displayLabel || field.fieldName || '').toLowerCase();
        const fieldName = (field.fieldName || '').toLowerCase();

        let matched = tables.find((t: any) => {
          const tableName = (t.tableName || '').toLowerCase();

          if (tableName.includes(fieldLabel) || fieldLabel.includes(tableName))
            return true;
          if (tableName.includes(fieldName) || fieldName.includes(tableName)) return true;

          if (fieldName.includes('viscosity') && tableName.includes('viscosity'))
            return true;
          if (fieldName.includes('temperature') && tableName.includes('temp'))
            return true;
          if (fieldName.includes('pressure') && tableName.includes('pressure'))
            return true;
          if (fieldName.includes('speed') && tableName.includes('speed')) return true;
          if (fieldName.includes('feed') && tableName.includes('feed')) return true;
          if (fieldName.includes('cutting') && tableName.includes('cutting')) return true;
          if (fieldName.includes('tooling') && tableName.includes('tool')) return true;
          if (fieldName.includes('cavities') && tableName.includes('cavit')) return true;
          if (fieldName.includes('cavity') && tableName.includes('cavit')) return true;
          if (fieldName.includes('recommendation') && tableName.includes('recommend'))
            return true;

          return false;
        });

        if (matched) {
          const processedRows =
            matched.rows?.map((row: any) => (row.rowData ? row.rowData : row)) || [];
          const tableData = {
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: matched.tableName,
            tableId: matched.id,
            column_definitions: matched.columnDefinitions || [],
            rows: processedRows,
          };
          setLookupTableData(tableData);
          return;
        }
      }
    } catch (error) {
      console.error('Error fetching lookup table:', error);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const submitData = {
      manufacturingProcess: formData.manufacturingProcess || null,
      subProcess: formData.subProcess || null,
      catalogSource: fromDatabase && !isRouteItem ? catalogItemId : null,
      toolingType: formData.toolingType,
      description: formData.description,
      specifications: formData.specifications,
      unitCost: parseFloat(formData.unitCost) || 0,
      quantity: parseInt(formData.quantity) || 1,
      amortizationParts: parseInt(formData.amortizationParts) || 1,
      usagePercentage: parseFloat(formData.usagePercentage) || 100,
      isCustom:
        fromDatabase && !isRouteItem
          ? false
          : isCustom || isRouteItem || formData.isCustom,
      supplier: formData.supplier,
      leadTime: parseInt(formData.leadTime) || 0,
      notes: formData.notes,
      totalCost: costPerPart,
      totalToolingInvestment: totalToolingCost,
    };

    onSubmit(submitData);
  };

  const isMachiningSelected = formData.manufacturingProcess === 'machining';
  const availableSubProcesses = isMachiningSelected ? machiningOperations : [];
  const processOptions =
    formData.manufacturingProcess &&
    !catalogDomains.some((d) => d.key === formData.manufacturingProcess)
      ? [
          ...catalogDomains,
          {
            key: formData.manufacturingProcess,
            label: processLabel(formData.manufacturingProcess, catalogDomains),
          },
        ]
      : catalogDomains;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {initialData ? 'Edit Tooling Item' : 'Add Tooling Item'}
            {selectedProcess && selectedSubProcess && (
              <div className="flex items-center gap-2 mt-2">
                <Badge variant="secondary" className="text-xs">
                  {processLabel(selectedProcess, catalogDomains)}
                </Badge>
                <span className="text-xs text-muted-foreground">→</span>
                <Badge variant="outline" className="text-xs">
                  {machiningOperations.find(([key]) => key === selectedSubProcess)?.[1]
                    ?.label ?? selectedSubProcess}
                </Badge>
              </div>
            )}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-secondary/20 rounded-lg">
            <div
              className={
                availableSubProcesses.length > 0 || formData.subProcess
                  ? 'space-y-2'
                  : 'space-y-2 md:col-span-2'
              }
            >
              <Label htmlFor="manufacturingProcess">Manufacturing Process</Label>
              <Select
                value={formData.manufacturingProcess}
                onValueChange={(value) => {
                  setCatalogItemId('');
                  setFormData((prev) => ({
                    ...prev,
                    manufacturingProcess: value,
                    subProcess: '',
                  }));
                }}
              >
                <SelectTrigger id="manufacturingProcess">
                  <SelectValue placeholder="Select manufacturing process" />
                </SelectTrigger>
                <SelectContent>
                  {processOptions.map((d) => (
                    <SelectItem key={d.key} value={d.key}>
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {(availableSubProcesses.length > 0 || formData.subProcess) && (
              <div className="space-y-2">
                <Label htmlFor="subProcess">Sub-Process</Label>
                <Select
                  value={formData.subProcess}
                  onValueChange={(value) =>
                    setFormData((prev) => ({ ...prev, subProcess: value }))
                  }
                >
                  <SelectTrigger id="subProcess">
                    <SelectValue placeholder="Any operation" />
                  </SelectTrigger>
                  <SelectContent>
                    {formData.subProcess &&
                      !availableSubProcesses.some(
                        ([key]) => key === formData.subProcess,
                      ) && (
                        <SelectItem value={formData.subProcess}>
                          {formData.subProcess}
                        </SelectItem>
                      )}
                    {availableSubProcesses.map(([key, subProcess]) => (
                      <SelectItem key={key} value={key}>
                        {subProcess.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="catalogItem">Tooling Item *</Label>
              <Select
                value={catalogItemId}
                onValueChange={pickCatalogItem}
                disabled={!formData.manufacturingProcess}
                required={!initialData}
              >
                <SelectTrigger id="catalogItem">
                  <SelectValue
                    placeholder={
                      !formData.manufacturingProcess
                        ? 'Select process first'
                        : catalogLoading
                          ? 'Loading catalog…'
                          : 'Select an item'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {isRouteItem && (
                    <SelectItem value={ROUTE_ITEM}>
                      {formData.description || 'Tool of the applied route'} · costed by
                      the applied route
                    </SelectItem>
                  )}
                  {savedSourceGone && (
                    <SelectItem value={savedSourceGone}>
                      {formData.description || 'Saved item'} · no longer in the catalog
                    </SelectItem>
                  )}
                  {catalogItemsByKind.map(([kind, items]) => (
                    <div key={kind}>
                      <div className="px-2 py-1 text-xs font-semibold text-muted-foreground uppercase">
                        {kind}
                      </div>
                      {items.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                          {item.details ? ` · ${item.details}` : ''}
                        </SelectItem>
                      ))}
                    </div>
                  ))}
                  {!saved?.fromAppliedRoute && (
                    <>
                      <div className="border-t" />
                      <SelectItem value={CUSTOM_ITEM}>
                        Custom item (not in the catalog)
                      </SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
              {pickedItem && (
                <p className="text-xs text-muted-foreground">
                  Why: {catalogSourceLine(pickedItem)}
                </p>
              )}
              {isRouteItem && (
                <p className="text-xs text-muted-foreground">
                  Costed by the applied route: its cost is worked out again at every
                  Apply.
                </p>
              )}
              {catalog && catalog.unpriced.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Not offered, no price on file:{' '}
                  {catalog.unpriced.map((u) => u.name).join(', ')}
                </p>
              )}
            </div>
          </div>

          {fromDatabase && (
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 rounded-lg border bg-muted/20 p-4 text-sm">
              <dt className="text-muted-foreground">Tooling type</dt>
              <dd className="font-medium">
                {toolingTypeLabel(formData.toolingType) || '—'}
              </dd>
              <dt className="text-muted-foreground">Description</dt>
              <dd className="font-medium">{formData.description || '—'}</dd>
              {formData.specifications && (
                <>
                  <dt className="text-muted-foreground">Details</dt>
                  <dd className="text-muted-foreground">{formData.specifications}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Unit cost</dt>
              <dd className="font-medium tabular-nums">
                $
                {(parseFloat(formData.unitCost) || 0).toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 4,
                })}
              </dd>
            </dl>
          )}

          {typed && (
            <>
              {isCustom && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="toolingType">Tooling Type *</Label>
                    <Select
                      value={formData.toolingType}
                      onValueChange={(value) => {
                        setFormData((prev) => ({ ...prev, toolingType: value }));
                      }}
                      required
                    >
                      <SelectTrigger id="toolingType">
                        <SelectValue placeholder="Select tooling type" />
                      </SelectTrigger>
                      <SelectContent>
                        {typeOptions.map((type) => (
                          <SelectItem key={type} value={type}>
                            {toolingTypeLabel(type)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="customReason">Why it is not from the catalog *</Label>
                    <Input
                      id="customReason"
                      value={formData.notes}
                      onChange={(e) => {
                        setFormData((prev) => ({ ...prev, notes: e.target.value }));
                      }}
                      placeholder="e.g. Supplier quote Q-1042"
                      minLength={3}
                      required
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="description">Description *</Label>
                  <Input
                    id="description"
                    value={formData.description}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="Tool description (e.g., 10mm End Mill)"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="specifications">Technical Specifications</Label>
                  <Input
                    id="specifications"
                    value={formData.specifications}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, specifications: e.target.value }))
                    }
                    placeholder="HSS, TiN Coated, 4-Flute"
                  />
                </div>
              </div>

              <div className="space-y-2 md:max-w-xs">
                <Label htmlFor="unitCost">Unit Cost ($) *</Label>
                <div className="flex gap-2">
                  <Input
                    id="unitCost"
                    type="number"
                    step="0.01"
                    min="0"
                    value={formData.unitCost}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, unitCost: e.target.value }))
                    }
                    placeholder="0.00"
                    required
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-10 w-10"
                    title="Work the unit cost out with a calculator"
                    onClick={() => {
                      setCalculatorTarget('unitCost');
                      setCalculatorOpen(true);
                    }}
                  >
                    <CalculatorIcon className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </>
          )}

          {showDetails && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="quantity">Quantity Required</Label>
                <Input
                  id="quantity"
                  type="number"
                  min="1"
                  value={formData.quantity}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, quantity: e.target.value }))
                  }
                  placeholder="1"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="usagePercentage">Usage % for this Part</Label>
                <Input
                  id="usagePercentage"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={formData.usagePercentage}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, usagePercentage: e.target.value }))
                  }
                  placeholder="100"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="amortizationParts">Spread Over (Parts) *</Label>
                <Input
                  id="amortizationParts"
                  type="number"
                  min="1"
                  value={formData.amortizationParts}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      amortizationParts: e.target.value,
                    }))
                  }
                  placeholder="e.g. 10000"
                  required
                />
              </div>
              {amortizationDefault &&
                formData.amortizationParts === String(amortizationDefault.parts) && (
                  <p className="text-xs text-muted-foreground md:col-span-3 -mt-2">
                    Spread over the part&apos;s lifetime volume: {amortizationDefault.why}
                  </p>
                )}
            </div>
          )}

          {showDetails && formData.unitCost && formData.amortizationParts && (
            <div className="bg-muted/30 p-4 rounded-lg border">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-muted-foreground">Total Tooling Investment</span>
                  <div className="font-semibold tabular-nums">
                    $
                    {totalToolingCost.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                    })}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">Cost per Part</span>
                  <div className="font-bold text-success tabular-nums">
                    ${costPerPart.toLocaleString('en-US', { minimumFractionDigits: 4 })}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end space-x-2 pt-4 border-t">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">
              {initialData ? 'Update Tooling' : 'Add Tooling'}
            </Button>
          </div>
        </form>

        <Sheet
          open={calculatorOpen}
          onOpenChange={(open) => {
            if (!open && lookupTableOpen) {
              return;
            }
            if (!open) {
              setLookupTableOpen(false);
              setSelectedLookupField(null);
              setLookupTableData(null);
            }
            setCalculatorOpen(open);
          }}
          modal={false}
        >
          <SheetContent
            side="right"
            className="w-[600px] sm:w-[700px] overflow-y-auto overflow-x-hidden"
            style={{
              overflowY: 'auto',
              overflowX: 'hidden',
              pointerEvents: 'auto',
              touchAction: 'pan-y',
            }}
          >
            <SheetHeader>
              <SheetTitle>Calculator - Unit Cost</SheetTitle>
            </SheetHeader>

            <div
              className="mt-6 space-y-6 pb-20"
              style={{
                minHeight: '100%',
                pointerEvents: 'auto',
              }}
            >
              <div className="space-y-2">
                <Label>Select Calculator</Label>
                <Select
                  value={selectedCalculatorId}
                  onValueChange={(value) => {
                    setSelectedCalculatorId(value);
                    setCalculatorInputs({});
                    setCalculatorResults(null);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a calculator" />
                  </SelectTrigger>
                  <SelectContent>
                    {calculatorsData?.calculators?.map((calc: any) => (
                      <SelectItem key={calc.id} value={calc.id}>
                        {calc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {bomItem && (
                <div className="space-y-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={autoPopulateFromBOM}
                    className="w-full"
                    disabled={!selectedCalculator}
                  >
                    Auto-fill from BOM Data
                  </Button>
                  {!selectedCalculator && (
                    <p className="text-xs text-muted-foreground text-center">
                      Select a calculator above to enable auto-fill
                    </p>
                  )}
                </div>
              )}

              {selectedCalculator && (
                <>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">Input Values</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {selectedCalculator.fields
                        ?.filter((field: any) => field.fieldType !== 'calculated')
                        .map((field: any) => {
                          const isLookupTableField =
                            (field.fieldType === 'database_lookup' && field.dataSource) ||
                            (field.sourceField && field.sourceField.startsWith('from_'));

                          return (
                            <div key={field.id} className="space-y-2">
                              <Label htmlFor={field.fieldName}>
                                {field.displayLabel || field.fieldName}
                                {field.unit && (
                                  <span className="text-muted-foreground ml-1">
                                    ({field.unit})
                                  </span>
                                )}
                              </Label>

                              {isLookupTableField ? (
                                <div className="flex gap-2">
                                  <Input
                                    id={field.fieldName}
                                    type="number"
                                    step="0.01"
                                    value={calculatorInputs[field.fieldName] || ''}
                                    onChange={(e) =>
                                      setCalculatorInputs({
                                        ...calculatorInputs,
                                        [field.fieldName]:
                                          parseFloat(e.target.value) || 0,
                                      })
                                    }
                                    placeholder={`Enter ${field.displayLabel || field.fieldName}`}
                                    className="flex-1"
                                  />
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleViewLookupTable(field)}
                                    className="px-3"
                                    title="View reference table"
                                  >
                                    <Eye className="h-4 w-4" />
                                  </Button>
                                </div>
                              ) : (
                                <Input
                                  id={field.fieldName}
                                  type={field.dataType === 'number' ? 'number' : 'text'}
                                  step={field.dataType === 'number' ? '0.01' : undefined}
                                  value={calculatorInputs[field.fieldName] || ''}
                                  onChange={(e) => {
                                    const value =
                                      field.dataType === 'number'
                                        ? parseFloat(e.target.value) || 0
                                        : e.target.value;
                                    setCalculatorInputs((prev) => ({
                                      ...prev,
                                      [field.fieldName]: value,
                                    }));
                                  }}
                                  placeholder={`Enter ${field.displayLabel || field.fieldName}`}
                                />
                              )}

                              {field.description && (
                                <p className="text-xs text-muted-foreground">
                                  {field.description}
                                </p>
                              )}
                            </div>
                          );
                        })}
                    </CardContent>
                  </Card>

                  <Button
                    onClick={handleExecuteCalculator}
                    disabled={executeCalculator.isPending}
                    className="w-full"
                  >
                    {executeCalculator.isPending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Calculating...
                      </>
                    ) : (
                      <>
                        <Play className="mr-2 h-4 w-4" />
                        Calculate
                      </>
                    )}
                  </Button>

                  {calculatorResults && (
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Results</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-4">
                          {selectedCalculator.fields
                            ?.filter((field: any) => field.fieldType === 'calculated')
                            .map((field: any) => {
                              const value = calculatorResults[field.fieldName];
                              return (
                                <div
                                  key={field.id}
                                  className="flex items-center justify-between p-3 bg-muted rounded"
                                >
                                  <div>
                                    <p className="font-medium">
                                      {field.displayLabel || field.fieldName}
                                    </p>
                                    {field.description && (
                                      <p className="text-sm text-muted-foreground">
                                        {field.description}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-lg">
                                      {typeof value === 'number'
                                        ? value.toFixed(2)
                                        : value}
                                      {field.unit && (
                                        <span className="text-sm text-muted-foreground ml-1">
                                          {field.unit}
                                        </span>
                                      )}
                                    </span>
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        handleUseCalculatorValue(
                                          value,
                                          calculatorTarget ?? undefined,
                                        )
                                      }
                                      disabled={typeof value !== 'number'}
                                    >
                                      Use Value
                                    </Button>
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </>
              )}
            </div>
          </SheetContent>
        </Sheet>

        <Sheet open={lookupTableOpen} onOpenChange={setLookupTableOpen} modal={false}>
          <SheetContent
            side="left"
            className="w-[800px] sm:w-[900px]"
            style={{ overflowY: 'auto' }}
          >
            <SheetHeader>
              <SheetTitle>
                Reference Table -{' '}
                {selectedLookupField?.displayLabel || selectedLookupField?.fieldName}
              </SheetTitle>
            </SheetHeader>

            <div className="mt-6 flex flex-col h-[calc(100vh-200px)]">
              {lookupTableData && (
                <ReferenceTable
                  columns={lookupTableData.column_definitions}
                  rows={lookupTableData.rows}
                  fieldLabel={
                    selectedLookupField?.displayLabel ||
                    selectedLookupField?.fieldName ||
                    'this input'
                  }
                  onPick={(value) => {
                    if (selectedLookupField)
                      setCalculatorInputs((prev: Record<string, any>) => ({
                        ...prev,
                        [selectedLookupField.fieldName]: value,
                      }));
                    setLookupTableOpen(false);
                    setSelectedLookupField(null);
                    setLookupTableData(null);
                  }}
                />
              )}

              {!lookupTableData && selectedLookupField && (
                <div className="flex-1 flex items-center justify-center">
                  <div className="text-center text-muted-foreground">
                    <div className="mb-2">Loading lookup table data...</div>
                    <div className="text-xs">Field: {selectedLookupField.fieldName}</div>
                  </div>
                </div>
              )}
            </div>
          </SheetContent>
        </Sheet>
      </DialogContent>
    </Dialog>
  );
}
