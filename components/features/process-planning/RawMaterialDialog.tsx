'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Loader2, Calculator as CalculatorIcon, Play, Eye } from '@/components/ui/icons';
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
import {
  type BlankSpecDto,
  type CalculationTraceStep,
  type ConfidenceLevel,
} from '@/lib/api/hooks/useBOMItems';
import {
  useCalculators,
  useCalculator,
  useExecuteCalculator,
} from '@/lib/api/hooks/useCalculators';
import { useFactoryCurrency, useFxRate } from '@/lib/api/hooks/useFx';
import {
  useRawMaterials,
  useRawMaterialFilterOptions,
  useMaterialAliases,
  type RawMaterial,
} from '@/lib/api/hooks/useRawMaterials';
import {
  MATERIAL_PRICE_CURRENCY,
  MATERIAL_PRICE_SYMBOL,
  materialUnitCostUsd,
  priceInDisplayCurrency,
  shownUnitPrice,
  storedPriceText,
} from '@/lib/costing/material-location-price';
import {
  fieldsOfRecord,
  pricesDiffer,
  rateFromDisplay,
  rateInDisplay,
  unitCostInUseUsd,
  type SavedMaterialRecord,
} from '@/lib/costing/material-record-edit';
import {
  grossForScrap,
  isStockDrivenBlank,
  scrapPctOf,
} from '@/lib/costing/material-usage';

import { CalculationTracePanel } from './CalculationTracePanel';
import { ReferenceTable } from './ReferenceTable';

const DENSE_FIELDS = [
  '[&_input]:h-8 [&_input]:rounded-sm [&_input]:px-2.5 [&_input]:text-xs',
  '[&_[role=combobox]]:h-8 [&_[role=combobox]]:rounded-sm [&_[role=combobox]]:px-2.5 [&_[role=combobox]]:text-xs',
].join(' ');

const CALCULATOR_PROPERTY_MAPPINGS: Record<string, string> = {
  meltingTempCelsius: 'meltingTempC',
  densityKgM3: 'densityKgM3',
  costPerKg: 'cost',
  costPerUnit: 'unitCost',
  utsMpa: 'ultimateTensileStrength',
  ytsMpa: 'yieldTensileStrength',
  thermalConductivityWMK: 'thermalConductivityMelt',
  specificHeatJGK: 'specificHeatMelt',
  moldTempCelsiusMin: 'moldTempC',
  moldTempCelsiusMax: 'moldTempC',
  ejectDeflectionTempCelsius: 'ejectDeflectionTempC',
  material: 'material',
  materialGrade: 'materialGrade',
  materialGroup: 'materialGroup',
  materialType: 'materialType',
  materialDescription: 'materialDescription',
  application: 'application',
  density: 'densityKgM3',
  ultimateTensileStrength: 'ultimateTensileStrength',
  yieldTensileStrength: 'yieldTensileStrength',
  shearingStrength: 'shearingStrength',
  meltingTempC: 'meltingTempC',
  moldTempC: 'moldTempC',
  ejectDeflectionTempC: 'ejectDeflectionTempC',
  thermalConductivityMelt: 'thermalConductivityMelt',
  specificHeatMelt: 'specificHeatMelt',
  clampingPressureMpa: 'clampingPressureMpa',
  regrindingPercentage: 'regrindingPercentage',
  regrinding: 'regrinding',
  cost: 'cost',
  unitCost: 'unitCost',
  currency: 'currency',
  location: 'location',
  country: 'country',
  shape: 'shape',
  astmStandard: 'astmStandard',
  dinStandard: 'dinStandard',
  enStandard: 'enStandard',
  jisStandard: 'jisStandard',
};

function formatFormulaWithValues(
  formula: string | null | undefined,
  results: Record<string, any>,
  inputs: Record<string, any>,
): string | null {
  if (!formula) return null;
  return formula.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const raw = results[name] !== undefined ? results[name] : inputs[name];
    const val = raw?.value !== undefined ? raw.value : raw;
    if (typeof val === 'number') {
      const fixed = val.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      return fixed || '0';
    }
    if (typeof val === 'string' && val !== '') return val;
    return `{${name}}`;
  });
}

interface RawMaterialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: any) => void;
  estimateId?: string;
  editData?: any;
  bomItemData?: any;
  location?: string;
  batchSize?: number;
}

export function RawMaterialDialog({
  open,
  onOpenChange,
  onSubmit,
  editData,
  bomItemData,
  location,
  batchSize,
}: RawMaterialDialogProps) {
  const factoryCurrency = useFactoryCurrency(location).data;
  const isUsdFactory = factoryCurrency?.code === MATERIAL_PRICE_CURRENCY;
  const factoryRate = useFxRate({
    base: MATERIAL_PRICE_CURRENCY,
    quote: factoryCurrency?.code,
    rateType: 'reference',
    enabled: !isUsdFactory,
  }).data?.rate;
  const displaySymbol = factoryCurrency?.symbol;
  const usdToDisplay = isUsdFactory ? 1 : factoryRate;
  const hasDisplayCurrency = !!displaySymbol && usdToDisplay != null;
  const nestingBlankSpec = undefined as BlankSpecDto | undefined;
  const hasRealNesting =
    nestingBlankSpec?.form === 'sheet' &&
    typeof nestingBlankSpec.partsPerSheet === 'number';
  const nestingIsTrustworthy =
    hasRealNesting && nestingBlankSpec.nestingDimensionConfidence === 'verified';
  const isSheetMetalItem = nestingBlankSpec?.form === 'sheet';
  const stockDriven = isStockDrivenBlank(nestingBlankSpec);
  const grossIsDerived = nestingIsTrustworthy || stockDriven;
  const derivedGrossKg: number | null = grossIsDerived
    ? (nestingBlankSpec?.grossWeightKg ?? null)
    : null;
  const usageIsLinked = isSheetMetalItem || stockDriven;
  const [materialGroup, setMaterialGroup] = useState<string>('');
  const [country, setCountry] = useState<string>('');
  const [selectedQuarter, setSelectedQuarter] = useState<string>('q1');
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>('');
  const [grossUsage, setGrossUsage] = useState<number | ''>('');
  const [netUsage, setNetUsage] = useState<number | ''>('');
  const [scrap, setScrap] = useState<number | ''>('');
  const [overhead, setOverhead] = useState<number | ''>('');
  const [manualUnitCost, setManualUnitCost] = useState<number>(0);
  const [reclaimRate, setReclaimRate] = useState<number | ''>(0);
  const [recordPriceInUse, setRecordPriceInUse] = useState(false);
  const [cadFilled, setCadFilled] = useState(false);

  const [calculatorOpen, setCalculatorOpen] = useState<boolean>(false);
  const [calculatorTarget, setCalculatorTarget] = useState<
    'grossUsage' | 'netUsage' | null
  >(null);
  const [selectedCalculatorId, setSelectedCalculatorId] = useState<string>('');
  const [calculatorInputs, setCalculatorInputs] = useState<Record<string, any>>({});
  const [calculatorResults, setCalculatorResults] = useState<Record<string, any> | null>(
    null,
  );
  const [calculatorWarnings, setCalculatorWarnings] = useState<string[]>([]);

  const [grossUsageOverridden, setGrossUsageOverridden] = useState(false);
  const [grossUsageOverrideReason, setGrossUsageOverrideReason] = useState('');
  const [scrapDraft, setScrapDraft] = useState<string | null>(null);

  const [selectedLookupField, setSelectedLookupField] = useState<any>(null);
  const [showLookupTable, setShowLookupTable] = useState<boolean>(false);
  const [lookupTableData, setLookupTableData] = useState<any>(null);

  const { data: calculatorsData } = useCalculators();
  const { data: selectedCalculator } = useCalculator(selectedCalculatorId, {
    enabled: !!selectedCalculatorId,
  });
  const executeCalculator = useExecuteCalculator();

  const grossUsageCalculator = calculatorsData?.calculators?.find(
    (c: any) => c.name === 'Sheet Metal - Gross Material Usage (Nesting)',
  );
  const netUsageCalculator = calculatorsData?.calculators?.find(
    (c: any) => c.name === 'Sheet Metal - Net Material Usage',
  );

  const autoPopulateUsageCalculatorInputs = (target: 'grossUsage' | 'netUsage') => {
    const materialLabel = selectedMaterial
      ? selectedMaterial.materialGrade || selectedMaterial.material || ''
      : '';
    const thicknessMm = bomItemData?.sheetThicknessMm;
    if (target === 'netUsage') {
      setCalculatorInputs((prev) => ({
        ...prev,
        ...(materialLabel && { Material: materialLabel }),
        ...(bomItemData?.flatPatternAreaMm2 != null &&
          bomItemData.flatPatternAreaMm2 > 0 && {
            'Flat Pattern Area': bomItemData.flatPatternAreaMm2,
          }),
        ...(typeof thicknessMm === 'number' &&
          thicknessMm > 0 && { Thickness: thicknessMm }),
        ...(matDensityKgM3 != null && { 'Material Density': matDensityKgM3 }),
      }));
    } else {
      setCalculatorInputs((prev) => ({
        ...prev,
        ...(materialLabel && { Material: materialLabel }),
        ...(typeof thicknessMm === 'number' &&
          thicknessMm > 0 && { Thickness: thicknessMm }),
        ...(selectedMaterial?.shearingStrength != null &&
          selectedMaterial.shearingStrength > 0 && {
            'Shear Strength': selectedMaterial.shearingStrength,
          }),
        ...(matDensityKgM3 != null && { 'Material Density': matDensityKgM3 }),
        ...(typeof netUsage === 'number' &&
          netUsage > 0 && { 'Net Weight Per Part': netUsage }),
        'Edge Allowance': 2,
        ...(typeof batchSize === 'number' &&
          batchSize > 0 && { 'Batch Quantity': batchSize }),
      }));
    }
  };

  const autoPopulateFromBOM = () => {
    if (!bomItemData || !selectedCalculator) return;

    const bomFieldMapping: Record<string, any> = {
      weight: bomItemData.weight || bomItemData.unitWeight,
      unitWeight: bomItemData.unitWeight || bomItemData.weight,
      Weight: bomItemData.weight || bomItemData.unitWeight,
      'Weight(kg)': bomItemData.weight || bomItemData.unitWeight,

      length: bomItemData.length || bomItemData.maxLength,
      maxLength: bomItemData.maxLength || bomItemData.length,
      Length: bomItemData.length || bomItemData.maxLength,
      'Max Length': bomItemData.maxLength || bomItemData.length,
      'Max Length(mm)': bomItemData.maxLength || bomItemData.length,

      width: bomItemData.width || bomItemData.maxWidth,
      maxWidth: bomItemData.maxWidth || bomItemData.width,
      Width: bomItemData.width || bomItemData.maxWidth,
      'Max Width': bomItemData.maxWidth || bomItemData.width,
      'Max Width(mm)': bomItemData.maxWidth || bomItemData.width,

      height: bomItemData.height || bomItemData.maxHeight,
      maxHeight: bomItemData.maxHeight || bomItemData.height,
      Height: bomItemData.height || bomItemData.maxHeight,
      'Max Height': bomItemData.maxHeight || bomItemData.height,
      'Max Height(mm)': bomItemData.maxHeight || bomItemData.height,

      surfaceArea: bomItemData.surfaceArea,
      'Surface Area': bomItemData.surfaceArea,
      'Surface Area(mm²)': bomItemData.surfaceArea,
    };

    const newInputs: Record<string, any> = { ...calculatorInputs };

    selectedCalculator.fields
      ?.filter((field: any) => field.fieldType !== 'calculated')
      .forEach((field: any) => {
        const fieldName = field.fieldName;
        const displayName = field.displayLabel || field.displayName;

        const bomValue = bomFieldMapping[fieldName] || bomFieldMapping[displayName];

        if (bomValue !== undefined && bomValue !== null && bomValue !== '') {
          newInputs[fieldName] =
            typeof bomValue === 'number' ? bomValue : parseFloat(bomValue) || 0;
        }
      });

    setCalculatorInputs(newInputs);
  };

  useEffect(() => {
    if (selectedCalculator && bomItemData) {
      autoPopulateFromBOM();
    }
  }, [selectedCalculator?.id, bomItemData?.id, calculatorTarget]);

  useEffect(() => {
    if (open && selectedCalculatorId && bomItemData) {
      setTimeout(autoPopulateFromBOM, 100);
    }
  }, [open, selectedCalculatorId, bomItemData?.id]);

  const handleUseCalculatorValue = (value: number) => {
    if (calculatorTarget === 'grossUsage') {
      setGrossUsage(value);
    } else if (calculatorTarget === 'netUsage') {
      setNetUsage(value);
    }
    setCalculatorOpen(false);
    setCalculatorResults(null);
    setCalculatorWarnings([]);
    setCalculatorInputs({});
    setSelectedCalculatorId('');
  };

  const handleExecuteCalculator = async () => {
    if (!selectedCalculatorId) return;

    try {
      const result = await executeCalculator.mutateAsync({
        calculatorId: selectedCalculatorId,
        inputValues: calculatorInputs,
        ...(bomItemData?.id && { itemId: bomItemData.id }),
      });

      if (result.success) {
        setCalculatorResults(result.results);
        setCalculatorWarnings(result.warnings ?? []);
      }
    } catch (error) {}
  };

  const handleViewLookupTable = async (field: any) => {
    setSelectedLookupField(field);

    try {
      if (field.dataSource === 'raw_materials') {
        const { apiClient } = await import('@/lib/api/client');

        try {
          const response = await apiClient.get('/raw-materials/enhanced', {
            params: { limit: 500 },
          });

          if (response?.items) {
            const fieldPropertyMap: Record<string, string> = {
              meltingTempCelsius: 'Melting Temp (°C)',
              densityKgM3: 'Density (kg/m³)',
              costPerKg: 'Cost per kg ($)',
              costPerUnit: 'Cost per unit ($)',
              utsMpa: 'UTS (MPa)',
              ytsMpa: 'YTS (MPa)',
              shearingStrength: 'Shear Strength (MPa)',
              thermalConductivityWMK: 'Thermal Conductivity (W/mK)',
              specificHeatJGK: 'Specific Heat (J/gK)',
              moldTempCelsiusMin: 'Min Mold Temp (°C)',
              moldTempCelsiusMax: 'Max Mold Temp (°C)',
            };

            const columns = [
              {
                name: 'materialName',
                key: 'materialName',
                label: 'Material Name',
                dataType: 'text',
              },
              {
                name: 'materialGrade',
                key: 'materialGrade',
                label: 'Grade',
                dataType: 'text',
              },
              {
                name: 'materialClass',
                key: 'materialClass',
                label: 'Class',
                dataType: 'text',
              },
            ];

            if (field.sourceProperty && fieldPropertyMap[field.sourceProperty]) {
              columns.push({
                name: field.sourceProperty,
                key: field.sourceProperty,
                label: fieldPropertyMap[field.sourceProperty] || field.sourceProperty,
                dataType: 'number',
              });
            }

            const materialItems: Array<Record<string, unknown>> = response.items;
            const rows = materialItems
              .filter((material) => {
                if (field.sourceProperty) {
                  const v = material[field.sourceProperty];
                  return v != null && Number(v) > 0;
                }
                return true;
              })
              .map((material) => ({
                materialName: material.materialName || '',
                materialGrade: material.materialGrade || '',
                materialClass: material.materialClass ?? 'Unclassified',
                [field.sourceProperty]: material[field.sourceProperty] || 0,
              }));

            const tableData = {
              fieldName: field.fieldName,
              fieldLabel: field.displayLabel || field.fieldName,
              tableName: `Raw Materials - ${fieldPropertyMap[field.sourceProperty] || field.sourceProperty}`,
              tableId: 'raw_materials_' + field.sourceProperty,
              column_definitions: columns,
              rows: rows,
            };

            setLookupTableData(tableData);
            setShowLookupTable(true);
            return;
          }
        } catch (error) {
          console.error('Failed to fetch raw materials data:', error);
          // Fall through to existing process table logic
        }
      }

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
          setShowLookupTable(true);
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
          if (fieldName.includes('gross') && tableName.includes('weight')) return true;
          if (fieldName.includes('usage') && tableName.includes('weight')) return true;
          if (fieldName.includes('density') && tableName.includes('density')) return true;

          return false;
        });

        if (!matched && tables.length === 1) {
          matched = tables[0];
        }

        if (matched) {
          const processedRows =
            matched.rows?.map((row: any) => (row.rowData ? row.rowData : row)) || [];
          setLookupTableData({
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: matched.tableName,
            tableId: matched.id,
            column_definitions: matched.columnDefinitions || [],
            rows: processedRows,
          });
          setShowLookupTable(true);
          return;
        }
      }
    } catch (error) {}
  };

  useEffect(() => {
    if (!calculatorOpen) {
      setSelectedCalculatorId('');
      setCalculatorInputs({});
      setCalculatorResults(null);
    }
  }, [calculatorOpen]);

  useEffect(() => {
    if (calculatorOpen) {
      document.body.classList.add('overflow-hidden');
    } else {
      document.body.classList.remove('overflow-hidden');
    }

    return () => {
      document.body.classList.remove('overflow-hidden');
    };
  }, [calculatorOpen]);

  const { data: rawMaterialsData, isLoading } = useRawMaterials(
    materialGroup ? { materialGroup, limit: 1000 } : undefined,
  );
  const { data: filterOptions, isLoading: isLoadingOptions } =
    useRawMaterialFilterOptions();
  const { data: materialAliases } = useMaterialAliases();
  const aliasesByMaterialId = useMemo(() => {
    const map = new Map<string, string[]>();
    (materialAliases ?? []).forEach((a) => {
      const list = map.get(a.rawMaterialId) ?? [];
      list.push(a.aliasNormalized);
      map.set(a.rawMaterialId, list);
    });
    return map;
  }, [materialAliases]);
  const materialIdByAliasNormalized = useMemo(() => {
    const map = new Map<string, string>();
    (materialAliases ?? []).forEach((a) => map.set(a.aliasNormalized, a.rawMaterialId));
    return map;
  }, [materialAliases]);

  const materialGroups = useMemo(() => {
    return filterOptions?.materialGroups || [];
  }, [filterOptions]);

  const materials = useMemo(() => {
    if (!rawMaterialsData?.items || !materialGroup) return [];
    return rawMaterialsData.items.filter((m) => m.materialGroup === materialGroup);
  }, [rawMaterialsData, materialGroup]);

  const selectedMaterial = useMemo(() => {
    if (!selectedMaterialId || !materials.length) return null;
    return materials.find((m) => m.id === selectedMaterialId);
  }, [selectedMaterialId, materials]);

  const usageCalculatorInputProvenance: Record<string, string> = {
    Material: 'Selected material',
    'Flat Pattern Area': 'CAD flat-pattern geometry (bom_items.flat_pattern_area_mm2)',
    Thickness: 'Effective sheet thickness (bom_items.sheet_thickness_mm)',
    'Shear Strength': `raw_materials lookup${selectedMaterial ? ` — ${selectedMaterial.materialGrade || selectedMaterial.material}` : ''} (shearingStrength)`,
    'Material Density': `raw_materials lookup${selectedMaterial ? ` — ${selectedMaterial.materialGrade || selectedMaterial.material}` : ''} (densityKgM3)`,
    'Net Weight Per Part': 'Net Usage calculator result',
    'Edge Allowance': 'Sheet-metal nesting configuration',
    'Batch Quantity': 'Order/batch quantity',
    'Flat Pattern Outline':
      'Resolved server-side from CAD wire-walk extraction — not user-enterable',
  };

  const materialOptions: ComboboxOption[] = useMemo(
    () =>
      materials.map((material) => ({
        value: material.id,
        label: `${material.material}${material.materialType ? ` (${material.materialType})` : ''}${material.country ? ` - ${material.country}` : ''}`,
        keywords: [
          material.material,
          material.materialGrade ?? '',
          ...(aliasesByMaterialId.get(material.id) ?? []),
        ].filter(Boolean),
      })),
    [materials, aliasesByMaterialId],
  );

  const cadVolumeMm3 = bomItemData?.volume ?? null;
  const matDensityKgM3 = selectedMaterial?.densityKgM3 ?? null;
  const smartFillAvailable =
    cadVolumeMm3 != null &&
    cadVolumeMm3 > 0 &&
    matDensityKgM3 != null &&
    matDensityKgM3 > 0;

  const handleSmartFill = () => {
    if (!cadVolumeMm3 || !matDensityKgM3) return;
    const net = parseFloat(((cadVolumeMm3 * matDensityKgM3) / 1e9).toFixed(6));
    setNetUsage(net);
    setCadFilled(true);
  };

  useEffect(() => {
    if (
      !editData &&
      open &&
      smartFillAvailable &&
      !cadFilled &&
      (netUsage === 0 || netUsage === '')
    ) {
      handleSmartFill();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMaterialId, open]);

  const findMaterialByEditData = (pool: RawMaterial[] | null | undefined, ed: any) => {
    if (!pool || !ed) return undefined;
    const direct =
      pool.find((m) => m.id === ed.materialId) ??
      pool.find(
        (m) =>
          m.material === ed.materialName ||
          (m as any).materialName === ed.materialName ||
          m.materialGrade === ed.materialName,
      );
    if (direct) return direct;
    const normalized = String(ed.materialName ?? '')
      .toUpperCase()
      .replace(/[\s-]/g, '');
    const aliasedId = normalized
      ? materialIdByAliasNormalized.get(normalized)
      : undefined;
    return aliasedId ? pool.find((m) => m.id === aliasedId) : undefined;
  };

  const seededKeyRef = useRef<string | null>(null);
  const materialSeededRef = useRef(false);
  useEffect(() => {
    if (!open) {
      seededKeyRef.current = null;
      materialSeededRef.current = false;
    }
  }, [open]);
  const seedKey =
    (editData as any)?.id ?? (editData ? `edit:${editData.materialName ?? ''}` : 'new');

  useEffect(() => {
    if (
      editData &&
      open &&
      !isLoading &&
      !isLoadingOptions &&
      materialGroups.length > 0
    ) {
      if (seededKeyRef.current === seedKey) return;
      seededKeyRef.current = seedKey;
      const allMaterials = rawMaterialsData?.items || [];
      const materialToUse = findMaterialByEditData(allMaterials, editData);

      if (materialToUse) {
        setMaterialGroup(materialToUse.materialGroup || '');
        setCountry(location || editData.country || (materialToUse as any).country || '');
      } else {
        setMaterialGroup(editData.materialGroup || '');
        setCountry(location || editData.country || '');
        setSelectedMaterialId('');
      }

      const saved = fieldsOfRecord(editData as SavedMaterialRecord);
      setScrap(saved.scrap);
      setOverhead(saved.overhead);
      setManualUnitCost(saved.unitCostUsd);
      setReclaimRate(saved.reclaimRateUsd);
      setRecordPriceInUse(saved.priceIsTheRecords);
      setGrossUsageOverridden(saved.grossIsTyped);
      setGrossUsageOverrideReason(saved.grossTypedReason);
      setSelectedQuarter(saved.quarter);

      const savedNet = Number(editData.netUsage ?? 0);
      const savedGross = Number(editData.grossUsage ?? 0);
      const cadWeight = Number(bomItemData?.weight ?? 0);
      if (!savedNet && cadWeight > 0) {
        const net = parseFloat(cadWeight.toFixed(6));
        setNetUsage(net);
        setCadFilled(true);
      } else {
        setNetUsage(savedNet);
      }
      setGrossUsage(savedGross);
    } else if (!editData && open) {
      if (seededKeyRef.current === seedKey) return;
      seededKeyRef.current = seedKey;
      setMaterialGroup('');
      setCountry(location || '');
      setSelectedQuarter('q1');
      setSelectedMaterialId('');
      setGrossUsage(0);
      setNetUsage(0);
      setScrap(0);
      setOverhead(0);
      setManualUnitCost(0);
      setReclaimRate(0);
      setRecordPriceInUse(false);
      setGrossUsageOverridden(false);
      setGrossUsageOverrideReason('');
      setCadFilled(false);
    }
  }, [editData, open, isLoading, isLoadingOptions, materialGroups, rawMaterialsData]);

  useEffect(() => {
    if (
      editData &&
      open &&
      !isLoading &&
      !isLoadingOptions &&
      materials.length > 0 &&
      materialGroup &&
      !materialSeededRef.current
    ) {
      materialSeededRef.current = true;
      const materialToUse = findMaterialByEditData(materials, editData);
      setSelectedMaterialId(materialToUse?.id ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, materials, materialGroup]);

  useEffect(() => {
    if (!editData) {
      setSelectedMaterialId('');
    }
  }, [materialGroup, editData]);

  const recordUnitCostUsd =
    editData && recordPriceInUse
      ? fieldsOfRecord(editData as SavedMaterialRecord).unitCostUsd
      : 0;

  const { previewCost, previewBreakdown } = useMemo(() => {
    const zero = {
      previewCost: 0,
      previewBreakdown: null as null | Record<string, number>,
    };
    if (!(
      (selectedMaterial || editData) &&
      (Number(grossUsage) > 0 || (netUsage as number) > 0)
    ))
      return zero;
    const finalUnitCost = unitCostInUseUsd({
      recordUsd: recordUnitCostUsd,
      databaseUsd: materialUnitCostUsd(selectedMaterial, country),
      typedUsd: manualUnitCost,
    });
    if (!finalUnitCost) return zero;

    const net = typeof netUsage === 'number' ? netUsage : 0;
    const scrapPct = typeof scrap === 'number' ? scrap : 0;
    const overheadPct = typeof overhead === 'number' ? overhead : 0;
    const reclaimPct = typeof reclaimRate === 'number' ? reclaimRate : 0;

    const gross =
      grossIsDerived && !grossUsageOverridden && derivedGrossKg !== null
        ? derivedGrossKg
        : isSheetMetalItem || grossIsDerived
          ? typeof grossUsage === 'number'
            ? grossUsage
            : 0
          : net > 0
            ? net / Math.max(1 - scrapPct / 100, 0.001)
            : typeof grossUsage === 'number'
              ? grossUsage
              : 0;

    const grossMaterialCost = gross * finalUnitCost;
    const scrapAmount = gross - net;
    const reclaimRateInvalid = reclaimPct > finalUnitCost;
    const reclaimValue = Math.min(scrapAmount * reclaimPct, grossMaterialCost);
    const netMaterialCost = grossMaterialCost - reclaimValue;
    const overheadCost = netMaterialCost * (overheadPct / 100);
    const totalCostVal = Math.max(0, netMaterialCost + overheadCost);

    const utilRate = gross > 0 ? (net / gross) * 100 : 0;
    const effPerUnit = net > 0 ? totalCostVal / net : 0;

    return {
      previewCost: totalCostVal,
      previewBreakdown: {
        gross,
        grossMaterialCost,
        scrapAmount,
        reclaimValue,
        netMaterialCost,
        scrapAdjustment: 0,
        subtotal: netMaterialCost,
        overheadCost,
        totalCostVal,
        utilRate,
        effPerUnit,
        reclaimRateInvalid: reclaimRateInvalid ? 1 : 0,
      },
    };
  }, [
    selectedMaterial,
    manualUnitCost,
    recordUnitCostUsd,
    grossUsage,
    netUsage,
    scrap,
    overhead,
    reclaimRate,
    editData,
    country,
    grossIsDerived,
    grossUsageOverridden,
    derivedGrossKg,
    isSheetMetalItem,
  ]);

  const totalCost = previewCost;

  useEffect(() => {
    if (usageIsLinked) return;
    const net = typeof netUsage === 'number' ? netUsage : 0;
    if (net > 0) {
      const s = typeof scrap === 'number' ? Math.min(scrap, 99.9) : 0;
      setGrossUsage(parseFloat((net / Math.max(1 - s / 100, 0.001)).toFixed(4)));
    }
  }, [netUsage, scrap, usageIsLinked]);

  useEffect(() => {
    if (grossIsDerived && !grossUsageOverridden && derivedGrossKg !== null) {
      setGrossUsage(derivedGrossKg);
    }
  }, [grossIsDerived, derivedGrossKg, grossUsageOverridden, open, editData]);

  useEffect(() => {
    if (!stockDriven) return;
    const g = typeof grossUsage === 'number' ? grossUsage : 0;
    const n = typeof netUsage === 'number' ? netUsage : 0;
    if (g > 0) setScrap(parseFloat((((g - n) / g) * 100).toFixed(2)));
  }, [stockDriven, grossUsage, netUsage]);

  const grossUsageTrace: CalculationTraceStep[] =
    nestingBlankSpec?.calculationTrace ?? [];
  const grossUsageConfidence: ConfidenceLevel | undefined = nestingBlankSpec?.confidence;

  useEffect(() => {
    if (!selectedMaterial || !selectedCalculator) return;
    const updatedInputs = { ...calculatorInputs };
    let hasUpdates = false;

    const rawMaterialFields = selectedCalculator.fields?.filter(
      (field: any) =>
        field.fieldType === 'database_lookup' &&
        field.dataSource === 'raw_materials' &&
        (field.sourceProperty || field.sourceField),
    );

    rawMaterialFields?.forEach((field: any) => {
      const sourceProperty = field.sourceProperty || field.sourceField;
      const actualPropertyName =
        CALCULATOR_PROPERTY_MAPPINGS[sourceProperty] || sourceProperty;
      const propertyValue = (selectedMaterial as unknown as Record<string, unknown>)[
        actualPropertyName
      ];
      if (
        propertyValue !== undefined &&
        propertyValue !== null &&
        Number(propertyValue) > 0
      ) {
        updatedInputs[field.fieldName] = propertyValue;
        hasUpdates = true;
      }
    });

    if (hasUpdates) setCalculatorInputs(updatedInputs);
  }, [selectedMaterial, selectedCalculator]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (editData) {
      const materialInfo = selectedMaterial || {
        id: editData.materialId,
        material: editData.material,
        materialGroup: editData.materialGroup,
        materialType: editData.materialType || '',
        materialDescription: editData.materialDescription || '',
        country: editData.country || '',
        unitCost: editData.unitCost || 0,
      };

      onSubmit({
        id: editData.id,
        materialId: selectedMaterialId || editData.materialId,
        materialName: materialInfo.material,
        materialGroup: materialInfo.materialGroup,
        material: materialInfo.material,
        materialType: materialInfo.materialType || '',
        materialDescription: materialInfo.materialDescription || '',
        country: country || materialInfo.country || '',
        quarter: selectedQuarter,
        unitCost:
          unitCostInUseUsd({
            recordUsd: recordUnitCostUsd,
            databaseUsd: materialUnitCostUsd(
              selectedMaterial,
              country || materialInfo.country,
            ),
            typedUsd: manualUnitCost,
          }) ||
          editData.unitCost ||
          0,
        grossUsage,
        netUsage,
        scrap: usageIsLinked
          ? (scrapPctOf(Number(grossUsage) || 0, Number(netUsage) || 0) ?? scrap)
          : scrap,
        overhead,
        reclaimRate: Number(reclaimRate) || 0,
        totalCost,
        grossUsageIsOverridden: grossUsageOverridden,
        ...(grossUsageOverridden && { grossUsageOverrideReason }),
      });
    } else {
      if (!materialGroup) {
        return;
      }
      if (!selectedMaterialId || !selectedMaterial) {
        return;
      }
      if (Number(grossUsage) <= 0) {
        return;
      }

      const materialUnitCost = materialUnitCostUsd(selectedMaterial, country);

      if (!materialUnitCost && !manualUnitCost) {
        alert(
          'Please enter a unit cost. The selected material has no cost data available.',
        );
        return;
      }

      if (totalCost <= 0) {
        console.error('Total cost validation failed:', {
          totalCost,
          finalUnitCost: materialUnitCost || manualUnitCost,
          grossUsage,
          scrap,
          overhead,
        });
        alert('Total cost calculation failed. Please check your inputs and try again.');
        return;
      }
      const finalUnitCost = materialUnitCost || manualUnitCost || 0;

      onSubmit({
        materialId: selectedMaterialId,
        materialName: selectedMaterial.material,
        materialGroup: selectedMaterial.materialGroup,
        material: selectedMaterial.material,
        materialType: selectedMaterial.materialType || '',
        materialDescription: selectedMaterial.materialDescription || '',
        country: country || selectedMaterial.country || '',
        quarter: selectedQuarter,
        unitCost: finalUnitCost,
        grossUsage,
        netUsage,
        scrap: usageIsLinked
          ? (scrapPctOf(Number(grossUsage) || 0, Number(netUsage) || 0) ?? scrap)
          : scrap,
        overhead,
        reclaimRate: Number(reclaimRate) || 0,
        totalCost,
        grossUsageIsOverridden: grossUsageOverridden,
        ...(grossUsageOverridden && { grossUsageOverrideReason }),
      });
    }

    setMaterialGroup('');
    setCountry(location || '');
    setSelectedQuarter('q1');
    setSelectedMaterialId('');
    setGrossUsage(0);
    setNetUsage(0);
    setScrap(0);
    setOverhead(0);
    setManualUnitCost(0);
    setReclaimRate(0);
    setRecordPriceInUse(false);
    setCadFilled(false);
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      modal={false}
      onOpenChange={(openState) => {
        if (!openState && calculatorOpen) {
          return;
        }
        onOpenChange(openState);
      }}
    >
      <DialogContent className="flex max-h-[92vh] w-[min(96vw,44rem)] max-w-none flex-col gap-0 overflow-hidden rounded-md p-0">
        <DialogHeader className="space-y-0.5 border-b border-border px-5 py-3 pr-12 text-left">
          <DialogTitle className="text-sm font-semibold tracking-tight text-foreground">
            {editData ? 'Edit Material Cost' : 'Create Material Cost'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Select raw materials and calculate costs with weight and scrap factors
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className={`min-h-0 flex-1 overflow-y-auto ${DENSE_FIELDS}`}>
            <div className="space-y-4 px-5 pt-4">
              {(isLoading || isLoadingOptions) && (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  <span className="ml-2 text-muted-foreground">Loading materials...</span>
                </div>
              )}

              {!isLoading && !isLoadingOptions && (
                <>
                  {materialGroups.length === 0 && (
                    <Card className="rounded-sm border-border bg-muted/40 shadow-none">
                      <CardContent className="pt-4 pb-4">
                        <div className="flex gap-3">
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            className="h-5 w-5 text-primary dark:text-primary shrink-0 mt-0.5"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                          >
                            <path
                              fillRule="evenodd"
                              d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                              clipRule="evenodd"
                            />
                          </svg>
                          <div className="flex-1">
                            <h4 className="text-sm font-semibold text-primary dark:text-primary mb-1">
                              No Raw Materials Available
                            </h4>
                            <p className="text-xs text-primary dark:text-primary">
                              There are no raw materials in your database yet. Please add
                              raw materials by uploading an Excel file or creating them
                              manually in the Raw Materials management page.
                            </p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Material Group
                      </label>
                      <Select value={materialGroup} onValueChange={setMaterialGroup}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select material group" />
                        </SelectTrigger>
                        <SelectContent>
                          {materialGroups.length > 0 ? (
                            materialGroups.map((group) => (
                              <SelectItem key={group} value={group}>
                                {group}
                              </SelectItem>
                            ))
                          ) : (
                            <SelectItem key="no-groups" value="none" disabled>
                              No material groups available
                            </SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Material
                        {!materialGroup && (
                          <span className="ml-2 text-[10px] font-normal normal-case tracking-normal">
                            (Select material group first)
                          </span>
                        )}
                      </label>
                      <Combobox
                        options={materialOptions}
                        value={selectedMaterialId}
                        onValueChange={(id) => {
                          setRecordPriceInUse(false);
                          setSelectedMaterialId(id);
                        }}
                        disabled={!materialGroup}
                        placeholder={
                          materialGroup
                            ? 'Select material'
                            : 'Select material group first'
                        }
                        searchPlaceholder="Search by name or grade (e.g. AL6101)..."
                        emptyText={
                          materialGroup
                            ? 'No materials found'
                            : 'Select material group first'
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {(selectedMaterialId || editData) &&
                (!selectedMaterial ||
                  (!selectedMaterial.unitCost && !selectedMaterial.cost)) && (
                  <div className="space-y-1.5">
                    <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-warning">
                      Manual Unit Cost{' '}
                      <span className="text-[10px] font-normal text-muted-foreground normal-case tracking-normal">
                        (Material has no cost data)
                      </span>
                    </label>
                    <div className="rounded-sm border border-warning/40 bg-warning/5 p-3">
                      <div className="flex items-center gap-3">
                        <span className="text-sm">
                          {hasDisplayCurrency ? displaySymbol : '…'}
                        </span>
                        <Input
                          type="number"
                          step="0.01"
                          disabled={!hasDisplayCurrency}
                          value={
                            manualUnitCost === 0
                              ? ''
                              : hasDisplayCurrency
                                ? manualUnitCost * usdToDisplay!
                                : manualUnitCost
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            const parsed = val === '' ? 0 : parseFloat(val) || 0;
                            setRecordPriceInUse(false);
                            setManualUnitCost(
                              hasDisplayCurrency ? parsed / usdToDisplay! : parsed,
                            );
                          }}
                          placeholder={
                            hasDisplayCurrency
                              ? 'Enter unit cost'
                              : 'Loading Digital Factory rate…'
                          }
                          className="flex-1"
                        />
                        <span className="text-xs text-muted-foreground">per unit</span>
                      </div>
                      <div className="text-xs text-warning mt-2">
                        This cost will be used for calculations since the selected
                        material has no cost data.
                      </div>
                    </div>
                  </div>
                )}

              {!selectedMaterialId && !editData && (
                <div className="rounded-sm border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
                  Select a material above to enable usage and cost fields
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Net Usage
                    <span className="text-[10px] font-normal normal-case tracking-normal">
                      (kg)
                    </span>
                    {cadFilled && (
                      <span className="text-[10px] bg-primary/10 dark:bg-primary/15 text-primary dark:text-primary px-1.5 py-0.5 rounded font-semibold">
                        CAD
                      </span>
                    )}
                  </label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      step="0.000001"
                      value={netUsage === '' ? '' : netUsage.toString()}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNetUsage(val === '' ? '' : parseFloat(val) || 0);
                        setCadFilled(false);
                      }}
                      placeholder="Enter net usage"
                      className="flex-1"
                      disabled={!selectedMaterialId && !editData}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 shrink-0 rounded-sm"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent?.stopImmediatePropagation?.();
                        setCalculatorTarget('netUsage');
                        setCalculatorResults(null);
                        setCalculatorWarnings([]);
                        if (isSheetMetalItem && netUsageCalculator) {
                          setSelectedCalculatorId(netUsageCalculator.id);
                          setCalculatorInputs({});
                          autoPopulateUsageCalculatorInputs('netUsage');
                        }
                        setCalculatorOpen(true);
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent?.stopImmediatePropagation?.();
                      }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      title={'Use DB Calculator'}
                      disabled={!selectedMaterialId && !editData}
                    >
                      <CalculatorIcon className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Gross Usage
                    <span className="text-[10px] font-normal normal-case tracking-normal">
                      (kg)
                    </span>
                  </label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      step="0.000001"
                      value={grossUsage === '' ? '' : grossUsage.toString()}
                      onChange={(e) => {
                        const val = e.target.value;
                        const typed = val === '' ? '' : parseFloat(val) || 0;
                        setGrossUsage(typed);
                        if (grossIsDerived)
                          setGrossUsageOverridden(typed !== derivedGrossKg);
                      }}
                      placeholder={
                        isSheetMetalItem && !nestingIsTrustworthy
                          ? 'Enter gross usage — nesting unavailable/unverified'
                          : 'Enter gross usage'
                      }
                      className="flex-1"
                      disabled={!selectedMaterialId && !editData}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 shrink-0 rounded-sm"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent?.stopImmediatePropagation?.();
                        setCalculatorTarget('grossUsage');
                        setCalculatorResults(null);
                        setCalculatorWarnings([]);
                        if (isSheetMetalItem && grossUsageCalculator) {
                          setSelectedCalculatorId(grossUsageCalculator.id);
                          setCalculatorInputs({});
                          autoPopulateUsageCalculatorInputs('grossUsage');
                        }
                        setCalculatorOpen(true);
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent?.stopImmediatePropagation?.();
                      }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      title={
                        isSheetMetalItem && grossUsageCalculator
                          ? 'View calculation & override'
                          : 'Use DB Calculator'
                      }
                      disabled={!selectedMaterialId && !editData}
                    >
                      <CalculatorIcon className="h-4 w-4" />
                    </Button>
                  </div>
                  {grossIsDerived ? (
                    grossUsageOverridden && derivedGrossKg !== null ? (
                      <p
                        className="text-[11px] text-muted-foreground"
                        data-testid="gross-usage-typed"
                      >
                        Typed by hand. Calculated: {derivedGrossKg.toFixed(4)} kg.{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setGrossUsageOverridden(false);
                            setGrossUsageOverrideReason('');
                          }}
                          className="text-foreground underline underline-offset-2 hover:no-underline"
                        >
                          Use the calculated value
                        </button>
                      </p>
                    ) : null
                  ) : hasRealNesting ? (
                    <p className="text-[11px] text-warning">
                      Nesting ran on an unverified fallback (
                      {nestingBlankSpec.sheetWidthMm}×{nestingBlankSpec.sheetLengthMm}mm
                      sheet, {nestingBlankSpec.partsPerSheet} parts/sheet — folded 3D
                      bounding box, not the true flat pattern) — this typically overcounts
                      capacity for a bent part. Not used to fill Gross Usage; enter the
                      real value manually.
                    </p>
                  ) : isSheetMetalItem ? (
                    <p className="text-[11px] text-muted-foreground">
                      Flat-pattern geometry unavailable — nesting could not run for this
                      part. Enter Gross Usage manually.
                    </p>
                  ) : null}
                  {!grossIsDerived &&
                    !isSheetMetalItem &&
                    nestingBlankSpec?.stockFormOverrideNote && (
                      <p className="text-[11px] text-warning">
                        Selected stock weight unavailable — using the scrap-allowance
                        estimate above. {nestingBlankSpec.stockFormOverrideNote}
                      </p>
                    )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Scrap / Yield Loss %
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    value={
                      usageIsLinked
                        ? (scrapDraft ??
                          scrapPctOf(
                            Number(grossUsage) || 0,
                            Number(netUsage) || 0,
                          )?.toFixed(2) ??
                          '')
                        : scrap === ''
                          ? ''
                          : scrap.toString()
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      const typed = v === '' ? '' : parseFloat(v) || 0;
                      setScrap(typed);
                      if (!usageIsLinked) return;
                      setScrapDraft(v);
                      const gross =
                        typed === '' ? null : grossForScrap(Number(netUsage) || 0, typed);
                      if (gross === null) return;
                      setGrossUsage(gross);
                      if (grossIsDerived)
                        setGrossUsageOverridden(gross !== derivedGrossKg);
                    }}
                    onBlur={() => {
                      setScrapDraft(null);
                    }}
                    placeholder="e.g. 10.5"
                    disabled={!selectedMaterialId && !editData}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
                    title="Scrap metal reclaim value per kg (e.g. chip buy-back rate). Must not exceed unit cost."
                  >
                    Reclaim Rate (
                    {hasDisplayCurrency ? displaySymbol : MATERIAL_PRICE_SYMBOL}/kg)
                  </label>
                  <Input
                    type="number"
                    step="0.001"
                    value={
                      reclaimRate === ''
                        ? ''
                        : hasDisplayCurrency
                          ? rateInDisplay(reclaimRate, usdToDisplay)
                          : reclaimRate
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      const typed = parseFloat(v) || 0;
                      setReclaimRate(
                        v === ''
                          ? ''
                          : hasDisplayCurrency
                            ? rateFromDisplay(typed, usdToDisplay)
                            : typed,
                      );
                    }}
                    placeholder={
                      hasDisplayCurrency
                        ? `e.g. ${rateInDisplay(0.3, usdToDisplay).toFixed(2)}`
                        : 'e.g. 0.30'
                    }
                    disabled={!selectedMaterialId && !editData}
                    className={
                      previewBreakdown?.reclaimRateInvalid
                        ? 'border-destructive focus-visible:ring-destructive'
                        : ''
                    }
                  />
                  {previewBreakdown?.reclaimRateInvalid ? (
                    <p className="text-xs text-destructive">
                      Must be less than unit cost (
                      {hasDisplayCurrency
                        ? `${displaySymbol}${(((previewBreakdown.grossMaterialCost ?? 0) / (previewBreakdown.gross || 1)) * usdToDisplay!).toFixed(3)}/kg`
                        : '…'}
                      )
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Overhead %
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    value={overhead === '' ? '' : overhead.toString()}
                    onChange={(e) => {
                      const v = e.target.value;
                      setOverhead(v === '' ? '' : parseFloat(v) || 0);
                    }}
                    placeholder="e.g. 5.0"
                    disabled={!selectedMaterialId && !editData}
                  />
                </div>
              </div>
            </div>

            <aside className="space-y-4 px-5 py-4">
              {selectedMaterial &&
                (() => {
                  const { usdPerKg: databasePrice, isLocationPrice: hasRegionalCost } =
                    shownUnitPrice(selectedMaterial, country);
                  const usdPrice = recordUnitCostUsd || databasePrice;
                  const showStoredPrice =
                    factoryCurrency?.code !== MATERIAL_PRICE_CURRENCY;

                  return (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                          Unit Cost
                        </label>
                        <div className="space-y-1.5 rounded-sm border border-border bg-background p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-muted-foreground">
                              Price
                              {factoryCurrency?.code ? ` (${factoryCurrency.code})` : ''}
                              {country ? ` · ${country}` : ''}:
                            </span>
                            <span className="font-mono text-base font-semibold tabular-nums text-foreground">
                              {hasDisplayCurrency
                                ? `${displaySymbol}${priceInDisplayCurrency(usdPrice, usdToDisplay).toFixed(2)} / kg`
                                : 'Loading Digital Factory rate…'}
                            </span>
                          </div>
                          {showStoredPrice && usdPrice > 0 && (
                            <div className="flex items-center justify-between text-xs text-muted-foreground border-t border-border pt-1.5">
                              <span>Stored price:</span>
                              <span>{storedPriceText(usdPrice)}</span>
                            </div>
                          )}
                          {recordUnitCostUsd > 0 && (
                            <div
                              className="border-t border-border pt-1.5 text-xs text-muted-foreground"
                              data-testid="record-price-note"
                            >
                              The price saved with this record.
                              {hasDisplayCurrency &&
                                pricesDiffer(recordUnitCostUsd, databasePrice) && (
                                  <>
                                    {' '}
                                    The material database has {displaySymbol}
                                    {priceInDisplayCurrency(
                                      databasePrice,
                                      usdToDisplay,
                                    ).toFixed(2)}{' '}
                                    / kg now: choose the material again to use it.
                                  </>
                                )}
                            </div>
                          )}
                          {country && !hasRegionalCost && !recordUnitCostUsd && (
                            <div className="text-xs text-warning border-t border-border pt-1.5">
                              No {country}-specific price in database — showing base rate
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

              {!selectedMaterial && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Unit Cost
                  </p>
                  <p className="rounded-sm border border-dashed border-border px-3 py-2.5 text-xs leading-snug text-muted-foreground">
                    Choose a material group and a material: its price per kg at the
                    Digital Factory is shown here.
                  </p>
                </div>
              )}

              {(() => {
                const b = previewBreakdown;
                const dim = 'text-muted-foreground/40';
                const sym = hasDisplayCurrency ? displaySymbol! : null;
                const dsp = (n: number) => (usdToDisplay ?? 0) * n;
                const val = (n: number | undefined, d = 4) =>
                  b && sym ? `${sym}${dsp(n ?? 0).toFixed(d)}` : '—';
                const unitCostDisplay =
                  b && sym
                    ? `${sym}${dsp((b.grossMaterialCost ?? 0) / (b.gross || 1)).toFixed(3)}/kg`
                    : '—';
                const grossKg = b ? `${(b.gross ?? 0).toFixed(4)} kg` : '— kg';
                const scrapKg = b ? `${(b.scrapAmount ?? 0).toFixed(4)} kg` : '— kg';
                const reclaimRateDisplay =
                  b && sym ? `${sym}${dsp(Number(reclaimRate || 0)).toFixed(3)}/kg` : '—';
                return (
                  <div className="overflow-hidden rounded-sm border border-border bg-background">
                    <div className="flex items-center justify-between border-b border-border px-3 py-2">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Live Cost Breakdown
                      </span>
                      <span
                        className={`font-mono text-lg font-semibold tabular-nums ${b ? 'text-foreground' : dim}`}
                      >
                        {b && sym ? `${sym}${dsp(b.totalCostVal ?? 0).toFixed(4)}` : '—'}
                      </span>
                    </div>

                    <div className="space-y-1.5 px-3 py-2.5 text-xs">
                      <div
                        className={`flex items-baseline justify-between gap-4 ${b ? 'text-foreground' : dim}`}
                      >
                        <span className="shrink-0">Gross material cost</span>
                        <span
                          className={`font-mono text-muted-foreground text-[11px] flex-1 text-right truncate`}
                        >
                          {grossKg} × {unitCostDisplay}
                        </span>
                        <span className="tabular-nums font-mono shrink-0">
                          {val(b?.grossMaterialCost)}
                        </span>
                      </div>

                      <div
                        className={`flex items-baseline justify-between gap-4 ${b && (b.reclaimValue ?? 0) > 0 ? 'text-success' : dim}`}
                      >
                        <span className="shrink-0">− Reclaim value</span>
                        <span className="font-mono text-[11px] flex-1 text-right truncate">
                          {scrapKg} × {reclaimRateDisplay}
                        </span>
                        <span className="tabular-nums font-mono shrink-0">
                          {b && sym
                            ? `−${sym}${dsp(b.reclaimValue ?? 0).toFixed(4)}`
                            : '—'}
                        </span>
                      </div>

                      <div
                        className={`flex items-baseline justify-between gap-4 ${b ? 'text-foreground' : dim}`}
                      >
                        <span className="shrink-0">= Net material cost</span>
                        <span className="font-mono text-[11px] flex-1 text-right text-muted-foreground/60">
                          gross − reclaim
                        </span>
                        <span className="tabular-nums font-mono shrink-0">
                          {val(b?.netMaterialCost)}
                        </span>
                      </div>

                      <div
                        className={`flex items-baseline justify-between gap-4 ${b && (b.overheadCost ?? 0) > 0 ? 'text-foreground' : dim}`}
                      >
                        <span className="shrink-0">+ Overhead</span>
                        <span className="font-mono text-[11px] flex-1 text-right text-muted-foreground/60">
                          net × {Number(overhead || 0)}%
                        </span>
                        <span className="tabular-nums font-mono shrink-0">
                          {b && sym
                            ? `+${sym}${dsp(b.overheadCost ?? 0).toFixed(4)}`
                            : '—'}
                        </span>
                      </div>

                      <div className="border-t border-border mt-1 pt-2 flex items-baseline justify-between font-bold">
                        <span>Total cost</span>
                        <span
                          className={`tabular-nums font-mono text-sm ${b ? 'text-foreground' : dim}`}
                        >
                          {b && sym
                            ? `${sym}${dsp(b.totalCostVal ?? 0).toFixed(4)}`
                            : '—'}
                        </span>
                      </div>

                      <div
                        className={`flex gap-6 pt-0.5 text-[11px] ${b ? 'text-muted-foreground' : dim}`}
                      >
                        <span>
                          Utilization:{' '}
                          <strong
                            className={
                              !b
                                ? ''
                                : (b.utilRate ?? 0) < 50
                                  ? 'text-destructive'
                                  : (b.utilRate ?? 0) < 75
                                    ? 'text-warning'
                                    : 'text-success'
                            }
                          >
                            {b ? `${(b.utilRate ?? 0).toFixed(1)}%` : '—'}
                          </strong>
                        </span>
                        <span>
                          Eff.{' '}
                          {factoryCurrency?.code ? `${factoryCurrency.code}/kg` : '$/kg'}:{' '}
                          <strong>
                            {b && sym
                              ? `${sym}${dsp(b.effPerUnit ?? 0).toFixed(3)}`
                              : '—'}
                          </strong>
                        </span>
                      </div>

                      {!b && (
                        <p className="text-[11px] text-muted-foreground/50 pt-0.5 italic">
                          Select a material and enter net usage to see live numbers
                        </p>
                      )}
                    </div>
                  </div>
                );
              })()}
            </aside>
          </div>

          <DialogFooter className="gap-2 border-t border-border px-5 py-3 sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-8 rounded-sm"
              disabled={
                !!previewBreakdown?.reclaimRateInvalid ||
                (editData
                  ? Number(grossUsage) <= 0
                  : !materialGroup || !selectedMaterialId || Number(grossUsage) <= 0)
              }
            >
              {editData ? 'Update Material' : 'Add Material'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>

      <Sheet
        open={calculatorOpen}
        onOpenChange={(open) => {
          if (!open) {
            setShowLookupTable(false);
            setSelectedLookupField(null);
            setLookupTableData(null);
          }

          setCalculatorOpen(open);
        }}
        modal={false}
      >
        <SheetContent
          side="right"
          className="w-[600px] sm:w-[700px]"
          style={{ overflowY: 'auto' }}
        >
          <SheetHeader>
            <SheetTitle>
              Calculator -{' '}
              {calculatorTarget === 'grossUsage' ? 'Gross Usage' : 'Net Usage'}
            </SheetTitle>
          </SheetHeader>

          {
            <div className="mt-6 space-y-6">
              <div className="space-y-2">
                <Label>Select Calculator</Label>
                <Select
                  value={selectedCalculatorId}
                  onValueChange={(id) => {
                    setSelectedCalculatorId(id);
                    setCalculatorResults(null);
                    setCalculatorWarnings([]);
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

              {bomItemData && (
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
                        ?.filter(
                          (field: any) => field.fieldName === 'Flat Pattern Outline',
                        )
                        .map((field: any) => (
                          <div
                            key={field.id}
                            className="space-y-1 rounded border border-dashed border-border/60 bg-muted/20 p-2"
                          >
                            <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">
                              Resolved Geometry — required, not editable
                            </Label>
                            <p className="text-xs">
                              {hasRealNesting ? (
                                <span className="text-success">
                                  Verified CAD flat-pattern outline resolved
                                </span>
                              ) : (
                                <span className="text-warning">
                                  Unavailable — no verified flat-pattern outline for this
                                  part yet
                                </span>
                              )}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {usageCalculatorInputProvenance['Flat Pattern Outline']}
                            </p>
                          </div>
                        ))}
                      {selectedCalculator.fields
                        ?.filter(
                          (field: any) =>
                            field.fieldType !== 'calculated' &&
                            field.fieldName !== 'Flat Pattern Outline',
                        )
                        .map((field: any) => {
                          const isLookupTableField =
                            (field.fieldType === 'database_lookup' &&
                              field.dataSource === 'processes') ||
                            (field.sourceField &&
                              field.sourceField.startsWith('from_')) ||
                            field.fieldName === 'Shear Strength' ||
                            field.fieldName === 'Material Density';
                          const rawMaterialSourceProperty: Record<string, string> = {
                            'Shear Strength': 'shearingStrength',
                            'Material Density': 'densityKgM3',
                          };
                          const lookupField = rawMaterialSourceProperty[field.fieldName]
                            ? {
                                ...field,
                                dataSource: 'raw_materials',
                                sourceProperty:
                                  rawMaterialSourceProperty[field.fieldName],
                              }
                            : field;

                          return (
                            <div key={field.id} className="space-y-2">
                              <Label htmlFor={field.fieldName}>
                                {field.displayLabel || field.fieldName}
                                {field.unit && (
                                  <span className="text-muted-foreground ml-1">
                                    ({field.unit})
                                  </span>
                                )}
                                {field.fieldType === 'database_lookup' &&
                                  field.dataSource === 'raw_materials' && (
                                    <div className="ml-2 inline-flex flex-col gap-1">
                                      {(() => {
                                        const sourceProperty =
                                          field.sourceProperty || field.sourceField;

                                        const propertyDisplayNames: Record<
                                          string,
                                          string
                                        > = {
                                          material: 'Material Name',
                                          materialGrade: 'Material Grade',
                                          materialGroup: 'Material Group',
                                          materialType: 'Material Type',
                                          materialDescription: 'Material Description',

                                          density: 'Density (kg/m³)',
                                          densityKgM3: 'Density (kg/m³)',

                                          ultimateTensileStrength:
                                            'Ultimate Tensile Strength (MPa)',
                                          yieldTensileStrength:
                                            'Yield Tensile Strength (MPa)',
                                          shearingStrength: 'Shearing Strength (MPa)',

                                          meltingTempC: 'Melting Temperature (°C)',
                                          moldTempC: 'Mold Temperature (°C)',
                                          ejectDeflectionTempC:
                                            'Heat Deflection Temperature (°C)',
                                          thermalConductivityMelt:
                                            'Thermal Conductivity (W/mK)',
                                          specificHeatMelt: 'Specific Heat (J/gK)',

                                          clampingPressureMpa: 'Clamping Pressure (MPa)',
                                          regrindingPercentage:
                                            'Regrinding Percentage (%)',
                                          regrinding: 'Regrinding Allowed',

                                          cost: 'Cost per Unit',
                                          unitCost: 'Unit Cost',
                                          currency: 'Currency',
                                          location: 'Location',
                                          country: 'Country of Origin',
                                          shape: 'Material Shape',

                                          astmStandard: 'ASTM Standard',
                                          dinStandard: 'DIN Standard',
                                          enStandard: 'EN Standard',
                                          jisStandard: 'JIS Standard',

                                          meltingTempCelsius: 'Melting Temperature (°C)',
                                          costPerKg: 'Cost per kg',
                                          costPerUnit: 'Cost per Unit',
                                          utsMpa: 'Ultimate Tensile Strength (MPa)',
                                          ytsMpa: 'Yield Tensile Strength (MPa)',
                                          thermalConductivityWMK:
                                            'Thermal Conductivity (W/mK)',
                                          specificHeatJGK: 'Specific Heat (J/gK)',
                                        };

                                        const displayName =
                                          propertyDisplayNames[sourceProperty] ||
                                          sourceProperty;

                                        return sourceProperty ? (
                                          <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded border">
                                            {displayName}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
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
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      handleViewLookupTable(lookupField);
                                    }}
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                    }}
                                    className="px-3"
                                    title="View reference table"
                                  >
                                    <Eye className="h-4 w-4" />
                                  </Button>
                                </div>
                              ) : field.fieldType === 'text' ? (
                                <Input
                                  id={field.fieldName}
                                  type="text"
                                  value={calculatorInputs[field.fieldName] || ''}
                                  onChange={(e) =>
                                    setCalculatorInputs({
                                      ...calculatorInputs,
                                      [field.fieldName]: e.target.value,
                                    })
                                  }
                                  placeholder={`Enter ${field.displayLabel || field.fieldName}`}
                                />
                              ) : (
                                <Input
                                  id={field.fieldName}
                                  type="number"
                                  step="0.01"
                                  value={calculatorInputs[field.fieldName] || ''}
                                  onChange={(e) =>
                                    setCalculatorInputs({
                                      ...calculatorInputs,
                                      [field.fieldName]: parseFloat(e.target.value) || 0,
                                    })
                                  }
                                  placeholder={`Enter ${field.displayLabel || field.fieldName}`}
                                />
                              )}
                              {usageCalculatorInputProvenance[field.fieldName] && (
                                <p className="text-[10px] text-muted-foreground">
                                  Why: {usageCalculatorInputProvenance[field.fieldName]}
                                </p>
                              )}
                            </div>
                          );
                        })}

                      <Button
                        onClick={handleExecuteCalculator}
                        disabled={executeCalculator.isPending}
                        className="w-full"
                      >
                        <Play className="h-4 w-4 mr-2" />
                        {executeCalculator.isPending ? 'Calculating...' : 'Calculate'}
                      </Button>
                    </CardContent>
                  </Card>

                  {calculatorWarnings.length > 0 && (
                    <Card className="border-warning/40">
                      <CardContent className="p-3 space-y-1">
                        {calculatorWarnings.map((w, i) => (
                          <p key={i} className="text-xs text-warning">
                            {w}
                          </p>
                        ))}
                        {calculatorTarget === 'grossUsage' && !nestingIsTrustworthy && (
                          <p className="text-xs text-muted-foreground">
                            Enter Gross Usage manually in the field above, or disclose the
                            rectangle-grid fallback already shown there if the cost
                            summary used it.
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  )}
                  {calculatorResults && Object.keys(calculatorResults).length > 0 && (
                    <Card className="border-primary">
                      <CardHeader>
                        <CardTitle className="text-lg">
                          {selectedCalculator.name ===
                          'Sheet Metal - Gross Material Usage (Nesting)'
                            ? 'Nesting Result'
                            : 'Results'}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {selectedCalculator.fields
                          ?.filter((field: any) => field.fieldType === 'calculated')
                          .map((field: any) => {
                            const result = calculatorResults[field.fieldName];
                            const value =
                              result?.value !== undefined ? result.value : result;
                            if (value === undefined) return null;
                            const isUsageCalculator =
                              selectedCalculator.name ===
                                'Sheet Metal - Gross Material Usage (Nesting)' ||
                              selectedCalculator.name ===
                                'Sheet Metal - Net Material Usage';
                            const isPrimaryOutput =
                              calculatorTarget === 'grossUsage'
                                ? field.fieldName === 'Gross Weight Per Part'
                                : field.fieldName === 'Net Usage';
                            const showUseButton = !isUsageCalculator || isPrimaryOutput;
                            const formulaLine = formatFormulaWithValues(
                              field.default_value,
                              calculatorResults,
                              calculatorInputs,
                            );

                            return (
                              <div
                                key={field.id}
                                className="p-3 bg-secondary/50 rounded-lg space-y-1"
                              >
                                <div className="flex items-center justify-between">
                                  <div>
                                    <div className="font-medium">
                                      {field.displayLabel || field.fieldName}
                                    </div>
                                    {field.unit && (
                                      <div className="text-xs text-muted-foreground">
                                        {field.unit}
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <div className="text-lg font-bold text-primary">
                                      {typeof value === 'number'
                                        ? value.toFixed(4)
                                        : value || 'N/A'}
                                    </div>
                                    {showUseButton && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => handleUseCalculatorValue(value)}
                                        disabled={typeof value !== 'number'}
                                      >
                                        Use
                                      </Button>
                                    )}
                                  </div>
                                </div>
                                {formulaLine && (
                                  <p className="text-[10px] font-mono text-muted-foreground/80 break-all">
                                    = {formulaLine}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                      </CardContent>
                    </Card>
                  )}
                  {calculatorTarget === 'grossUsage' && grossUsageTrace.length > 0 && (
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-base">Calculation Trace</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <CalculationTracePanel
                          line={{
                            calculationTrace: grossUsageTrace,
                            ...(grossUsageConfidence
                              ? { confidence: grossUsageConfidence }
                              : {}),
                          }}
                        />
                      </CardContent>
                    </Card>
                  )}
                </>
              )}
            </div>
          }
        </SheetContent>
      </Sheet>

      {showLookupTable &&
        lookupTableData &&
        (() => {
          return (
            <>
              <div
                className="fixed inset-0 bg-black/20 z-59"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  e.nativeEvent?.stopImmediatePropagation?.();
                  setShowLookupTable(false);
                  setSelectedLookupField(null);
                  setLookupTableData(null);
                }}
              />

              <div
                className="fixed top-0 left-0 h-screen w-[500px] bg-background border-r border-border shadow-xl z-60 flex flex-col"
                style={{ pointerEvents: 'auto' }}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between p-3 border-b border-border bg-background">
                  <div>
                    <h3 className="font-semibold text-sm">Reference Table</h3>
                    <p className="text-xs text-muted-foreground">
                      {lookupTableData.tableName}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      e.nativeEvent?.stopImmediatePropagation?.();
                      setShowLookupTable(false);
                      setSelectedLookupField(null);
                      setLookupTableData(null);
                    }}
                    className="h-8 w-8 p-0"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M18 6 6 18"></path>
                      <path d="m6 6 12 12"></path>
                    </svg>
                  </Button>
                </div>

                <ReferenceTable
                  columns={lookupTableData.column_definitions}
                  rows={lookupTableData.rows}
                  fieldLabel={lookupTableData.fieldLabel}
                  note={
                    selectedMaterial ? (
                      <span>The material selected in this dialog is marked ★.</span>
                    ) : undefined
                  }
                  isCurrent={(row) =>
                    !!selectedMaterial &&
                    ((!!row.materialGrade &&
                      row.materialGrade === selectedMaterial.materialGrade) ||
                      (!!row.materialName &&
                        row.materialName === selectedMaterial.material))
                  }
                  currentTitle="The material selected in this dialog"
                  onPick={(value) => {
                    if (selectedLookupField)
                      setCalculatorInputs((prev: Record<string, any>) => ({
                        ...prev,
                        [selectedLookupField.fieldName]: value,
                      }));
                    setTimeout(() => {
                      setShowLookupTable(false);
                      setSelectedLookupField(null);
                      setLookupTableData(null);
                    }, 0);
                  }}
                />
              </div>
            </>
          );
        })()}
    </Dialog>
  );
}
