'use client';

import React, { useState, useMemo, useCallback } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle,
  Award,
  Factory,
  FileText,
  Package,
  Search,
  Users,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useBOMs } from '@/lib/api/hooks/useBOM';
import { useBOMItems } from '@/lib/api/hooks/useBOMItems';
import { useRfqTrackingRecords } from '@/lib/api/hooks/useRfqTracking';
import { useSupplierEvaluations } from '@/lib/api/hooks/useSupplierEvaluation';
import { useCreateSupplierNomination } from '@/lib/api/hooks/useSupplierNominations';
import { useVendors } from '@/lib/api/hooks/useVendors';
import {
  NominationType,
  type CreateSupplierNominationData,
} from '@/lib/api/supplier-nominations';

interface CreateNominationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  evaluationGroupId?: string;
  onSuccess?: (nominationId: string) => void;
}

export function CreateNominationDialog({
  open,
  onOpenChange,
  projectId,
  evaluationGroupId,
  onSuccess,
}: CreateNominationDialogProps) {
  const [nominationName, setNominationName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedVendorIds, setSelectedVendorIds] = useState<string[]>([]);
  const [selectedBomId, setSelectedBomId] = useState<string>('');
  const [showBomParts, setShowBomParts] = useState(false);
  const [selectedBomPartIds, setSelectedBomPartIds] = useState<string[]>([]);
  const [bomPartsSearchTerm, setBomPartsSearchTerm] = useState('');
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const createNominationMutation = useCreateSupplierNomination();

  const { data: vendorsResponse } = useVendors({ status: 'active', limit: 1000 });
  const { data: rfqTrackingRecords = [] } = useRfqTrackingRecords(projectId);
  const { data: supplierEvaluations = [] } = useSupplierEvaluations({ projectId });
  const { data: bomsData } = useBOMs({ projectId });
  const { data: bomItemsData } = useBOMItems(selectedBomId);

  const boms = bomsData?.boms || [];
  const bomItems = bomItemsData?.items || [];

  const filteredBomItems = useMemo(() => {
    if (!bomPartsSearchTerm) return bomItems;

    return bomItems.filter(
      (item) =>
        item.name?.toLowerCase().includes(bomPartsSearchTerm.toLowerCase()) ||
        item.partNumber?.toLowerCase().includes(bomPartsSearchTerm.toLowerCase()) ||
        item.material?.toLowerCase().includes(bomPartsSearchTerm.toLowerCase()),
    );
  }, [bomItems, bomPartsSearchTerm]);

  const vendors = vendorsResponse?.vendors || [];

  const bomPartVendorMap = useMemo(() => {
    const partVendorMap = new Map<
      string,
      Array<{
        vendorId: string;
        vendorName: string;
        vendorEmail?: string;
        responded: boolean;
        quoteAmount?: number;
        leadTimeDays?: number;
        rfqCount: number;
      }>
    >();

    if (
      !rfqTrackingRecords ||
      rfqTrackingRecords.length === 0 ||
      !bomItems ||
      bomItems.length === 0
    ) {
      return partVendorMap;
    }

    rfqTrackingRecords.forEach((rfq) => {
      if (
        !rfq.parts ||
        !Array.isArray(rfq.parts) ||
        !rfq.vendors ||
        !Array.isArray(rfq.vendors)
      ) {
        return;
      }

      rfq.parts.forEach((part) => {
        if (!part.partNumber && !part.description) {
          return;
        }

        const matchingBomItems = bomItems.filter((bomItem) => {
          if (!bomItem.partNumber && !bomItem.name) {
            return false;
          }

          return (
            (bomItem.partNumber &&
              part.partNumber &&
              bomItem.partNumber === part.partNumber) ||
            (bomItem.name &&
              part.description &&
              (bomItem.name.toLowerCase().includes(part.description.toLowerCase()) ||
                part.description.toLowerCase().includes(bomItem.name.toLowerCase())))
          );
        });

        matchingBomItems.forEach((matchingBomItem) => {
          const existingVendors = partVendorMap.get(matchingBomItem.id) || [];

          rfq.vendors.forEach((vendor) => {
            if (!vendor.id || !vendor.name) {
              return;
            }

            const existingVendorIndex = existingVendors.findIndex(
              (v) => v.vendorId === vendor.id,
            );

            if (existingVendorIndex >= 0) {
              const existing = existingVendors[existingVendorIndex];
              if (existing) {
                existing.rfqCount++;
                if (vendor.responded && vendor.quoteAmount) {
                  existing.responded = true;
                  existing.quoteAmount = vendor.quoteAmount;
                  if (vendor.leadTimeDays !== undefined) {
                    existing.leadTimeDays = vendor.leadTimeDays;
                  }
                }
              }
            } else {
              existingVendors.push({
                vendorId: vendor.id,
                vendorName: vendor.name,
                responded: vendor.responded,
                rfqCount: 1,
                ...(vendor.email !== undefined && { vendorEmail: vendor.email }),
                ...(vendor.quoteAmount !== undefined && {
                  quoteAmount: vendor.quoteAmount,
                }),
                ...(vendor.leadTimeDays !== undefined && {
                  leadTimeDays: vendor.leadTimeDays,
                }),
              });
            }
          });

          partVendorMap.set(matchingBomItem.id, existingVendors);
        });
      });
    });

    return partVendorMap;
  }, [rfqTrackingRecords, bomItems]);

  const approvedVendors = useMemo(() => {
    if (selectedBomPartIds.length > 0) {
      const bomPartVendors = new Map<string, any>();

      selectedBomPartIds.forEach((partId) => {
        const partVendors = bomPartVendorMap.get(partId) || [];
        partVendors.forEach((vendor) => {
          if (!bomPartVendors.has(vendor.vendorId)) {
            const fullVendor = vendors.find((v) => v.id === vendor.vendorId);
            if (fullVendor) {
              bomPartVendors.set(vendor.vendorId, {
                ...fullVendor,
                rfqData: vendor,
              });
            }
          }
        });
      });

      return Array.from(bomPartVendors.values());
    }

    const approvedVendorIds = new Set<string>();

    supplierEvaluations.forEach((evaluation) => {
      if (
        evaluation?.status === 'completed' ||
        evaluation?.status === 'approved' ||
        evaluation?.recommendationStatus === 'recommended'
      ) {
        if (evaluation.vendorId) {
          approvedVendorIds.add(evaluation.vendorId);
        }
      }
    });

    rfqTrackingRecords.forEach((record) => {
      if (record?.vendors && Array.isArray(record.vendors)) {
        record.vendors.forEach((vendor) => {
          if (vendor?.id) {
            approvedVendorIds.add(vendor.id);
          }
        });
      }
    });

    return vendors.filter((vendor) => vendor?.id && approvedVendorIds.has(vendor.id));
  }, [
    vendors,
    supplierEvaluations,
    rfqTrackingRecords,
    selectedBomPartIds,
    bomPartVendorMap,
    bomItems,
  ]);

  const vendorStats = useMemo(() => {
    const stats = new Map();

    if (selectedBomPartIds.length > 0) {
      selectedBomPartIds.forEach((partId) => {
        const partVendors = bomPartVendorMap.get(partId) || [];
        partVendors.forEach((vendor) => {
          const existing = stats.get(vendor.vendorId) || {
            responseCount: 0,
            totalQuotes: 0,
          };
          if (vendor.responded && vendor.quoteAmount) {
            existing.responseCount++;
            existing.totalQuotes += vendor.quoteAmount;
            existing.avgQuote = existing.totalQuotes / existing.responseCount;
          }
          existing.rfqCount = (existing.rfqCount || 0) + vendor.rfqCount;
          stats.set(vendor.vendorId, existing);
        });
      });
    } else {
      rfqTrackingRecords.forEach((record) => {
        if (record?.vendors && Array.isArray(record.vendors)) {
          record.vendors.forEach((vendor) => {
            if (vendor?.responded && vendor?.quoteAmount && vendor?.id) {
              const existing = stats.get(vendor.id) || {
                responseCount: 0,
                totalQuotes: 0,
              };
              existing.responseCount++;
              existing.totalQuotes += vendor.quoteAmount;
              existing.avgQuote = existing.totalQuotes / existing.responseCount;
              stats.set(vendor.id, existing);
            }
          });
        }
      });
    }

    return stats;
  }, [rfqTrackingRecords, selectedBomPartIds, bomPartVendorMap]);

  React.useEffect(() => {
    if (!open) {
      setNominationName('');
      setDescription('');
      setSelectedVendorIds([]);
      setSelectedBomId('');
      setShowBomParts(false);
      setSelectedBomPartIds([]);
      setBomPartsSearchTerm('');
      setStep(1);
    }
  }, [open]);

  React.useEffect(() => {
    setSelectedBomPartIds([]);
    setBomPartsSearchTerm('');
    if (selectedBomId) {
      setShowBomParts(true);
    }
  }, [selectedBomId]);

  const handleVendorToggle = useCallback((vendorId: string) => {
    setSelectedVendorIds((prev) => {
      if (prev.includes(vendorId)) {
        return prev.filter((id) => id !== vendorId);
      } else {
        if (prev.length >= 4) {
          toast.error('Maximum 4 vendors allowed per nomination');
          return prev;
        }
        return [...prev, vendorId];
      }
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    const allVendorIds = approvedVendors.map((v) => v.id).filter(Boolean);
    setSelectedVendorIds((prev) => {
      if (prev.length === Math.min(allVendorIds.length, 4)) {
        return [];
      } else {
        const limitedVendorIds = allVendorIds.slice(0, 4);
        if (allVendorIds.length > 4) {
          toast.info('Selected first 4 vendors (maximum limit)');
        }
        return limitedVendorIds;
      }
    });
  }, [approvedVendors]);

  const handleBomPartToggle = useCallback((bomPartId: string) => {
    setSelectedBomPartIds((prev) => {
      if (prev.includes(bomPartId)) {
        return prev.filter((id) => id !== bomPartId);
      } else {
        return [...prev, bomPartId];
      }
    });
  }, []);

  const handleSelectAllBomParts = useCallback(() => {
    const allFilteredBomPartIds = filteredBomItems.map((item) => item.id);
    setSelectedBomPartIds((prev) => {
      const allFilteredSelected = allFilteredBomPartIds.every((id) => prev.includes(id));

      if (allFilteredSelected) {
        return prev.filter((id) => !allFilteredBomPartIds.includes(id));
      } else {
        const newSelection = [...prev];
        allFilteredBomPartIds.forEach((id) => {
          if (!newSelection.includes(id)) {
            newSelection.push(id);
          }
        });
        return newSelection;
      }
    });
  }, [filteredBomItems]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!nominationName.trim()) {
      toast.error('Please enter a nomination name');
      return;
    }

    if (selectedVendorIds.length === 0) {
      toast.error('Please select at least one vendor');
      return;
    }

    const selectedBomItems =
      selectedBomPartIds.length > 0
        ? bomItems.filter((item) => selectedBomPartIds.includes(item.id))
        : [];

    const formData: CreateSupplierNominationData = {
      nominationName: nominationName.trim(),
      description: description.trim(),
      nominationType: NominationType.MANUFACTURER,
      projectId,
      ...(evaluationGroupId !== undefined && { evaluationGroupId }),
      vendorIds: selectedVendorIds,
      ...(selectedBomItems.length > 0 && {
        bomParts: selectedBomItems.map((item) => ({
          bomItemId: item.id,
          bomItemName: item.name,
          quantity: item.quantity,
          vendorIds: selectedVendorIds,
          ...(item.partNumber !== undefined && { partNumber: item.partNumber }),
          ...(item.material !== undefined && { material: item.material }),
        })),
      }),
    };

    try {
      const result = await createNominationMutation.mutateAsync(formData);

      if (result?.id) {
        onSuccess?.(result.id);
      }
      onOpenChange(false);
      const successMessage =
        selectedBomItems.length > 0
          ? `Supplier nomination created with ${selectedBomItems.length} BOM parts and ${selectedVendorIds.length} vendors`
          : 'Supplier nomination created successfully';
      toast.success(successMessage);
    } catch (error: any) {
      const errorMessage =
        error?.message ||
        error?.response?.data?.error?.message ||
        error?.response?.data?.message ||
        'Failed to create nomination';
      toast.error(errorMessage);
    }
  };

  const getVendorTypeIcon = (vendorType?: string) => {
    switch (vendorType?.toLowerCase()) {
      case 'oem':
        return <Award className="h-4 w-4 text-primary" />;
      case 'manufacturer':
        return <Factory className="h-4 w-4 text-success" />;
      default:
        return <Building2 className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const steps = [
    { id: 1 as const, label: 'Details', icon: FileText },
    { id: 2 as const, label: 'Parts', icon: Package },
    { id: 3 as const, label: 'Vendors', icon: Users },
  ];
  const canLeaveDetails = nominationName.trim().length > 0;
  const goNext = () => {
    if (step === 1 && !canLeaveDetails) {
      toast.error('Please enter a nomination name');
      return;
    }
    setStep((prev) => (prev < 3 ? ((prev + 1) as 1 | 2 | 3) : prev));
  };
  const goBack = () => setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3) : prev));
  const allFilteredPartsSelected = filteredBomItems.every((item) =>
    selectedBomPartIds.includes(item.id),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-2rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="space-y-1 border-b border-border px-6 pb-4 pt-6 text-left">
          <DialogTitle className="text-xl">Create Supplier Nomination</DialogTitle>
          <DialogDescription>
            Create a new supplier nomination from approved RFQ vendors for evaluation and
            scoring.
          </DialogDescription>
        </DialogHeader>

        <nav
          aria-label="Nomination steps"
          className="border-b border-border bg-muted/40 px-6 py-3"
        >
          <ol className="flex items-center gap-2">
            {steps.map((s, i) => {
              const isActive = step === s.id;
              const isDone = step > s.id;
              const reachable = s.id === 1 || canLeaveDetails;
              return (
                <li key={s.id} className="flex flex-1 items-center gap-2 last:flex-none">
                  <button
                    type="button"
                    onClick={() => reachable && setStep(s.id)}
                    disabled={!reachable}
                    aria-current={isActive ? 'step' : undefined}
                    className={`flex items-center gap-2 rounded-md px-1.5 py-1 text-sm transition-colors disabled:cursor-not-allowed ${
                      isActive
                        ? 'font-semibold text-foreground'
                        : isDone
                          ? 'text-foreground'
                          : 'text-muted-foreground'
                    } ${reachable ? 'hover:bg-accent' : ''}`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                        isActive
                          ? 'border-primary bg-primary text-primary-foreground'
                          : isDone
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground'
                      }`}
                    >
                      {isDone ? <Check className="h-3.5 w-3.5" /> : s.id}
                    </span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </button>
                  {i < steps.length - 1 && (
                    <span
                      className={`h-px flex-1 ${isDone ? 'bg-primary' : 'bg-border'}`}
                      aria-hidden="true"
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        <form
          onSubmit={(e) => {
            if (step < 3) {
              e.preventDefault();
              goNext();
              return;
            }
            void handleSubmit(e);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
            {step === 1 && (
              <div className="space-y-5">
                <div>
                  <label
                    htmlFor="nomination-name"
                    className="mb-2 block text-sm font-medium text-foreground"
                  >
                    Nomination Name <span className="text-destructive">*</span>
                  </label>
                  <Input
                    id="nomination-name"
                    value={nominationName}
                    onChange={(e) => setNominationName(e.target.value)}
                    placeholder="e.g., Steering Knuckle - Forging Supplier Nomination"
                    className="h-11"
                    required
                    maxLength={255}
                    autoFocus
                  />
                </div>

                <div>
                  <label
                    htmlFor="nomination-description"
                    className="mb-2 block text-sm font-medium text-foreground"
                  >
                    Description
                  </label>
                  <Textarea
                    id="nomination-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Scope: commodity / process, annual volume, SOP date, sourcing reason (new part, second source, cost-down)..."
                    rows={4}
                    maxLength={1000}
                  />
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="nomination-bom"
                    className="block text-sm font-medium text-foreground"
                  >
                    Parts to Nominate{' '}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Pick a BOM and the parts this nomination covers. Only vendors who were
                    sent an RFQ for those parts are listed.
                  </p>
                </div>

                {boms.length > 0 ? (
                  <div className="space-y-3">
                    <select
                      id="nomination-bom"
                      value={selectedBomId}
                      onChange={(e) => setSelectedBomId(e.target.value)}
                      className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">Select a BOM (optional)</option>
                      {boms.map((bom) => (
                        <option key={bom.id} value={bom.id}>
                          {bom.description
                            ? `${bom.name} - ${bom.description}`
                            : bom.name}
                        </option>
                      ))}
                    </select>

                    {selectedBomId && showBomParts && (
                      <div className="overflow-hidden rounded-lg border border-border">
                        <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <Package className="h-4 w-4 text-primary" />
                            <h4 className="text-sm font-medium text-foreground">
                              BOM Parts ({bomItems.length})
                            </h4>
                          </div>
                          {filteredBomItems.length > 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={handleSelectAllBomParts}
                              className="h-7 text-xs text-primary hover:text-primary"
                            >
                              {allFilteredPartsSelected ? 'Deselect All' : 'Select All'}
                            </Button>
                          )}
                        </div>

                        {bomItems.length > 0 && (
                          <div className="relative border-b border-border">
                            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              placeholder="Search BOM parts..."
                              value={bomPartsSearchTerm}
                              onChange={(e) => setBomPartsSearchTerm(e.target.value)}
                              className="h-10 rounded-none border-0 pl-10 text-sm shadow-none focus-visible:ring-0"
                            />
                          </div>
                        )}

                        {bomItems.length === 0 ? (
                          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                            No parts found in this BOM
                          </p>
                        ) : filteredBomItems.length === 0 ? (
                          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                            No parts match your search criteria
                          </p>
                        ) : (
                          <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                            {filteredBomItems.map((item) => {
                              const isSelected = selectedBomPartIds.includes(item.id);
                              return (
                                <li key={item.id}>
                                  <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => handleBomPartToggle(item.id)}
                                    className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${
                                      isSelected ? 'bg-primary/5' : 'hover:bg-muted/50'
                                    }`}
                                  >
                                    <span
                                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                        isSelected
                                          ? 'border-primary bg-primary text-primary-foreground'
                                          : 'border-input bg-background'
                                      }`}
                                    >
                                      {isSelected && <Check className="h-3 w-3" />}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate text-sm font-medium text-foreground">
                                        {item.name}
                                      </span>
                                      <span className="mt-0.5 block text-xs text-muted-foreground">
                                        Part:{' '}
                                        <span className="font-mono">
                                          {item.partNumber || '—'}
                                        </span>{' '}
                                        | Qty: {item.quantity} {item.unit || ''} |
                                        Material: {item.material || '—'}
                                      </span>
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {selectedBomPartIds.length > 0 && (
                          <div className="border-t border-border bg-primary/5 px-4 py-2 text-xs font-medium text-primary">
                            {selectedBomPartIds.length} part(s) selected for nomination
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                    No BOMs available for this project
                  </div>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-semibold text-foreground">
                    {selectedBomPartIds.length > 0
                      ? `Select Vendors for BOM Parts (${approvedVendors.length} available with RFQs)`
                      : `Select Approved Vendors (${approvedVendors.length} available)`}
                  </h3>
                  {approvedVendors.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleSelectAll}
                    >
                      {selectedVendorIds.length === approvedVendors.length
                        ? 'Deselect All'
                        : 'Select All'}
                    </Button>
                  )}
                </div>

                {approvedVendors.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border px-6 py-8 text-center">
                    <div className="mb-2 text-sm font-medium text-foreground">
                      {selectedBomPartIds.length > 0
                        ? `No vendors found with RFQs for ${selectedBomPartIds.length} selected BOM parts`
                        : 'No approved vendors found'}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {selectedBomPartIds.length > 0
                        ? `Check: 1) RFQs sent for selected parts, 2) Part numbers match in RFQ tracking, 3) Try different BOM parts`
                        : 'Complete RFQ evaluations first to nominate vendors'}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {approvedVendors.map((vendor) => {
                      if (!vendor?.id) return null;

                      const stats = vendorStats.get(vendor.id);
                      const isSelected = selectedVendorIds.includes(vendor.id);
                      const isDisabled = !isSelected && selectedVendorIds.length >= 4;

                      return (
                        <button
                          type="button"
                          key={vendor.id}
                          aria-pressed={isSelected}
                          disabled={isDisabled}
                          onClick={() => !isDisabled && handleVendorToggle(vendor.id)}
                          className={`rounded-lg border p-4 text-left transition-colors ${
                            isDisabled
                              ? 'cursor-not-allowed border-border opacity-50'
                              : isSelected
                                ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                : 'border-border hover:border-foreground/30 hover:bg-muted/40'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <span
                              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                isSelected
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-background'
                              }`}
                            >
                              {isSelected && <Check className="h-3 w-3" />}
                            </span>
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="flex items-center gap-2">
                                {getVendorTypeIcon(vendor.vendorType)}
                                <h4 className="truncate text-sm font-medium text-foreground">
                                  {vendor.name || 'Unknown Vendor'}
                                </h4>
                                {isSelected && (
                                  <CheckCircle className="ml-auto h-4 w-4 shrink-0 text-primary" />
                                )}
                              </div>

                              {(stats || vendor.rfqData) && (
                                <div className="flex flex-wrap gap-1.5">
                                  {stats && (
                                    <Badge variant="secondary" className="text-xs">
                                      {stats.responseCount || 0} RFQ responses
                                      {stats.rfqCount && ` (${stats.rfqCount} RFQs)`}
                                    </Badge>
                                  )}
                                  {vendor.rfqData && (
                                    <Badge
                                      variant="outline"
                                      className="border-primary/40 text-xs text-primary"
                                    >
                                      BOM Part RFQ
                                    </Badge>
                                  )}
                                </div>
                              )}

                              {vendor.process &&
                                Array.isArray(vendor.process) &&
                                vendor.process.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {vendor.process
                                      .slice(0, 3)
                                      .map((process: string, idx: number) => (
                                        <Badge
                                          key={idx}
                                          variant="outline"
                                          className="border-border text-xs font-normal text-muted-foreground"
                                        >
                                          {process}
                                        </Badge>
                                      ))}
                                    {vendor.process.length > 3 && (
                                      <Badge
                                        variant="outline"
                                        className="border-border text-xs font-normal text-muted-foreground"
                                      >
                                        +{vendor.process.length - 3} more
                                      </Badge>
                                    )}
                                  </div>
                                )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-3 border-t border-border bg-muted/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-muted-foreground" aria-live="polite">
              {step === 3 ? (
                selectedVendorIds.length > 0 ? (
                  <span className="text-primary">
                    <strong>{selectedVendorIds.length} of 4</strong> vendor(s) selected
                    for nomination
                    {selectedVendorIds.length === 4 && (
                      <span className="ml-2 text-warning">(Maximum reached)</span>
                    )}
                  </span>
                ) : (
                  <span>Step 3 of 3</span>
                )
              ) : (
                <span>
                  Step {step} of 3
                  {selectedBomPartIds.length > 0 &&
                    ` · ${selectedBomPartIds.length} part(s) selected for nomination`}
                </span>
              )}
            </div>
            <div className="flex justify-end gap-2">
              {step === 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  disabled={createNominationMutation.isPending}
                >
                  Cancel
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={goBack}
                  disabled={createNominationMutation.isPending}
                >
                  <ArrowLeft className="mr-1.5 h-4 w-4" />
                  Back
                </Button>
              )}
              {step < 3 ? (
                <Button
                  type="button"
                  onClick={goNext}
                  disabled={step === 1 && !canLeaveDetails}
                  className="bg-foreground text-background hover:bg-foreground/90"
                >
                  Next
                  <ArrowRight className="ml-1.5 h-4 w-4" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  disabled={
                    createNominationMutation.isPending ||
                    selectedVendorIds.length === 0 ||
                    !nominationName.trim()
                  }
                  className="bg-foreground text-background hover:bg-foreground/90 disabled:opacity-50"
                >
                  {createNominationMutation.isPending
                    ? 'Creating...'
                    : 'Create Nomination'}
                </Button>
              )}
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
