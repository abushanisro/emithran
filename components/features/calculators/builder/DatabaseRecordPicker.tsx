'use client';

import { useState, useEffect } from 'react';

import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Check, ChevronsUpDown, X } from '@/components/ui/icons';
import { ListSkeleton } from '@/components/ui/loading-skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { DataSource } from '@/lib/api/calculators';
import { cn } from '@/lib/utils';

import { InlineReferenceTableEditor } from './InlineReferenceTableEditor';

type DatabaseRecord = {
  id: string;
  displayLabel: string;
  metadata?: Record<string, any>;
};

type DatabaseRecordPickerProps = {
  dataSource: DataSource | '';
  value?: string;
  onSelect: (record: DatabaseRecord | null) => void;
  placeholder?: string;
  disabled?: boolean;
  associatedProcessId?: string;
};

export function DatabaseRecordPicker({
  dataSource,
  value,
  onSelect,
  placeholder = 'Select record...',
  disabled = false,
  associatedProcessId,
}: DatabaseRecordPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<DatabaseRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<DatabaseRecord | null>(null);
  const [lastFetchedSource, setLastFetchedSource] = useState<string | null>(null);
  const [showReferenceTableEditor, setShowReferenceTableEditor] = useState(false);
  const [currentProcess, setCurrentProcess] = useState<any>(null);

  const handleClose = () => {
    setOpen(false);
    setSearch('');
  };

  useEffect(() => {
    const fetchRecords = async () => {
      setIsLoading(true);
      setError(null);
      let endpoint = '';
      const sourceKey = `${dataSource}:${associatedProcessId || 'none'}`;

      try {
        if (dataSource === 'processes') {
          if (associatedProcessId) {
            const { apiClient } = await import('@/lib/api/client');
            try {
              const processesResponse = await apiClient.get('/processes');
              const processes = processesResponse.processes || [];

              const matchingProcess = processes.find(
                (p: any) => p.id === associatedProcessId,
              );

              if (!matchingProcess) {
                throw new Error(`Process with ID ${associatedProcessId} not found`);
              }

              const response = await apiClient.get(
                `/processes/${matchingProcess.id}/reference-tables`,
              );

              const referenceTableRecords: DatabaseRecord[] = (response.tables || []).map(
                (table: any) => ({
                  id: table.id,
                  displayLabel: `${table.table_name} (Lookup Table)`,
                  metadata: {
                    type: 'Reference Table',
                    rows: `${table.rows?.length || 0} entries`,
                    description: table.table_description,
                  },
                }),
              );

              if (referenceTableRecords.length === 0) {
                setCurrentProcess(matchingProcess);
                setError(`No reference tables found for ${matchingProcess.processName}`);
                setRecords([]);
              } else {
                setRecords(referenceTableRecords);
                setError(null);
                setCurrentProcess(null);
              }

              setLastFetchedSource(sourceKey);
              setIsLoading(false);
              return;
            } catch (error) {
              console.error('Failed to fetch process reference tables:', error);
              setError(
                `Failed to load reference tables for process: ${associatedProcessId}`,
              );
              setRecords([]);
              setIsLoading(false);
              return;
            }
          } else {
            const { apiClient } = await import('@/lib/api/client');
            try {
              const processesResponse = await apiClient.get('/processes');
              const processes = processesResponse.processes || [];

              if (processes.length === 0) {
                setError('No process records found in database. Add processes first.');
                setRecords([]);
              } else {
                const processRecords: DatabaseRecord[] = processes.map(
                  (process: any) => ({
                    id: process.id,
                    displayLabel: `${process.processName}`,
                    metadata: {
                      description: process.description,
                    },
                  }),
                );

                setRecords(processRecords);
                setError(null);
              }

              setLastFetchedSource(sourceKey);
              setIsLoading(false);
              return;
            } catch (error) {
              console.error('Failed to fetch processes:', error);
              setError('Failed to load processes from database');
              setRecords([]);
              setIsLoading(false);
              return;
            }
          }
        }

        const { apiClient } = await import('@/lib/api/client');

        let mapFunction: (data: any) => DatabaseRecord;

        switch (dataSource) {
          case 'mhr':
            endpoint = '/mhr';
            mapFunction = (item: any) => ({
              id: item.id,
              displayLabel: `${item.machineName || 'Unknown'}${item.manufacturer ? ` - ${item.manufacturer}` : ''}`,
              metadata: {
                rate: `$${item.calculations?.totalMachineHourRate?.toFixed(2) || 'N/A'}/hr`,
                location: item.location || 'N/A',
              },
            });
            break;
          case 'lhr':
            endpoint = '/lhr';
            mapFunction = (item: any) => ({
              id: item.id,
              displayLabel: `${item.labourCode || 'Unknown'}${item.labourType ? ` - ${item.labourType}` : ''}`,
              metadata: {
                rate: `$${item.lhr?.toFixed(2) || 'N/A'}/hr`,
                type: item.labourType || 'N/A',
              },
            });
            break;
          case 'raw_materials':
            endpoint = '/raw-materials/enhanced';
            mapFunction = (item: any) => ({
              id: item.id,
              displayLabel: `${item.materialName || item.material || 'Unknown'}${item.materialGrade ? ` - ${item.materialGrade}` : ''}`,
              metadata: {
                group: item.materialGroup || 'N/A',
                category: item.materialClass ?? 'Unclassified',
              },
            });
            break;
          default:
            throw new Error(`Unsupported data source: ${dataSource}`);
        }

        const response = await apiClient.get<any>(endpoint);

        let data: any[] = [];

        if (Array.isArray(response)) {
          data = response;
        } else if (response?.records && Array.isArray(response.records)) {
          data = response.records;
        } else if (response?.items && Array.isArray(response.items)) {
          data = response.items;
        } else if (response?.processes && Array.isArray(response.processes)) {
          data = response.processes;
        } else if (response?.data) {
          if (Array.isArray(response.data)) {
            data = response.data;
          } else if (response.data.records) {
            data = response.data.records;
          } else if (response.data.items) {
            data = response.data.items;
          } else if (response.data.processes) {
            data = response.data.processes;
          }
        }

        if (!data || data.length === 0) {
          setError(`No ${dataSource.replace('_', ' ')} records found in database`);
          setRecords([]);
        } else {
          const mappedRecords = data.map(mapFunction);
          setRecords(mappedRecords);
          setError(null);
        }

        setLastFetchedSource(sourceKey);
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        console.error(
          `[DatabaseRecordPicker] Failed to fetch ${dataSource} records:`,
          err,
        );
        console.error(`[DatabaseRecordPicker] Error details:`, {
          name: err instanceof Error ? err.name : 'Unknown',
          message: errorMessage,
          endpoint,
        });
        setError(
          `Failed to load ${dataSource.replace('_', ' ')} records: ${errorMessage}`,
        );
        setRecords([]);
      } finally {
        setIsLoading(false);
      }
    };

    const sourceKey = `${dataSource}:${associatedProcessId || 'none'}`;
    if (
      dataSource &&
      typeof dataSource === 'string' &&
      dataSource.length > 0 &&
      sourceKey !== lastFetchedSource
    ) {
      fetchRecords();
    }
  }, [dataSource, associatedProcessId, lastFetchedSource]);

  useEffect(() => {
    if (value && records.length > 0) {
      const found = records.find((r) => r.id === value);
      setSelectedRecord(found || null);
    } else {
      setSelectedRecord(null);
    }
  }, [value, records]);

  const filteredRecords = records.filter((record) =>
    record.displayLabel.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(newOpen) => {
          setOpen(newOpen);
          if (!newOpen) {
            setSearch('');
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="w-full justify-between"
            onClick={() => {}}
          >
            {selectedRecord ? selectedRecord.displayLabel : placeholder}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[400px] p-0">
          <Command>
            <CommandInput
              placeholder={`Search ${dataSource} records...`}
              value={search}
              onValueChange={setSearch}
            />
            <CommandList>
              {isLoading ? (
                <ListSkeleton rows={3} label="Loading…" className="px-3" />
              ) : error ? (
                <div className="flex flex-col items-center justify-center py-6 px-4 text-center gap-3">
                  <div className="p-3 rounded-full bg-muted">
                    <svg
                      className="h-8 w-8 text-muted-foreground"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"
                      />
                    </svg>
                  </div>
                  <div>
                    <p className="text-sm font-medium mb-1">
                      No {dataSource.replace('_', ' ')} records yet
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Add records to use this data source in your calculator
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 w-full pt-2">
                    {dataSource === 'mhr' && (
                      <Button
                        variant="default"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          window.open('/hr-rates', '_blank');
                          handleClose();
                        }}
                      >
                        Add MHR Records
                      </Button>
                    )}
                    {dataSource === 'lhr' && (
                      <Button
                        variant="default"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          window.open('/hr-rates', '_blank');
                          handleClose();
                        }}
                      >
                        Add LHR Records
                      </Button>
                    )}
                    {dataSource === 'processes' && currentProcess && (
                      <Button
                        variant="default"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          setShowReferenceTableEditor(true);
                          handleClose();
                        }}
                      >
                        Create Reference Tables for {currentProcess.processName}
                      </Button>
                    )}
                    {dataSource === 'processes' && !currentProcess && (
                      <Button
                        variant="default"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          window.open('/process', '_blank');
                          handleClose();
                        }}
                      >
                        Add Process Records
                      </Button>
                    )}
                    {dataSource === 'raw_materials' && (
                      <Button
                        variant="default"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          window.open('/raw-materials', '_blank');
                          handleClose();
                        }}
                      >
                        Add Raw Material Records
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full"
                      onClick={() => handleClose()}
                    >
                      Continue Without Selection
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <CommandEmpty>No records found.</CommandEmpty>
                  <CommandGroup>
                    {filteredRecords.map((record) => (
                      <CommandItem
                        key={record.id}
                        value={record.displayLabel.toLowerCase()}
                        onSelect={() => {
                          const isSelected = value === record.id;

                          try {
                            if (isSelected) {
                              onSelect(null);
                            } else {
                              onSelect(record);
                            }
                          } catch (err) {
                            console.error(
                              '[DatabaseRecordPicker] Error in onSelect:',
                              err,
                            );
                          }

                          handleClose();
                        }}
                      >
                        <Check
                          className={cn(
                            'mr-2 h-4 w-4',
                            value === record.id ? 'opacity-100' : 'opacity-0',
                          )}
                        />
                        <div className="flex-1">
                          <div className="font-medium">{record.displayLabel}</div>
                          {record.metadata && (
                            <div className="text-xs text-muted-foreground">
                              {Object.entries(record.metadata)
                                .slice(0, 2)
                                .map(([key, val]) => `${key}: ${val}`)
                                .join(' | ')}
                            </div>
                          )}
                        </div>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {showReferenceTableEditor && currentProcess && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card rounded-lg max-w-4xl w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold">
                  Reference Tables for {currentProcess.processName}
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowReferenceTableEditor(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <InlineReferenceTableEditor
                processId={currentProcess.id}
                processName={currentProcess.processName}
                tables={[]}
                onTablesChange={() => {}}
                onSave={async (tables) => {
                  try {
                    const { apiClient } = await import('@/lib/api/client');

                    for (const table of tables) {
                      const tableResponse = await apiClient.post(
                        `/processes/${currentProcess.id}/reference-tables`,
                        {
                          tableName: table.table_name,
                          tableDescription: table.table_description,
                          columnDefinitions: table.column_definitions,
                          isEditable: true,
                          displayOrder: 0,
                        },
                      );

                      if (table.rows && table.rows.length > 0) {
                        for (let i = 0; i < table.rows.length; i++) {
                          await apiClient.post(
                            `/processes/reference-tables/${tableResponse.id}/rows`,
                            {
                              rowData: table.rows[i],
                              rowOrder: i,
                            },
                          );
                        }
                      }
                    }

                    setShowReferenceTableEditor(false);
                    setLastFetchedSource(null);
                  } catch (error) {
                    console.error('Failed to save reference tables:', error);
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
