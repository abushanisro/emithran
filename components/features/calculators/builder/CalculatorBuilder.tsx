'use client';

import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ArrowLeft, Save, Eye, Plus, Trash2, Pencil, X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageSkeleton } from '@/components/ui/loading-skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type {
  Calculator,
  CalculatorField,
  FieldType,
  DataSource,
} from '@/lib/api/calculators';
import {
  useCalculator,
  useUpdateCalculator,
  useCreateField,
  useUpdateField,
  useDeleteField,
} from '@/lib/api/hooks';
import { processesApi, type Process } from '@/lib/api/processes';
import { cn } from '@/lib/utils';

import { DatabaseFieldExtractor } from './DatabaseFieldExtractor';
import { FormulaEditor } from './FormulaEditor';

type CalculatorBuilderProps = {
  calculatorId: string;
};

type CalculatorFieldUpdate = Partial<
  Omit<CalculatorField, 'dataSource' | 'sourceTable' | 'sourceField'>
> & {
  dataSource?: DataSource | undefined;
  sourceTable?: string | undefined;
  sourceField?: string | undefined;
};

export function CalculatorBuilder({ calculatorId }: CalculatorBuilderProps) {
  const router = useRouter();

  const { data: calculator, isLoading, error } = useCalculator(calculatorId);
  const updateCalculator = useUpdateCalculator();
  const createField = useCreateField();
  const updateField = useUpdateField();
  const deleteField = useDeleteField();

  const [draftCalculator, setDraftCalculator] = useState<Calculator | null>(null);

  const [processes, setProcesses] = useState<Process[]>([]);
  const [processesLoading, setProcessesLoading] = useState(false);

  const [savingFieldId, setSavingFieldId] = useState<string | null>(null);
  const [deletingFieldId, setDeletingFieldId] = useState<string | null>(null);

  const [savedFieldIds, setSavedFieldIds] = useState<Set<string>>(new Set());

  const [editingFieldIds, setEditingFieldIds] = useState<Set<string>>(new Set());

  const [bomFieldSelection, setBomFieldSelection] = useState<{
    fieldIndex: number | null;
    isOpen: boolean;
    selectedFields: Set<string>;
  }>({
    fieldIndex: null,
    isOpen: false,
    selectedFields: new Set(),
  });

  const currentData = draftCalculator || calculator;

  const [isInitialLoad, setIsInitialLoad] = useState(true);

  useEffect(() => {
    if (calculator?.fields && isInitialLoad) {
      const existingFieldIds = calculator.fields
        .map((f) => f.id)
        .filter((id) => !id.startsWith('temp-'));
      setSavedFieldIds(new Set(existingFieldIds));
      setIsInitialLoad(false);
    }
  }, [calculator, isInitialLoad]);

  useEffect(() => {
    const fetchProcesses = async () => {
      setProcessesLoading(true);
      try {
        const response = await processesApi.getAll();
        setProcesses(response.processes);
      } catch (error) {
        console.error('Failed to fetch processes:', error);
      } finally {
        setProcessesLoading(false);
      }
    };

    fetchProcesses();
  }, []);

  const handleMetadataChange = <K extends keyof Calculator>(
    key: K,
    value: Calculator[K],
  ) => {
    if (!currentData) return;

    setDraftCalculator({
      ...currentData,
      [key]: value,
    });
  };

  const handleAddField = () => {
    if (!currentData) return;

    const fieldCount = currentData.fields?.length || 0;
    const newFieldId = `temp-${Date.now()}`;

    const newField: Partial<CalculatorField> = {
      id: newFieldId,
      fieldName: '',
      displayLabel: '',
      fieldType: 'number',
      isRequired: false,
      displayOrder: fieldCount,
      unit: '',
      defaultValue: '',
      sourceField: '',
      lookupConfig: {},
      inputConfig: { decimalPlaces: 2 },
    };

    setDraftCalculator({
      ...currentData,
      fields: [...(currentData.fields || []), newField as CalculatorField],
    });

    setEditingFieldIds((prev) => new Set(prev).add(newFieldId));
  };

  const handleUpdateField = (index: number, updates: CalculatorFieldUpdate) => {
    const fields = currentData?.fields;
    const field = fields?.[index];
    if (!field || !fields) return;

    if (updates.displayLabel !== undefined) {
      updates.fieldName = updates.displayLabel.trim();
    }

    const updatedFields = [...fields];
    const fieldId = field.id;
    updatedFields[index] = { ...field, ...updates } as CalculatorField;

    setDraftCalculator({
      ...currentData,
      fields: updatedFields,
    });

    if (savedFieldIds.has(fieldId)) {
      setEditingFieldIds((prev) => new Set(prev).add(fieldId));
      setSavedFieldIds((prev) => {
        const newSet = new Set(prev);
        newSet.delete(fieldId);
        return newSet;
      });
    }
  };

  const handleDeleteField = async (index: number) => {
    const fields = currentData?.fields;
    const field = fields?.[index];
    if (!field || !fields) return;

    const fieldId = field.id;
    if (deletingFieldId === fieldId) return;

    setDeletingFieldId(fieldId);

    if (!fieldId.startsWith('temp-')) {
      try {
        await deleteField.mutateAsync({ calculatorId, fieldId });
      } catch (err) {
        console.error('Delete failed:', err);
        setDeletingFieldId(null);
        return;
      }
    }

    setDraftCalculator({
      ...currentData,
      fields: fields.filter((_, i) => i !== index),
    });

    setSavedFieldIds((prev) => {
      const newSet = new Set(prev);
      newSet.delete(fieldId);
      return newSet;
    });
    setEditingFieldIds((prev) => {
      const newSet = new Set(prev);
      newSet.delete(fieldId);
      return newSet;
    });
    setDeletingFieldId(null);
  };

  const AVAILABLE_BOM_FIELDS = [
    {
      key: 'weight',
      displayLabel: 'Weight',
      unit: 'kg',
      description: 'Total weight of the component',
    },
    {
      key: 'surfaceArea',
      displayLabel: 'Surface Area',
      unit: 'mm²',
      description: 'Total surface area',
    },
    {
      key: 'maxLength',
      displayLabel: 'Max Length',
      unit: 'mm',
      description: 'Maximum length dimension',
    },
    {
      key: 'maxWidth',
      displayLabel: 'Max Width',
      unit: 'mm',
      description: 'Maximum width dimension',
    },
    {
      key: 'maxHeight',
      displayLabel: 'Max Height',
      unit: 'mm',
      description: 'Maximum height dimension',
    },
    {
      key: 'volume',
      displayLabel: 'Volume',
      unit: 'mm³',
      description: 'Total volume of the component',
    },
    {
      key: 'material',
      displayLabel: 'Material',
      unit: '',
      description: 'Material specification',
    },
    {
      key: 'quantity',
      displayLabel: 'Quantity',
      unit: 'pcs',
      description: 'Number of components',
    },
  ];

  const handleOpenBOMSelector = (fieldIndex: number) => {
    setBomFieldSelection({
      fieldIndex,
      isOpen: true,
      selectedFields: new Set(),
    });
  };

  const handleBOMFieldToggle = (fieldKey: string) => {
    setBomFieldSelection((prev) => {
      const newSelectedFields = new Set(prev.selectedFields);
      if (newSelectedFields.has(fieldKey)) {
        newSelectedFields.delete(fieldKey);
      } else {
        newSelectedFields.add(fieldKey);
      }
      return {
        ...prev,
        selectedFields: newSelectedFields,
      };
    });
  };

  const handleCreateBOMFields = () => {
    if (!currentData || bomFieldSelection.fieldIndex === null) return;

    const replaceIndex = bomFieldSelection.fieldIndex;
    const selectedFieldKeys = Array.from(bomFieldSelection.selectedFields);

    if (selectedFieldKeys.length === 0) {
      setBomFieldSelection({
        fieldIndex: null,
        isOpen: false,
        selectedFields: new Set(),
      });
      return;
    }

    const currentFields = currentData.fields || [];

    const fieldsWithoutOriginal = currentFields.filter((_, i) => i !== replaceIndex);

    const bomFields = selectedFieldKeys
      .map((fieldKey) => {
        const fieldConfig = AVAILABLE_BOM_FIELDS.find((f) => f.key === fieldKey);
        if (!fieldConfig) return null;

        return {
          displayLabel: fieldConfig.displayLabel,
          fieldType:
            fieldConfig.key === 'material'
              ? ('text' as FieldType)
              : ('number' as FieldType),
          unit: fieldConfig.unit,
          defaultValue: '',
          displayOrder: replaceIndex,
        };
      })
      .filter(Boolean);

    const newFields = bomFields
      .map((bomField, idx) => {
        if (!bomField) return null;

        const newFieldId = `temp-bom-${Date.now()}-${idx}`;
        const nowIso = new Date().toISOString();
        return {
          id: newFieldId,
          calculatorId: currentData.id,
          fieldName: bomField.displayLabel,
          displayLabel: bomField.displayLabel,
          fieldType: bomField.fieldType,
          isRequired: false,
          displayOrder: bomField.displayOrder + idx,
          ...(bomField.unit !== undefined ? { unit: bomField.unit } : {}),
          defaultValue: bomField.defaultValue,
          sourceField: '',
          lookupConfig: {},
          validationRules: {},
          inputConfig: { decimalPlaces: 2 },
          createdAt: nowIso,
          updatedAt: nowIso,
        } as CalculatorField;
      })
      .filter(Boolean) as CalculatorField[];

    const updatedFields = [
      ...fieldsWithoutOriginal.slice(0, replaceIndex),
      ...newFields,
      ...fieldsWithoutOriginal.slice(replaceIndex).map((field) => ({
        ...field,
        displayOrder: field.displayOrder + newFields.length - 1,
      })),
    ];

    setDraftCalculator({
      ...currentData,
      fields: updatedFields,
    });

    const newFieldIds = newFields.map((f) => f.id);
    setEditingFieldIds((prev) => {
      const newSet = new Set(prev);
      newFieldIds.forEach((id) => newSet.add(id));
      return newSet;
    });

    setBomFieldSelection({ fieldIndex: null, isOpen: false, selectedFields: new Set() });
  };

  const handleSaveField = async (fieldId: string) => {
    if (!currentData || !currentData.fields) return;

    const fieldIndex = currentData.fields.findIndex((f) => f.id === fieldId);
    if (fieldIndex === -1) return;
    const field = currentData.fields[fieldIndex];
    if (!field) return;

    setSavingFieldId(fieldId);

    try {
      const sourceProperty = field.sourceProperty || field.sourceField;
      const fieldData = {
        fieldName: (field.fieldName || field.displayLabel || '').trim(),
        displayLabel: (field.displayLabel || '').trim(),
        fieldType: field.fieldType,
        ...(field.dataSource !== undefined ? { dataSource: field.dataSource } : {}),
        ...(field.sourceTable !== undefined ? { sourceTable: field.sourceTable } : {}),
        ...(field.sourceField !== undefined ? { sourceField: field.sourceField } : {}),
        ...(sourceProperty !== undefined ? { sourceProperty } : {}),
        lookupConfig: field.lookupConfig,
        ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
        ...(field.unit !== undefined ? { unit: field.unit } : {}),
        ...(field.minValue !== undefined ? { minValue: field.minValue } : {}),
        ...(field.maxValue !== undefined ? { maxValue: field.maxValue } : {}),
        isRequired: field.isRequired,
        validationRules: field.validationRules,
        inputConfig: field.inputConfig,
        displayOrder: field.displayOrder,
        ...(field.fieldGroup !== undefined ? { fieldGroup: field.fieldGroup } : {}),
      };

      let savedField;
      if (fieldId.startsWith('temp-')) {
        savedField = await createField.mutateAsync({
          calculatorId,
          ...fieldData,
        });
      } else {
        savedField = await updateField.mutateAsync({
          calculatorId,
          fieldId,
          data: fieldData,
        });
      }

      setDraftCalculator((prev) => {
        if (!prev || !prev.fields) return prev;
        const updatedFields = [...prev.fields];
        updatedFields[fieldIndex] = savedField;
        return { ...prev, fields: updatedFields };
      });

      setSavedFieldIds((prev) => new Set(prev).add(savedField.id));
      setEditingFieldIds((prev) => {
        const newSet = new Set(prev);
        newSet.delete(fieldId);
        newSet.delete(savedField.id);
        return newSet;
      });
    } catch (err) {
      console.error('Field save failed:', err);
    } finally {
      setSavingFieldId(null);
    }
  };

  const handleEditField = (fieldId: string) => {
    setEditingFieldIds((prev) => new Set(prev).add(fieldId));
    setSavedFieldIds((prev) => {
      const newSet = new Set(prev);
      newSet.delete(fieldId);
      return newSet;
    });
  };

  const handleSave = async () => {
    if (!currentData) return;

    try {
      const savedCalculator = await updateCalculator.mutateAsync({
        id: calculatorId,
        data: {
          name: currentData.name,
          ...(currentData.description !== undefined
            ? { description: currentData.description }
            : {}),
          ...(currentData.calcCategory ? { calcCategory: currentData.calcCategory } : {}),
          calculatorType: currentData.calculatorType,
          isTemplate: currentData.isTemplate,
          isPublic: currentData.isPublic,
          displayConfig: currentData.displayConfig,
          ...(currentData.fields
            ? {
                fields: currentData.fields.map((f) => ({
                  fieldName: (f.fieldName || f.displayLabel || '').trim(),
                  displayLabel: (f.displayLabel || '').trim(),
                  fieldType: f.fieldType,
                  ...(f.dataSource !== undefined ? { dataSource: f.dataSource } : {}),
                  ...(f.sourceTable !== undefined ? { sourceTable: f.sourceTable } : {}),
                  ...(f.sourceField !== undefined ? { sourceField: f.sourceField } : {}),
                  lookupConfig: f.lookupConfig,
                  ...(f.defaultValue !== undefined
                    ? { defaultValue: f.defaultValue }
                    : {}),
                  ...(f.unit !== undefined ? { unit: f.unit } : {}),
                  ...(f.minValue !== undefined ? { minValue: f.minValue } : {}),
                  ...(f.maxValue !== undefined ? { maxValue: f.maxValue } : {}),
                  isRequired: f.isRequired,
                  validationRules: f.validationRules,
                  inputConfig: f.inputConfig,
                  displayOrder: f.displayOrder,
                  ...(f.fieldGroup !== undefined ? { fieldGroup: f.fieldGroup } : {}),
                })),
              }
            : {}),
          ...(currentData.formulas
            ? {
                formulas: currentData.formulas.map((f) => ({
                  formulaName: f.formulaName || f.displayLabel || '',
                  displayLabel: f.displayLabel || '',
                  ...(f.description !== undefined ? { description: f.description } : {}),
                  formulaType: f.formulaType || 'expression',
                  formulaExpression: f.formulaExpression || '',
                  visualFormula: f.visualFormula,
                  dependsOnFields: f.dependsOnFields,
                  dependsOnFormulas: f.dependsOnFormulas,
                  ...(f.outputUnit !== undefined ? { outputUnit: f.outputUnit } : {}),
                  decimalPlaces: f.decimalPlaces,
                  displayFormat: f.displayFormat,
                  executionOrder: f.executionOrder,
                  displayInResults: f.displayInResults,
                  isPrimaryResult: f.isPrimaryResult,
                  ...(f.resultGroup !== undefined ? { resultGroup: f.resultGroup } : {}),
                })),
              }
            : {}),
        },
      });

      setDraftCalculator(null);

      if (savedCalculator?.fields) {
        const allFieldIds = savedCalculator.fields.map((f: any) => f.id);
        setSavedFieldIds(new Set(allFieldIds));
        setEditingFieldIds(new Set());
      }

      router.push('/calculators');
    } catch (err) {
      console.error('Save failed:', err);
    }
  };

  if (isLoading) {
    return <PageSkeleton label="Loading calculator..." />;
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center space-y-4">
          <p className="text-lg font-medium text-destructive">
            Failed to load calculator
          </p>
          <Button onClick={() => router.push('/calculators')} variant="outline">
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Calculators
          </Button>
        </div>
      </div>
    );
  }

  if (!currentData) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Calculator not found</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => router.push('/calculators')}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-3xl font-bold">{currentData.name}</h1>
          <p className="text-muted-foreground mt-1">Configure calculator settings</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Basic Information</CardTitle>
          <CardDescription>Configure calculator name and settings</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">Calculator Name *</Label>
                <Input
                  id="name"
                  value={currentData.name}
                  onChange={(e) => handleMetadataChange('name', e.target.value)}
                  className="bg-primary/5 border-primary/10"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="category">Category</Label>
                <Select
                  value={currentData.calcCategory || ''}
                  onValueChange={(value) => handleMetadataChange('calcCategory', value)}
                >
                  <SelectTrigger id="category" className="bg-primary/5 border-primary/10">
                    <SelectValue placeholder="Select category..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="costing">Costing</SelectItem>
                    <SelectItem value="material">Material</SelectItem>
                    <SelectItem value="process">Process</SelectItem>
                    <SelectItem value="tooling">Tooling</SelectItem>
                    <SelectItem value="custom">Custom</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="process">Associated Process</Label>
                <Select
                  value={currentData.associatedProcessId || ''}
                  onValueChange={(value) =>
                    handleMetadataChange('associatedProcessId', value)
                  }
                >
                  <SelectTrigger id="process" className="bg-primary/5 border-primary/10">
                    <SelectValue placeholder="Select process..." />
                  </SelectTrigger>
                  <SelectContent>
                    {processesLoading ? (
                      <div className="text-sm text-muted-foreground px-2 py-1">
                        Loading processes...
                      </div>
                    ) : processes.length === 0 ? (
                      <div className="text-sm text-muted-foreground px-2 py-1">
                        No processes available
                      </div>
                    ) : (
                      processes.map((process) => (
                        <SelectItem key={process.id} value={process.id}>
                          {process.processName}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                value={currentData.description || ''}
                onChange={(e) => handleMetadataChange('description', e.target.value)}
                placeholder="Enter a brief description of what this calculator does..."
                className="bg-primary/5 border-primary/10"
              />
            </div>

            <div className="flex items-center space-x-2">
              <Switch
                id="isTemplate"
                checked={currentData.isTemplate}
                onCheckedChange={(checked) => handleMetadataChange('isTemplate', checked)}
              />
              <Label htmlFor="isTemplate">Save as template</Label>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Fields</CardTitle>
          <CardDescription>Input fields for the calculator</CardDescription>
        </CardHeader>
        <CardContent>
          {currentData.fields && currentData.fields.length > 0 ? (
            <div className="space-y-3">
              {currentData.fields.map((field, index) => {
                const isFieldSaved =
                  savedFieldIds.has(field.id) && !editingFieldIds.has(field.id);
                const isFieldEditing =
                  editingFieldIds.has(field.id) || !savedFieldIds.has(field.id);

                return (
                  <div
                    key={field.id || index}
                    className={cn(
                      'p-4 border rounded-lg space-y-3 transition-all',
                      isFieldSaved && 'bg-success/5 border-success/20',
                      isFieldEditing && 'bg-primary/5 border-primary/20',
                    )}
                  >
                    <div className="flex items-center justify-end mb-2 h-6">
                      {field.fieldName && (
                        <span className="text-xs text-muted-foreground font-mono">
                          {field.fieldName}
                        </span>
                      )}
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="flex-1 space-y-3">
                        <div className="grid grid-cols-3 gap-3">
                          <Input
                            placeholder="Display Label "
                            value={field.displayLabel || ''}
                            onChange={(e) =>
                              handleUpdateField(index, { displayLabel: e.target.value })
                            }
                            disabled={isFieldSaved}
                            className={cn(
                              isFieldSaved
                                ? 'bg-secondary/20'
                                : 'bg-primary/5 border-primary/10 pr-4',
                            )}
                          />
                          <Select
                            value={field.fieldType}
                            disabled={isFieldSaved}
                            onValueChange={(value: FieldType) => {
                              if (value === 'bom') {
                                handleOpenBOMSelector(index);
                                return;
                              }

                              if (value !== 'database_lookup') {
                                handleUpdateField(index, {
                                  fieldType: value,
                                  dataSource: undefined,
                                  sourceTable: undefined,
                                  sourceField: undefined,
                                  lookupConfig: {},
                                });
                              } else {
                                handleUpdateField(index, {
                                  fieldType: value,
                                  dataSource: 'raw_materials',
                                  lookupConfig: {},
                                });
                              }
                            }}
                          >
                            <SelectTrigger
                              className={cn(
                                isFieldSaved
                                  ? 'bg-secondary/20'
                                  : 'bg-primary/5 border-primary/10',
                              )}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="number">Number</SelectItem>
                              <SelectItem value="text">User Input</SelectItem>
                              <SelectItem value="database_lookup">Database</SelectItem>
                              <SelectItem value="calculated">Custom Formula</SelectItem>
                              <SelectItem value="bom">BOM (Bill of Materials)</SelectItem>
                            </SelectContent>
                          </Select>
                          <Input
                            placeholder="Unit (optional)"
                            value={field.unit || ''}
                            onChange={(e) =>
                              handleUpdateField(index, { unit: e.target.value })
                            }
                            disabled={isFieldSaved}
                            className={cn(
                              isFieldSaved
                                ? 'bg-secondary/20'
                                : 'bg-primary/5 border-primary/10',
                            )}
                          />
                        </div>

                        {field.fieldType === 'number' && (
                          <div className="space-y-2">
                            <Label className="text-xs">
                              Default/Constant Value (Optional)
                            </Label>
                            <Input
                              type="number"
                              placeholder="e.g., 3.14159 for Pi"
                              value={field.defaultValue || ''}
                              onChange={(e) =>
                                handleUpdateField(index, { defaultValue: e.target.value })
                              }
                              className={cn(
                                'font-mono',
                                isFieldSaved
                                  ? 'bg-secondary/20'
                                  : 'bg-primary/5 border-primary/10',
                              )}
                              disabled={isFieldSaved}
                            />
                          </div>
                        )}

                        {field.fieldType === 'text' && (
                          <div className="space-y-2 p-3 bg-secondary/20 border border-primary/10 rounded-md">
                            <Label className="text-xs font-semibold">User Input</Label>
                            <p className="text-[10px] text-muted-foreground">
                              This field will accept user input during process planning
                              calculations
                            </p>
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {isFieldEditing ? (
                          <Button
                            variant="default"
                            size="sm"
                            onClick={() => handleSaveField(field.id)}
                            disabled={
                              savingFieldId === field.id ||
                              deletingFieldId === field.id ||
                              !field.displayLabel
                            }
                            title="Save this field"
                            className="gap-2"
                          >
                            {savingFieldId === field.id ? (
                              <>
                                <span className="h-4 w-4 animate-spin">⏳</span>
                                Saving...
                              </>
                            ) : (
                              <>
                                <Save className="h-4 w-4" />
                                Save
                              </>
                            )}
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleEditField(field.id)}
                            title="Edit this field"
                            className="gap-2"
                          >
                            <Pencil className="h-4 w-4" />
                            Edit
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDeleteField(index)}
                          className="text-destructive gap-2"
                          disabled={
                            savingFieldId === field.id || deletingFieldId === field.id
                          }
                        >
                          {deletingFieldId === field.id ? (
                            <>
                              <span className="h-4 w-4 animate-spin">⏳</span>
                              Deleting...
                            </>
                          ) : (
                            <>
                              <Trash2 className="h-4 w-4" />
                              Delete
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    {field.fieldType === 'database_lookup' && (
                      <div className="pl-4 border-l-2 border-primary/20 space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-2">
                            <Label className="text-xs">Data Source *</Label>
                            <Select
                              value={field.dataSource || 'raw_materials'}
                              disabled={isFieldSaved}
                              onValueChange={(value: DataSource) => {
                                handleUpdateField(index, {
                                  dataSource: value,
                                  lookupConfig: {},
                                });
                              }}
                            >
                              <SelectTrigger
                                className={cn(
                                  isFieldSaved
                                    ? 'bg-secondary/20'
                                    : 'bg-primary/5 border-primary/10',
                                )}
                              >
                                <SelectValue placeholder="Select data source..." />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="raw_materials">
                                  Raw Materials
                                </SelectItem>
                                <SelectItem value="mhr">
                                  Machine Hour Rate (MHR)
                                </SelectItem>
                                <SelectItem value="lhr">Labor Hour Rate (LHR)</SelectItem>
                                <SelectItem value="processes">Processes</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        {field.dataSource && field.dataSource !== 'manual' && (
                          <DatabaseFieldExtractor
                            dataSource={field.dataSource as DataSource}
                            {...(field.sourceField !== undefined
                              ? { selectedField: field.sourceField }
                              : {})}
                            lookupConfig={field.lookupConfig || {}}
                            {...(currentData.associatedProcessId !== undefined
                              ? { associatedProcessId: currentData.associatedProcessId }
                              : {})}
                            onFieldSelect={(selectedField) => {
                              handleUpdateField(index, {
                                sourceField: selectedField,
                                sourceProperty: selectedField,
                                lookupConfig: {},
                              });
                            }}
                            onLookupConfigChange={(config) => {
                              handleUpdateField(index, { lookupConfig: config });
                            }}
                            disabled={isFieldSaved}
                          />
                        )}
                      </div>
                    )}

                    {field.fieldType === 'calculated' && (
                      <div className="pl-4 border-l-2 border-primary/20 space-y-3">
                        <FormulaEditor
                          value={field.defaultValue || ''}
                          onChange={(value) =>
                            handleUpdateField(index, { defaultValue: value })
                          }
                          availableFields={(currentData.fields || [])
                            .filter((f, i) => {
                              if (i === index) return false;
                              if (f.fieldType === 'calculated' && i >= index)
                                return false;
                              return f.displayLabel || f.fieldName;
                            })
                            .map((f) => ({
                              id: f.id,
                              name: f.fieldName || f.displayLabel || '',
                              type: f.fieldType,
                              label: f.displayLabel || f.fieldName || '',
                            }))}
                          disabled={isFieldSaved}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-center text-muted-foreground py-8">
              No fields yet. Add one to get started.
            </p>
          )}

          <div className="mt-4 pt-4 border-t">
            <Button
              onClick={handleAddField}
              variant="outline"
              size="sm"
              className="w-full"
            >
              <Plus className="h-4 w-4 mr-2" />
              Add Field
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2 sticky bottom-0 bg-background py-4 border-t">
        <Button
          variant="outline"
          onClick={() => router.push(`/calculators/${calculatorId}`)}
        >
          <Eye className="h-4 w-4 mr-2" />
          Preview
        </Button>
        <Button onClick={handleSave} disabled={updateCalculator.isPending}>
          <Save className="h-4 w-4 mr-2" />
          {updateCalculator.isPending ? 'Saving...' : 'Save All Changes'}
        </Button>
      </div>

      {bomFieldSelection.isOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card border border-border rounded-lg max-w-2xl w-full max-h-[80vh] overflow-hidden shadow-lg">
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold text-foreground">
                  Select BOM Fields
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setBomFieldSelection({
                      fieldIndex: null,
                      isOpen: false,
                      selectedFields: new Set(),
                    })
                  }
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>

              <p className="text-sm text-muted-foreground mb-4">
                Choose which Bill of Materials fields you want to add to your calculator:
              </p>

              <div className="space-y-3 max-h-64 overflow-y-auto">
                {AVAILABLE_BOM_FIELDS.map((bomField) => (
                  <div
                    key={bomField.key}
                    className={cn(
                      'flex items-start gap-3 p-3 border rounded-lg cursor-pointer transition-all',
                      'hover:bg-primary/5 hover:border-primary/20',
                      bomFieldSelection.selectedFields.has(bomField.key)
                        ? 'bg-primary/10 border-primary/30'
                        : 'bg-card border-border',
                    )}
                    onClick={() => handleBOMFieldToggle(bomField.key)}
                  >
                    <input
                      type="checkbox"
                      checked={bomFieldSelection.selectedFields.has(bomField.key)}
                      onChange={() => handleBOMFieldToggle(bomField.key)}
                      className="mt-1 accent-primary"
                    />
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">
                          {bomField.displayLabel}
                        </span>
                        {bomField.unit && (
                          <span className="text-xs bg-primary/10 text-primary px-2 py-1 rounded border border-primary/20">
                            {bomField.unit}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {bomField.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-between items-center mt-6 pt-4 border-t border-border">
                <div className="text-sm text-muted-foreground">
                  {bomFieldSelection.selectedFields.size} field
                  {bomFieldSelection.selectedFields.size !== 1 ? 's' : ''} selected
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() =>
                      setBomFieldSelection({
                        fieldIndex: null,
                        isOpen: false,
                        selectedFields: new Set(),
                      })
                    }
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={handleCreateBOMFields}
                    disabled={bomFieldSelection.selectedFields.size === 0}
                  >
                    Add Selected Fields ({bomFieldSelection.selectedFields.size})
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
