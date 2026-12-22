'use client';

import { useRouter } from 'next/navigation';
import { useState, useRef, useMemo, Fragment } from 'react';

import { MachineRateBasisDialog } from '@/components/features/mhr/MachineRateBasisDialog';
import { MHRFormDialog } from '@/components/features/mhr/MHRFormDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Plus,
  Search,
  Edit,
  Trash2,
  Calculator,
  Eye,
  Upload,
  Loader2,
  ChevronDown,
  ChevronRight,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { TableSkeleton } from '@/components/ui/loading-skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useMHRRecords,
  useMHRProcessGroups,
  useMHRLocations,
  useMHRRegions,
  useMHRRegionRates,
  useDeleteMHR,
  useImportMHRFromExcel,
} from '@/lib/api/hooks';
import { useFxRatesForCurrencies } from '@/lib/api/hooks/useFx';
import { isProcessGroupInScope, SCOPED_PROCESS_GROUPS } from '@/lib/features/modules';
import {
  componentsLine,
  dayLabel,
  formatPrice,
  formatRate,
  processGroupToOpenOn,
  regionToShow,
  shownRates,
  typicalHourWithOperator,
  type DisplayCurrency,
} from '@/lib/mhr/hr-rates-display';
import {
  filterHrRatesRows,
  buildHrRatesIndex,
  optionsKeepingSelection,
} from '@/lib/processCatalog/hr-rates-process-selection';
import { getCurrencyForLocation } from '@/lib/utils/currency-locale';
import { mhrCategoryOf } from '@/lib/utils/mhrCategoryOf';

export default function HRRatesPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);

  const [mhrSearch, setMhrSearch] = useState('');
  const [mhrLocation, setMhrLocation] = useState('India');
  const [currencyChoice, setCurrencyChoice] = useState<DisplayCurrency | null>(null);
  const [askedRegion, setAskedRegion] = useState('');
  const [mhrProcessGroupFilter, setMhrProcessGroupFilter] = useState(() =>
    processGroupToOpenOn(SCOPED_PROCESS_GROUPS),
  );
  const [isMhrFormOpen, setIsMhrFormOpen] = useState(false);
  const [editingMhrId, setEditingMhrId] = useState<string | null>(null);
  const [explained, setExplained] = useState<{ id: string; name: string } | null>(null);

  const { data: mhrData, isLoading: isMhrLoading } = useMHRRecords({
    ...(mhrLocation ? { location: mhrLocation } : {}),
    ...(mhrProcessGroupFilter ? { processGroup: mhrProcessGroupFilter } : {}),
    limit: 10000,
  });
  const { data: mhrLocations = [] } = useMHRLocations();
  const { data: mhrServerProcessGroups = [] } = useMHRProcessGroups();

  const filteredMhrRecords = useMemo(
    () => filterHrRatesRows(mhrData?.records ?? [], mhrProcessGroupFilter, mhrSearch),
    [mhrData?.records, mhrProcessGroupFilter, mhrSearch],
  );

  const mhrProcessGroupOptions = useMemo(
    () =>
      optionsKeepingSelection(
        [
          ...new Set([
            ...mhrServerProcessGroups,
            ...buildHrRatesIndex(mhrData?.records ?? []).processGroups,
          ]),
        ]
          .filter((g) => isProcessGroupInScope(g))
          .sort(),
        mhrProcessGroupFilter,
      ),
    [mhrServerProcessGroups, mhrData?.records, mhrProcessGroupFilter],
  );

  const { currency: localCode, symbol: localSymbol } =
    getCurrencyForLocation(mhrLocation);
  const localIsUsd = localCode === 'USD';
  const display: DisplayCurrency = localIsUsd ? 'usd' : (currencyChoice ?? 'local');
  const shownCode = display === 'usd' ? 'USD' : localCode;
  const shownSymbol = display === 'usd' ? '$' : localSymbol;
  const localPerUsd = useFxRatesForCurrencies([localCode])[localCode];

  const { data: regions = [] } = useMHRRegions(mhrLocation);
  const region = regionToShow(regions, askedRegion);
  const defaultRegion = regions.find((r) => r.isDefault) ?? null;
  const { data: regionRates = [], isLoading: isRegionRatesLoading } = useMHRRegionRates(
    mhrLocation,
    region?.region,
  );

  const mhrRows = useMemo(() => {
    const rateOf = new Map(regionRates.map((rate) => [rate.machineId, rate]));
    return filteredMhrRecords.map((record) => ({
      record,
      shown: shownRates(record, {
        display,
        localCode,
        localPerUsd,
        regionRate: region ? rateOf.get(record.id) : undefined,
      }),
    }));
  }, [filteredMhrRecords, regionRates, region, display, localCode, localPerUsd]);
  const anyRatedByRegion = mhrRows.some((row) => row.shown.basis === 'region');

  const deleteMhrMutation = useDeleteMHR();
  const importMhrMutation = useImportMHRFromExcel();

  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const toggleCategory = (category: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };
  const groupedMhrRecords = useMemo(() => {
    const byCategory = new Map<string, typeof mhrRows>();
    for (const row of mhrRows) {
      const cat = mhrCategoryOf(row.record);
      const rows = byCategory.get(cat);
      if (rows) rows.push(row);
      else byCategory.set(cat, [row]);
    }
    return [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [mhrRows]);
  const allCategoriesCollapsed =
    groupedMhrRecords.length > 0 &&
    groupedMhrRecords.every(([category]) => collapsedCategories.has(category));
  const expandAllCategories = () => {
    setCollapsedCategories(new Set());
  };
  const collapseAllCategories = () => {
    setCollapsedCategories(new Set(groupedMhrRecords.map(([category]) => category)));
  };

  const handleMhrCreate = () => {
    setEditingMhrId(null);
    setIsMhrFormOpen(true);
  };
  const handleMhrEdit = (id: string) => {
    setEditingMhrId(id);
    setIsMhrFormOpen(true);
  };
  const handleMhrDelete = async (id: string) => {
    if (confirm('Are you sure you want to delete this MHR record?')) {
      await deleteMhrMutation.mutateAsync(id);
    }
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setIsImporting(true);
    try {
      await importMhrMutation.mutateAsync(file);
    } finally {
      setIsImporting(false);
    }
  };

  const showProcessGroupColumn = !mhrProcessGroupFilter;
  const columnCount = showProcessGroupColumn ? 8 : 7;
  const unit = `${shownSymbol.trim()}/hr`;
  const regionInputsDay = dayLabel(region?.asOf);

  return (
    <div className="flex flex-col gap-4 animate-fade-in min-h-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={() => {
              router.push('/');
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="m12 19-7-7 7-7"></path>
              <path d="M19 12H5"></path>
            </svg>
          </Button>
          <div>
            <h1 className="text-xl font-bold tracking-tight">HR Rates</h1>
            <p className="text-sm text-muted-foreground">
              Machine Hour Rate &amp; Labour Rate database
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              fileInputRef.current?.click();
            }}
            disabled={isImporting}
          >
            {isImporting ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5 mr-1.5" />
            )}
            {isImporting ? 'Importing...' : 'Import Excel/CSV'}
          </Button>
          <Button size="sm" onClick={handleMhrCreate}>
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Add MHR
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => {
            void handleExcelImport(e);
          }}
        />
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search machines"
              placeholder="Search by machine name..."
              value={mhrSearch}
              onChange={(e) => {
                setMhrSearch(e.target.value);
              }}
              className="pl-9 h-9"
            />
          </div>
          <Select
            value={mhrProcessGroupFilter || 'all'}
            onValueChange={(v) => {
              setMhrProcessGroupFilter(v === 'all' ? '' : v);
            }}
          >
            <SelectTrigger
              aria-label="Process group"
              className="h-9 w-auto min-w-[150px] gap-2 text-xs"
            >
              <SelectValue placeholder="All Process Groups" />
            </SelectTrigger>
            <SelectContent>
              {SCOPED_PROCESS_GROUPS.length === 0 && (
                <SelectItem value="all">All Process Groups</SelectItem>
              )}
              {mhrProcessGroupOptions.map((pg) => (
                <SelectItem key={pg} value={pg}>
                  {pg}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={mhrLocation}
            onValueChange={(v) => {
              setMhrLocation(v);
              setAskedRegion('');
              setCurrencyChoice(null);
            }}
          >
            <SelectTrigger
              aria-label="Location"
              className="h-9 w-auto min-w-[120px] gap-2 text-xs"
            >
              <SelectValue placeholder="Select location" />
            </SelectTrigger>
            <SelectContent>
              {optionsKeepingSelection(mhrLocations, mhrLocation).map((loc) => (
                <SelectItem key={loc} value={loc}>
                  {loc}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {region && (
            <Select value={region.region} onValueChange={setAskedRegion}>
              <SelectTrigger
                aria-label="State"
                className="h-9 w-auto min-w-[170px] gap-2 text-xs"
              >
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
          )}
          <Select
            value={display}
            onValueChange={(v) => {
              setCurrencyChoice(v as DisplayCurrency);
            }}
            disabled={localIsUsd}
          >
            <SelectTrigger
              aria-label="Currency"
              className="h-9 w-auto min-w-[100px] gap-2 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!localIsUsd && (
                <SelectItem value="local">
                  {localSymbol.trim()} {localCode}
                </SelectItem>
              )}
              <SelectItem value="usd">$ USD</SelectItem>
            </SelectContent>
          </Select>
          {groupedMhrRecords.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={
                allCategoriesCollapsed ? expandAllCategories : collapseAllCategories
              }
            >
              {allCategoriesCollapsed ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5 mr-1.5" />
                  Expand All
                </>
              ) : (
                <>
                  <ChevronRight className="h-3.5 w-3.5 mr-1.5" />
                  Collapse All
                </>
              )}
            </Button>
          )}
        </div>

        <MachineRateBasisDialog
          machineId={explained?.id ?? null}
          machineName={explained?.name ?? null}
          region={region?.region ?? null}
          onClose={() => {
            setExplained(null);
          }}
        />

        {(filteredMhrRecords.length > 0 || region) && (
          <div
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground"
            data-testid="hr-rates-summary"
          >
            <span>
              <span className="text-sm font-semibold text-foreground tabular-nums">
                {filteredMhrRecords.length.toLocaleString('en-IN')}
              </span>{' '}
              {filteredMhrRecords.length === 1 ? 'machine' : 'machines'}
            </span>
            {region && (
              <>
                <span>
                  <span className="font-medium text-foreground">{region.name}</span> ·{' '}
                  {region.cluster}
                </span>
                {region.electricityPerKwh != null && region.currency && (
                  <span>
                    Power{' '}
                    <span className="font-medium text-foreground tabular-nums">
                      {formatRate(region.electricityPerKwh, region.currency)}
                    </span>
                    /kWh
                  </span>
                )}
                {region.rentPerM2Month != null && region.currency && (
                  <span>
                    Factory rent{' '}
                    <span className="font-medium text-foreground tabular-nums">
                      {formatPrice(region.rentPerM2Month, region.currency)}
                    </span>
                    /m² a month
                  </span>
                )}
                {regionInputsDay && <span>as of {regionInputsDay}</span>}
              </>
            )}
            {region &&
              !isMhrLoading &&
              !isRegionRatesLoading &&
              filteredMhrRecords.length > 0 && (
                <span className="basis-full">
                  {!anyRatedByRegion
                    ? `These machines are not rated by state yet: they show ${mhrLocation}'s stored rates, the same in every state.`
                    : region.isDefault
                      ? `Part costing uses ${region.name}'s rates for ${mhrLocation}.`
                      : `Shown to compare: part costing uses ${defaultRegion?.name ?? 'the default state'}'s rates for ${mhrLocation}.`}
                </span>
              )}
          </div>
        )}

        <Card>
          <CardContent className="p-0">
            {isMhrLoading ? (
              <TableSkeleton rows={6} columns={5} label="Loading rates…" />
            ) : filteredMhrRecords.length > 0 ? (
              <Table
                wrapperClassName="overflow-x-auto max-h-[calc(100vh-300px)]"
                className="w-full min-w-[780px] text-xs"
              >
                <TableHeader className="sticky top-0 z-20 bg-card">
                  <TableRow className="bg-card hover:bg-card border-b-2">
                    <TableHead className="h-9 px-2 text-xs w-[40px] text-center">
                      #
                    </TableHead>
                    <TableHead className="h-9 px-2 text-xs sm:sticky sm:left-0 bg-card z-20 min-w-[240px]">
                      Machine Name
                    </TableHead>
                    {showProcessGroupColumn && (
                      <TableHead className="h-9 px-2 text-xs w-[130px]">
                        Process Group
                      </TableHead>
                    )}
                    <TableHead className="h-9 px-2 text-xs w-[96px] whitespace-nowrap">
                      Wage Grade
                    </TableHead>
                    <TableHead className="h-9 px-2 text-xs text-right w-[112px] whitespace-nowrap text-primary">
                      MHR ({unit})
                    </TableHead>
                    <TableHead className="h-9 px-2 text-xs text-right w-[100px] whitespace-nowrap text-green-600">
                      LHR ({unit})
                    </TableHead>
                    <TableHead className="h-9 px-2 text-xs text-right w-[132px] whitespace-nowrap">
                      Machine Price ({shownSymbol.trim()})
                    </TableHead>
                    <TableHead className="h-9 px-2 text-xs sticky right-0 bg-card z-20 w-[104px] border-l border-border text-center">
                      Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groupedMhrRecords.map(([category, rows]) => {
                    const isCollapsed = collapsedCategories.has(category);
                    const typical = typicalHourWithOperator(rows);
                    return (
                      <Fragment key={category}>
                        <TableRow
                          className="bg-muted/60 hover:bg-muted/70 cursor-pointer border-b"
                          onClick={() => {
                            toggleCategory(category);
                          }}
                        >
                          <TableCell colSpan={columnCount} className="py-1.5 px-2">
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <div className="flex items-center gap-1.5 font-semibold">
                                {isCollapsed ? (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                                {category}
                                <span className="text-muted-foreground font-normal">
                                  ({rows.length})
                                </span>
                              </div>
                              {typical != null && (
                                <span
                                  className="text-muted-foreground whitespace-nowrap"
                                  title="The middle machine of this group: its machine hour rate plus the labour rate of its operators"
                                >
                                  Typical hour with operator{' '}
                                  <span className="font-semibold text-foreground tabular-nums">
                                    {formatRate(typical, shownCode, shownSymbol)}
                                  </span>
                                </span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                        {!isCollapsed &&
                          rows.map(({ record, shown }, idx) => {
                            const parts = componentsLine(
                              shown.components,
                              shownCode,
                              shownSymbol,
                            );
                            const sameInEveryState =
                              !!region && anyRatedByRegion && shown.basis === 'stored';
                            return (
                              <TableRow key={record.id} className="hover:bg-muted/50">
                                <TableCell className="py-1.5 px-2 text-center text-muted-foreground tabular-nums">
                                  {idx + 1}
                                </TableCell>
                                <TableCell className="py-1.5 px-2 font-medium sm:sticky sm:left-0 bg-card z-10">
                                  <div className="flex items-center gap-1.5">
                                    <span className="break-words">
                                      {record.machineName}
                                    </span>
                                    {!record.userId && (
                                      <span
                                        className="shrink-0 rounded-full bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 text-[9px] font-medium px-1.5 py-0.5"
                                        title="Global benchmark reference data (machine_library) — not owned by any shop/organization"
                                      >
                                        Global
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                {showProcessGroupColumn && (
                                  <TableCell className="py-1.5 px-2">
                                    {[record.processGroup, record.commodityCode].find(
                                      Boolean,
                                    ) ?? '-'}
                                  </TableCell>
                                )}
                                <TableCell className="py-1.5 px-2 whitespace-nowrap">
                                  {record.wageGrade?.trim() ? record.wageGrade : '-'}
                                </TableCell>
                                <TableCell className="py-1.5 px-2 text-right text-primary font-semibold tabular-nums whitespace-nowrap">
                                  <span
                                    className={
                                      shown.machineIsReference
                                        ? 'text-muted-foreground font-normal'
                                        : undefined
                                    }
                                    title={
                                      shown.machineIsReference
                                        ? 'No Direct/Indirect overhead breakdown on file for this machine — showing the bottom-up machine-economics estimate (price, life, salvage, maintenance, installation, supplies, uptime, utilization) instead, independent of overhead and labor.'
                                        : sameInEveryState
                                          ? 'Not rated by state: the stored rate, the same in every state'
                                          : (parts ?? undefined)
                                    }
                                  >
                                    {formatRate(shown.machine, shownCode, shownSymbol)}
                                  </span>
                                  {shown.reference != null && (
                                    <span
                                      className="ml-1 text-[9px] font-medium text-muted-foreground align-middle cursor-help"
                                      title={`Reference only, not used for MHR: bottom-up machine-economics estimate ${formatRate(shown.reference, shownCode, shownSymbol)}/hr (price, life, salvage, maintenance, installation, supplies, uptime, utilization) — independent of overhead and labor.`}
                                    >
                                      ref
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="py-1.5 px-2 text-right text-green-600 tabular-nums whitespace-nowrap">
                                  {formatRate(shown.labour, shownCode, shownSymbol)}
                                </TableCell>
                                <TableCell className="py-1.5 px-2 text-right tabular-nums whitespace-nowrap">
                                  {formatPrice(shown.price, shownCode, shownSymbol)}
                                </TableCell>
                                <TableCell className="py-1 px-2 sticky right-0 bg-card z-10 border-l border-border">
                                  <div className="flex justify-center gap-1">
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-7 w-7"
                                      aria-label={`How the rate of ${record.machineName} is worked out`}
                                      title="How this rate is worked out, with its sources"
                                      onClick={() => {
                                        setExplained({
                                          id: record.id,
                                          name: record.machineName,
                                        });
                                      }}
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-7 w-7"
                                      aria-label={`Edit ${record.machineName}`}
                                      onClick={() => {
                                        handleMhrEdit(record.id);
                                      }}
                                    >
                                      <Edit className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-7 w-7"
                                      aria-label={`Delete ${record.machineName}`}
                                      onClick={() => {
                                        void handleMhrDelete(record.id);
                                      }}
                                      disabled={
                                        deleteMhrMutation.isPending || !record.userId
                                      }
                                      title={
                                        !record.userId
                                          ? 'Global reference machines can’t be deleted here'
                                          : undefined
                                      }
                                    >
                                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            ) : (
              <div className="flex flex-col items-center justify-center h-48 text-center">
                <Calculator className="h-10 w-10 text-muted-foreground mb-3" />
                <h3 className="text-base font-semibold mb-1">No MHR Records</h3>
                <p className="text-xs text-muted-foreground mb-3">
                  Get started by creating your first machine hour rate
                </p>
                <Button size="sm" onClick={handleMhrCreate}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  Add MHR Record
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <MHRFormDialog
          open={isMhrFormOpen}
          onOpenChange={setIsMhrFormOpen}
          editingId={editingMhrId}
          region={region?.region ?? null}
          displayCurrency={display}
        />
      </div>
    </div>
  );
}
