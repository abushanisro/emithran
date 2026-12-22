'use client';

import { useMemo, useState } from 'react';
import { useForm, Controller, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ComboboxWithPresets } from '@/components/ui/combobox-with-presets';
import { MoneyInput } from '@/components/features/mhr/MoneyInput';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useCreateMHR,
  useUpdateMHR,
  useMHRRecord,
  useMHRReferenceDetail,
  useMHRCategories,
  useMHRCategoriesWithClass,
  useMHRProcessGroups,
  useMHRLocations,
  useMHRManufacturerCountries,
  useMHRWageGrades,
  useMHRRegions,
  useMHRRegionRates,
} from '@/lib/api/hooks';
import type { MHRRecord } from '@/lib/api/mhr';
import { toast } from 'sonner';
import { mhrFormSchema, type MHRFormData } from '@/lib/validations/mhrValidation';
import {
  componentsLine,
  formatPrice,
  formatRate,
  regionToShow,
  storedLocalPerUsd,
  type DisplayCurrency,
} from '@/lib/mhr/hr-rates-display';
import { calculatorFieldsForSave } from '@/lib/mhr/mhr-form-save';
import { getCurrencyForLocation as getCurrencyInfo } from '@/lib/utils/currency-locale';
import { useFxRate } from '@/lib/api/hooks/useFx';
import {
  groupMachineLibraryDetail,
  specsReferenceDetail,
} from '@/lib/utils/machineLibraryDetail';
import { mhrCategoryOf } from '@/lib/utils/mhrCategoryOf';

interface MHRFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingId?: string | null;
  region?: string | null;
  displayCurrency?: DisplayCurrency;
}

const getDefaultValues = (): Partial<MHRFormData> => ({
  location: 'USA',
  commodityCode: '',
  machineName: '',
  machineDescription: '',
  manufacturer: '',
  model: '',
  specification: '',
  cuttableMaterials: '',
});

function EconomicsSourceNote({
  source,
  benchmarkValue,
}: {
  source?: string | undefined;
  benchmarkValue?: number | undefined;
}) {
  if (source === 'benchmark') {
    return (
      <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-tight">
        Industry benchmark
        {benchmarkValue !== undefined && benchmarkValue !== null
          ? ` ($${benchmarkValue.toFixed(2)}/hr)`
          : ''}{' '}
        — verify against this shop&apos;s actual cost.
      </p>
    );
  }
  if (source === 'no_rate' || source === 'generic_fallback') {
    return (
      <p className="text-[11px] text-muted-foreground leading-tight">
        No real rate or benchmark data on file for this machine — enter a value manually.
      </p>
    );
  }
  return null;
}

function formValuesOf(existingRecord: MHRRecord): Partial<MHRFormData> {
  return {
    location: existingRecord.location,
    commodityCode:
      [existingRecord.commodityCode, existingRecord.processGroup].find(Boolean) ?? '',
    machineName: existingRecord.machineName,
    machineDescription: existingRecord.machineDescription || '',
    manufacturer: existingRecord.manufacturer || '',
    model: existingRecord.model || '',
    specification: existingRecord.specification || '',
    machineClass: (() => {
      const c = mhrCategoryOf(existingRecord);
      return c === '-' ? '' : c;
    })(),
    automationLevel: existingRecord.automationLevel || '',
    wageGrade: existingRecord.wageGrade || '',
    operators: existingRecord.operators ?? undefined,
    machinePriceUsd: existingRecord.machinePriceUsd ?? undefined,
    manufacturerCountry: existingRecord.manufacturerCountry || '',
    setupTimeHr: existingRecord.setupTimeHr ?? undefined,
    lhrInrPerHr: existingRecord.lhrInrPerHr ?? undefined,
    usdLaborRatePerHr: existingRecord.usdLaborRatePerHr ?? undefined,
    usdLhrBase: existingRecord.usdLhrBase ?? undefined,
    usdLhrBurden: existingRecord.usdLhrBurden ?? undefined,
    usdLhrTotal: existingRecord.usdLhrTotal ?? undefined,
    directOverheadRate: existingRecord.directOverheadRate ?? undefined,
    indirectOverheadRate: existingRecord.indirectOverheadRate ?? undefined,
    maxXMm: existingRecord.maxXMm ?? undefined,
    maxYMm: existingRecord.maxYMm ?? undefined,
    maxZMm: existingRecord.maxZMm ?? undefined,
    maxDiameterMm: existingRecord.maxDiameterMm ?? undefined,
    maxLengthMm: existingRecord.maxLengthMm ?? undefined,
    maxTonnage: existingRecord.maxTonnage ?? undefined,
    maxThicknessMm: existingRecord.maxThicknessMm ?? undefined,
    maxWorkpieceWeightKg: existingRecord.maxWorkpieceWeightKg ?? undefined,
    powerKw: existingRecord.powerKw ?? undefined,
    maxThicknessMsMm: existingRecord.maxThicknessMsMm ?? undefined,
    maxThicknessSsMm: existingRecord.maxThicknessSsMm ?? undefined,
    maxThicknessAlMm: existingRecord.maxThicknessAlMm ?? undefined,
    maxThicknessCuMm: existingRecord.maxThicknessCuMm ?? undefined,
    cuttableMaterials: existingRecord.cuttableMaterials?.join(', ') ?? '',
  };
}

export function MHRFormDialog({
  open,
  onOpenChange,
  editingId,
  region,
  displayCurrency = 'local',
}: MHRFormDialogProps) {
  const [wasOpen, setWasOpen] = useState(open);
  const [opening, setOpening] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening((n) => n + 1);
  }
  const close = () => {
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        {editingId ? (
          <EditMHRForm
            key={`${editingId}:${String(opening)}`}
            id={editingId}
            region={region ?? null}
            displayCurrency={displayCurrency}
            onClose={close}
          />
        ) : (
          <MHRForm
            key={`new:${String(opening)}`}
            editingId={null}
            region={region ?? null}
            displayCurrency={displayCurrency}
            onClose={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditMHRForm({
  id,
  region,
  displayCurrency,
  onClose,
}: {
  id: string;
  region: string | null;
  displayCurrency: DisplayCurrency;
  onClose: () => void;
}) {
  const { data: existingRecord, isFetchedAfterMount, isError } = useMHRRecord(id);
  if (existingRecord && isFetchedAfterMount && !isError) {
    return (
      <MHRForm
        existingRecord={existingRecord}
        editingId={id}
        region={region}
        displayCurrency={displayCurrency}
        onClose={onClose}
      />
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Edit MHR Record</DialogTitle>
        <DialogDescription>
          {isError
            ? 'This machine could not be loaded, so it cannot be edited now. Close and try again.'
            : 'Loading the machine…'}
        </DialogDescription>
      </DialogHeader>
      <div className="flex justify-end pt-4 border-t">
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </>
  );
}

interface MHRFormProps {
  existingRecord?: MHRRecord | undefined;
  editingId: string | null;
  region: string | null;
  onClose: () => void;
  displayCurrency: DisplayCurrency;
}

function MHRForm({
  existingRecord,
  editingId,
  region,
  displayCurrency,
  onClose,
}: MHRFormProps) {
  const { data: libraryDetail } = useMHRReferenceDetail(editingId);
  const referenceDetail = libraryDetail?.found
    ? libraryDetail
    : specsReferenceDetail(existingRecord?.specs, existingRecord?.benchmarkSourceKey);
  const createMutation = useCreateMHR();
  const updateMutation = useUpdateMHR();

  const { data: knownProcessGroups = [] } = useMHRProcessGroups();
  const { data: knownLocations = [] } = useMHRLocations();
  const { data: knownManufacturerCountries = [] } = useMHRManufacturerCountries();
  const { data: knownWageGrades = [] } = useMHRWageGrades();

  const [selectedGroup, setSelectedGroup] = useState(
    existingRecord
      ? existingRecord.processGroup || existingRecord.commodityCode || ''
      : '',
  );
  const { data: knownCategories = [] } = useMHRCategories(selectedGroup || undefined);
  const { data: categoriesWithClass = [] } = useMHRCategoriesWithClass(
    selectedGroup || undefined,
  );
  const categoryToClass = useMemo(
    () =>
      new Map(
        categoriesWithClass
          .filter((c) => c.machineClass)
          .map((c) => [c.category, c.machineClass as string]),
      ),
    [categoriesWithClass],
  );

  const {
    register,
    handleSubmit,
    setValue,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<MHRFormData>({
    resolver: zodResolver(mhrFormSchema),
    defaultValues: existingRecord ? formValuesOf(existingRecord) : getDefaultValues(),
    mode: 'onBlur',
  });

  const handleGroupChange = (group: string) => {
    setSelectedGroup(group);
    setValue('commodityCode', group);
  };

  const locationWatched = watch('location');
  const directOhWatched = watch('directOverheadRate');
  const indirectOhWatched = watch('indirectOverheadRate');
  const totalOhUsdWatched = (directOhWatched || 0) + (indirectOhWatched || 0);

  const { symbol: currSym, currency: currCode } = getCurrencyInfo(
    locationWatched || 'USA',
  );
  const storedPerUsd = storedLocalPerUsd(
    existingRecord?.location === locationWatched ? existingRecord.specs : null,
    currCode,
  );
  const { data: liveFxForForm } = useFxRate({
    base: 'USD',
    quote: currCode,
    rateType: 'reference',
    enabled: currCode !== 'USD' && storedPerUsd == null,
  });
  const fxRate = currCode === 'USD' ? 1 : (storedPerUsd ?? liveFxForForm?.rate ?? 1);
  const rateKnown =
    currCode === 'USD' || storedPerUsd != null || liveFxForForm?.rate != null;
  const inLocal = displayCurrency !== 'usd' && currCode !== 'USD' && rateKnown;
  const perUsd = inLocal ? fxRate : 1;
  const moneySym = inLocal ? currSym.trim() : '$';

  const { data: regions = [] } = useMHRRegions(editingId ? locationWatched || '' : '');
  const [askedRegion, setAskedRegion] = useState(region ?? '');
  const shownRegion = editingId ? regionToShow(regions, askedRegion) : null;
  const defaultRegion = regions.find((r) => r.isDefault) ?? null;
  const { data: regionRates = [], isLoading: regionRatesLoading } = useMHRRegionRates(
    locationWatched || '',
    shownRegion?.region,
  );
  const regionRate = editingId
    ? regionRates.find((r) => r.machineId === editingId)
    : undefined;
  const regionParts = regionRate
    ? componentsLine(regionRate.components, regionRate.currency)
    : null;
  const totalOhLocalWatched = totalOhUsdWatched * fxRate;

  const onSubmit = async (data: MHRFormData) => {
    try {
      if (!selectedGroup) {
        toast.error('Please select a process');
        return;
      }
      if (existingRecord && data.machineClass === mhrCategoryOf(existingRecord)) {
        data.machineClass = existingRecord.machineClass || '';
      } else if (data.machineClass && categoryToClass.has(data.machineClass)) {
        data.machineClass = categoryToClass.get(data.machineClass)!;
      }
      const hasExistingMhr =
        !!existingRecord &&
        Number(
          existingRecord.calculations?.totalMachineHourRate ??
            existingRecord.manualMHRValue ??
            0,
        ) > 0;
      if (totalOhUsdWatched <= 0 && !hasExistingMhr) {
        toast.error(
          'Enter Direct Overhead Rate and/or Indirect Overhead Rate — Machine Hour Rate (MHR) is their sum and must be greater than 0.',
        );
        return;
      }
      const submitData: any = {
        machineName: data.machineName,
        location: data.location,
        commodityCode: data.commodityCode,
        machineDescription: data.machineDescription || '',
        manufacturer: data.manufacturer || '',
        model: data.model || '',
        specification: data.specification || '',
        manufacturerCountry: data.manufacturerCountry || '',
        machineClass: data.machineClass || '',
        automationLevel: data.automationLevel || '',
        wageGrade: data.wageGrade || '',
        operators: data.operators,
        machinePriceUsd: data.machinePriceUsd,
        lhrInrPerHr: data.lhrInrPerHr,
        usdLaborRatePerHr: data.usdLaborRatePerHr,
        usdLhrBase: data.usdLhrBase,
        usdLhrBurden: data.usdLhrBurden,
        usdLhrTotal: data.usdLhrTotal,
        directOverheadRate: data.directOverheadRate,
        indirectOverheadRate: data.indirectOverheadRate,
        ...calculatorFieldsForSave(!editingId, totalOhLocalWatched),
        isManualEntry: true,
        manualMHRValue: totalOhLocalWatched,
        maxXMm: data.maxXMm,
        maxYMm: data.maxYMm,
        maxZMm: data.maxZMm,
        maxDiameterMm: data.maxDiameterMm,
        maxLengthMm: data.maxLengthMm,
        maxTonnage: data.maxTonnage,
        maxThicknessMm: data.maxThicknessMm,
        maxWorkpieceWeightKg: data.maxWorkpieceWeightKg,
        powerKw: data.powerKw,
        maxThicknessMsMm: data.maxThicknessMsMm,
        maxThicknessSsMm: data.maxThicknessSsMm,
        maxThicknessAlMm: data.maxThicknessAlMm,
        maxThicknessCuMm: data.maxThicknessCuMm,
      };
      submitData.cuttableMaterials = data.cuttableMaterials
        ? data.cuttableMaterials
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      submitData.processGroup = selectedGroup;
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, data: submitData });
      } else {
        await createMutation.mutateAsync(submitData);
      }
      onClose();
    } catch {
      if (!createMutation.error && !updateMutation.error) {
        toast.error(
          editingId ? 'Failed to update MHR record.' : 'Failed to create MHR record.',
          { duration: 6000 },
        );
      }
    }
  };

  const onInvalid = (invalid: FieldErrors<MHRFormData>) => {
    const reasons = Object.entries(invalid).map(([field, error]) =>
      typeof error.message === 'string' && error.message
        ? error.message
        : `${field} is not valid`,
    );
    toast.error(
      `Not saved: ${reasons.slice(0, 3).join('; ')}${reasons.length > 3 ? `; and ${String(reasons.length - 3)} more` : ''}.`,
      { duration: 8000 },
    );
  };

  const handleClose = onClose;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editingId ? 'Edit MHR Record' : 'Create MHR Record'}</DialogTitle>
        <DialogDescription>
          Enter machine details and cost parameters for hour rate calculation
          {currCode !== 'USD' && (
            <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded">
              {currSym} {currCode} · 1 USD = {fxRate.toLocaleString()} {currCode}
            </span>
          )}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-6">
        <Tabs defaultValue="basic" className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="basic">Basic Info</TabsTrigger>
            <TabsTrigger value="capability" className="text-primary dark:text-primary">
              Capability
            </TabsTrigger>
          </TabsList>

          <TabsContent value="basic" className="space-y-4 mt-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="machineName">Machine Name *</Label>
                <Input
                  id="machineName"
                  {...register('machineName')}
                  placeholder="e.g., VMC 3 Axis"
                />
                {errors.machineName && (
                  <span className="text-xs text-destructive">Required</span>
                )}
              </div>
              <div className="space-y-2">
                <Label>Location *</Label>
                <Controller
                  name="location"
                  control={control}
                  render={({ field }) => (
                    <ComboboxWithPresets
                      value={field.value || ''}
                      onChange={field.onChange}
                      presets={knownLocations}
                      placeholder="Select or type location…"
                      typePlaceholder="Select or type (e.g. India - Pune)…"
                      heading="Locations on file"
                    />
                  )}
                />
                {currCode !== 'USD' && (
                  <p className="text-xs text-muted-foreground">
                    Currency:{' '}
                    <strong>
                      {currSym} {currCode}
                    </strong>{' '}
                    · 1 USD = {fxRate} {currCode}
                  </p>
                )}
              </div>
              {shownRegion && (
                <div className="space-y-2">
                  <Label>State</Label>
                  <Select value={shownRegion.region} onValueChange={setAskedRegion}>
                    <SelectTrigger aria-label="State" className="h-9">
                      <SelectValue placeholder="Select state" />
                    </SelectTrigger>
                    <SelectContent>
                      {regions.map((r) => (
                        <SelectItem key={r.region} value={r.region}>
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {shownRegion.cluster}. Chooses the state whose rates are shown below;
                    part costing uses {defaultRegion?.name ?? 'the default state'}&apos;s.
                  </p>
                </div>
              )}
              <div className="space-y-2">
                <Label>Process *</Label>
                <ComboboxWithPresets
                  value={selectedGroup}
                  onChange={handleGroupChange}
                  presets={knownProcessGroups}
                  placeholder="Select or type process…"
                  typePlaceholder="Select or type (e.g. Sheet Metal)…"
                  heading="Processes on file"
                />
                {!selectedGroup && (
                  <span className="text-xs text-destructive">Required</span>
                )}
              </div>
              <div className="space-y-2">
                <Label>Category</Label>
                <Controller
                  name="machineClass"
                  control={control}
                  render={({ field }) => (
                    <ComboboxWithPresets
                      value={field.value || ''}
                      onChange={field.onChange}
                      presets={knownCategories}
                      placeholder="Select or type category…"
                      typePlaceholder="Select or type (e.g. Fiber Laser Cutting Machine)…"
                      heading="Categories on file"
                    />
                  )}
                />
              </div>
              <div className="space-y-2">
                <Label>Wage Grade</Label>
                <Controller
                  name="wageGrade"
                  control={control}
                  render={({ field }) => (
                    <ComboboxWithPresets
                      value={field.value || ''}
                      onChange={field.onChange}
                      presets={knownWageGrades}
                      placeholder="Select or type wage grade…"
                      typePlaceholder="Select or type (e.g. 3 - Metal)…"
                      heading="Wage grades on file"
                    />
                  )}
                />
                <p className="text-xs text-muted-foreground">
                  Reference only — real quote costing doesn't use this as a labor-rate
                  lookup key yet.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="operators">Operators</Label>
                <Input
                  id="operators"
                  type="number"
                  step="0.01"
                  min="0"
                  {...register('operators', { valueAsNumber: true })}
                  placeholder="e.g., 1"
                />
                <p className="text-xs text-muted-foreground">
                  Used directly in real quote costing — this machine's operations use this
                  operator count for setup and cycle labor, instead of a generic default.
                  Leave blank to fall back to that default.
                </p>
              </div>
              <div className="space-y-2">
                <Label>Manufacturer Country</Label>
                <Controller
                  name="manufacturerCountry"
                  control={control}
                  render={({ field }) => (
                    <ComboboxWithPresets
                      value={field.value || ''}
                      onChange={field.onChange}
                      presets={knownManufacturerCountries}
                      placeholder="Select or type country…"
                      typePlaceholder="Select or type (e.g. Japan, Germany)…"
                      heading="Countries on file"
                    />
                  )}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="machinePriceUsd">
                  Reference Machine Price ({moneySym})
                </Label>
                <Controller
                  name="machinePriceUsd"
                  control={control}
                  render={({ field }) => (
                    <MoneyInput
                      id="machinePriceUsd"
                      usd={field.value}
                      perUsd={perUsd}
                      decimals={0}
                      onUsdChange={field.onChange}
                      placeholder={inLocal ? 'e.g., 4500000' : 'e.g., 50000'}
                    />
                  )}
                />
                <p className="text-xs text-muted-foreground">
                  {inLocal
                    ? `The reference's list price, shown at ${currSym.trim()}${fxRate.toFixed(2)} a dollar and stored in dollars: used for cost benchmarking and for the machine's place in its class. What the machine costs in a state is shown below.`
                    : 'Always in USD — used for cost benchmarking'}
                </p>
              </div>
              <div className="col-span-2 space-y-2">
                <Label htmlFor="machineDescription">Machine Description</Label>
                <Input
                  id="machineDescription"
                  {...register('machineDescription')}
                  placeholder="Brief description"
                />
              </div>

              {shownRegion && (
                <div
                  className="col-span-2 border-t pt-4 space-y-2"
                  data-testid="mhr-region-rates"
                >
                  <Label className="text-sm font-medium">
                    Rates in {shownRegion.name}
                  </Label>
                  {regionRate ? (
                    <>
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border bg-muted/40 px-3 py-2 sm:grid-cols-5">
                        {(
                          [
                            [
                              'Direct OH / hr',
                              formatRate(regionRate.directRate, regionRate.currency),
                            ],
                            [
                              'Indirect OH / hr',
                              formatRate(regionRate.indirectRate, regionRate.currency),
                            ],
                            [
                              'MHR / hr',
                              formatRate(regionRate.machineRate, regionRate.currency),
                            ],
                            [
                              'LHR / hr',
                              formatRate(regionRate.labourRate, regionRate.currency),
                            ],
                            [
                              'Machine price',
                              formatPrice(regionRate.machinePrice, regionRate.currency),
                            ],
                          ] as const
                        ).map(([label, value]) => (
                          <div key={label}>
                            <dt className="text-[11px] text-muted-foreground">{label}</dt>
                            <dd
                              className={`text-sm tabular-nums ${label === 'MHR / hr' ? 'font-semibold text-primary' : 'font-medium'}`}
                            >
                              {value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      {regionParts && (
                        <p className="text-[11px] text-muted-foreground">
                          Direct OH is {regionParts}.
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        Calculated from {shownRegion.name}&apos;s inputs
                        {shownRegion.electricityPerKwh != null && shownRegion.currency
                          ? ` (power ${formatRate(shownRegion.electricityPerKwh, shownRegion.currency)}/kWh`
                          : ''}
                        {shownRegion.rentPerM2Month != null && shownRegion.currency
                          ? `${shownRegion.electricityPerKwh != null ? ', ' : ' ('}factory rent ${formatPrice(shownRegion.rentPerM2Month, shownRegion.currency)}/m² a month)`
                          : shownRegion.electricityPerKwh != null
                            ? ')'
                            : ''}
                        , its wages and the machine&apos;s price there.{' '}
                        {shownRegion.isDefault
                          ? inLocal
                            ? 'The rates below are these: they are what part costing reads.'
                            : 'The dollar figures below are these, in dollars: they are what part costing reads.'
                          : `Shown to compare: part costing reads the ${inLocal ? 'rates' : 'dollar figures'} below, which are ${defaultRegion?.name ?? 'the default state'}'s.`}
                      </p>
                    </>
                  ) : regionRatesLoading ? (
                    <p className="text-xs text-muted-foreground">
                      Loading the state&apos;s rates…
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      This machine is not rated by state: it has the stored rates below in
                      every state.
                    </p>
                  )}
                </div>
              )}

              <div className="col-span-2 border-t pt-4 space-y-2">
                <Label className="text-sm font-medium">
                  Overhead Rates ({inLocal ? currCode : 'USD'})
                </Label>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="directOverheadRate">
                      Direct Overhead Rate ({moneySym}/hr)
                    </Label>
                    <Controller
                      name="directOverheadRate"
                      control={control}
                      render={({ field }) => (
                        <MoneyInput
                          id="directOverheadRate"
                          usd={field.value}
                          perUsd={perUsd}
                          decimals={2}
                          onUsdChange={field.onChange}
                          placeholder={inLocal ? 'e.g., 210.00' : 'e.g., 19.60'}
                        />
                      )}
                    />
                    <EconomicsSourceNote
                      source={existingRecord?.directOverheadSource}
                      benchmarkValue={existingRecord?.benchmarkDirectOverheadRateUsdHr}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="indirectOverheadRate">
                      Indirect Overhead Rate ({moneySym}/hr)
                    </Label>
                    <Controller
                      name="indirectOverheadRate"
                      control={control}
                      render={({ field }) => (
                        <MoneyInput
                          id="indirectOverheadRate"
                          usd={field.value}
                          perUsd={perUsd}
                          decimals={2}
                          onUsdChange={field.onChange}
                          placeholder={inLocal ? 'e.g., 25.00' : 'e.g., 8.40'}
                        />
                      )}
                    />
                    <EconomicsSourceNote
                      source={existingRecord?.indirectOverheadSource}
                      benchmarkValue={existingRecord?.benchmarkIndirectOverheadRateUsdHr}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-md bg-muted/40 border px-3 py-2">
                  <span className="text-xs font-medium">
                    Total Overhead Rate ({moneySym}/hr)
                  </span>
                  <span className="text-sm font-semibold text-primary">
                    {directOhWatched != null || indirectOhWatched != null
                      ? `${moneySym}${(((directOhWatched || 0) + (indirectOhWatched || 0)) * perUsd).toFixed(2)}`
                      : '-'}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Calculated automatically — Direct OH + Indirect OH, not entered
                  separately.
                </p>
              </div>

              <div className="col-span-2 border-t pt-4 space-y-2">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium">
                      Machine Hour Rate — MHR ({moneySym}/hr)
                    </Label>
                    <div className="flex items-center gap-3 rounded-md bg-muted/40 border px-3 py-2">
                      <span className="text-lg font-semibold text-primary">
                        {moneySym}
                        {(totalOhUsdWatched * perUsd).toFixed(2)}
                      </span>
                    </div>
                    {currCode !== 'USD' && (
                      <span className="text-sm text-muted-foreground">
                        {inLocal
                          ? `Stored as $${totalOhUsdWatched.toFixed(4)} at ${currSym.trim()}${fxRate.toFixed(2)} a dollar`
                          : `= ${currSym.trim()}${totalOhLocalWatched.toFixed(2)} at ${fxRate.toFixed(4)} ${currCode}/USD`}
                      </span>
                    )}
                    {existingRecord?.calculatedMhrUsdHr != null && (
                      <p className="text-[11px] text-muted-foreground">
                        Reference only, not used for MHR — bottom-up machine-economics
                        estimate: ${existingRecord.calculatedMhrUsdHr.toFixed(2)}/hr.
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      = Direct OH + Indirect OH above. Derived, not entered separately —
                      this is what real quote costing uses.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="usdLhrTotal">Labor Rate — LHR ({moneySym}/hr)</Label>
                    <Controller
                      name="usdLhrTotal"
                      control={control}
                      render={({ field }) => (
                        <MoneyInput
                          id="usdLhrTotal"
                          usd={field.value}
                          perUsd={perUsd}
                          decimals={2}
                          onUsdChange={field.onChange}
                          placeholder={inLocal ? 'e.g., 120.00' : 'e.g., 36.30'}
                        />
                      )}
                    />
                    <EconomicsSourceNote
                      source={existingRecord?.laborRateSource}
                      benchmarkValue={existingRecord?.benchmarkLaborRateUsdHr}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Used directly in real quote costing for this machine's own
                      operations — takes precedence over the location + process group
                      benchmark rate when set. Leave blank to fall back to that benchmark
                      instead.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="capability" className="space-y-4 mt-4">
            <div className="space-y-3 border-t pt-4">
              <div>
                <Label>Machine &amp; Process Lookup</Label>
                <p className="text-xs text-muted-foreground">
                  Real machine_library.json data for this machine, grouped by process —
                  read-only.
                  {referenceDetail?.sourceKey && (
                    <span>
                      {' '}
                      Source:{' '}
                      <span className="font-mono">{referenceDetail.sourceKey}</span>
                    </span>
                  )}
                </p>
              </div>
              {!editingId ? (
                <p className="text-xs text-muted-foreground">
                  Save the machine first — this lookup matches against the saved record.
                </p>
              ) : !referenceDetail?.found ? (
                <p className="text-xs text-muted-foreground">
                  No machine_library reference match found for this machine yet.
                </p>
              ) : (
                groupMachineLibraryDetail(referenceDetail.raw, {
                  maxXMm: existingRecord?.maxXMm,
                  maxYMm: existingRecord?.maxYMm,
                  maxZMm: existingRecord?.maxZMm,
                  maxDiameterMm: existingRecord?.maxDiameterMm,
                  maxLengthMm: existingRecord?.maxLengthMm,
                  maxTonnage: existingRecord?.maxTonnage,
                  maxThicknessMm: existingRecord?.maxThicknessMm,
                  maxWorkpieceWeightKg: existingRecord?.maxWorkpieceWeightKg,
                  powerKw: existingRecord?.powerKw,
                  maxThicknessMsMm: existingRecord?.maxThicknessMsMm,
                  maxThicknessSsMm: existingRecord?.maxThicknessSsMm,
                  maxThicknessAlMm: existingRecord?.maxThicknessAlMm,
                  maxThicknessCuMm: existingRecord?.maxThicknessCuMm,
                }).map((group) => (
                  <div key={group.title} className="space-y-1">
                    <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                      {group.title}
                    </div>
                    <div className="rounded-md border bg-muted/30 p-3">
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                        {group.entries.map((entry) => (
                          <div
                            key={entry.key}
                            className="flex justify-between gap-2 border-b border-dashed border-muted-foreground/20 py-0.5"
                          >
                            <dt
                              className="text-muted-foreground truncate"
                              title={entry.key}
                            >
                              {entry.label}
                            </dt>
                            <dd className="font-mono text-right">{entry.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </div>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>

        <div className="flex justify-end gap-2 pt-4 border-t">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              isSubmitting || createMutation.isPending || updateMutation.isPending
            }
          >
            {isSubmitting || createMutation.isPending || updateMutation.isPending
              ? 'Saving...'
              : editingId
                ? 'Update MHR Record'
                : 'Create MHR Record'}
          </Button>
        </div>
      </form>
    </>
  );
}
