'use client';

import Link from 'next/link';
import { useState, useEffect } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Shield,
  Eye,
  Layers,
  FileText,
  CheckCircle,
  Clock,
  Package,
  ArrowLeft,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { bomApi, type BOM, type BOMItem } from '@/lib/api/bom';
import { apiClient } from '@/lib/api/client';
import { useProductionLots } from '@/lib/api/hooks/useProductionPlanning';
import { useCreateQualityInspection } from '@/lib/api/hooks/useQualityControl';

interface CreateQCInspectionDialogProps {
  projectId: string;
  onInspectionCreated?: (inspection: any) => void;
}

interface InspectionChecklistItem {
  id: string;
  category:
    'dimensional' | 'visual' | 'functional' | 'material' | 'surface' | 'performance';
  requirement: string;
  specification: string;
  measurementType: 'pass_fail' | 'measurement' | 'visual' | 'document';
  criticalLevel: 'critical' | 'major' | 'minor';
  inspectionMethod: string;
  acceptanceCriteria: string;
  tools?: string[];
  standardReference?: string;
}

export default function CreateQCInspectionDialog({
  projectId,
  onInspectionCreated,
}: CreateQCInspectionDialogProps) {
  const [open, setOpen] = useState(false);
  const [inspectionName, setInspectionName] = useState('');
  const [inspectionDescription, setInspectionDescription] = useState('');
  const [inspectionType, setInspectionType] = useState('first-article');
  const [inspector, setInspector] = useState('');
  const [plannedDate, setPlannedDate] = useState('');
  const [selectedBOM, setSelectedBOM] = useState<BOM | null>(null);
  const [selectedLot, setSelectedLot] = useState<string>('');
  const [bomItems, setBomItems] = useState<BOMItem[]>([]);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [selectedStandards, setSelectedStandards] = useState<string[]>([]);
  const [customChecklists, setCustomChecklists] = useState<InspectionChecklistItem[]>([]);
  const {
    data: productionLots = [],
    isLoading: loadingLots,
    error: lotsError,
  } = useProductionLots({ projectId });
  const createInspectionMutation = useCreateQualityInspection();

  const filteredProductionLots = productionLots || [];

  useEffect(() => {
    const loadBOMs = async () => {
      if (!projectId) return;
      try {
        await bomApi.getAll({ projectId });
      } catch (error: any) {
        toast.error(
          'Failed to load available BOMs. Please refresh the page and try again.',
        );
      }
    };
    loadBOMs();
  }, [projectId]);

  const loadBOMItemsForLot = async (lotId: string, bomIdFromLot?: string) => {
    try {
      const items = await apiClient.get<any[]>(`/production-lots/${lotId}/bom-items`);
      const loadedItems = items || [];
      setBomItems(loadedItems);
      const allIds = loadedItems.map((item) => item.id);
      setSelectedItems(allIds);
      if (loadedItems.length > 0) {
        setCustomChecklists(generateStandardChecklist(loadedItems, selectedStandards));
      } else {
        setCustomChecklists([]);
      }

      if (bomIdFromLot) {
        try {
          const bomData = await bomApi.getById(bomIdFromLot);
          if (bomData) {
            setSelectedBOM(bomData);
            return;
          }
        } catch (e) {}
      }

      try {
        const lotDetails = await apiClient.get<any>(`/production-lots/${lotId}`);
        const resolvedBomId =
          lotDetails?.bom?.id ||
          lotDetails?.bomId ||
          lotDetails?.bom_id ||
          bomIdFromLot ||
          lotId;
        if (lotDetails?.bom) {
          setSelectedBOM({
            id: resolvedBomId,
            name: lotDetails.bom.name || 'Assigned BOM',
          } as BOM);
        } else if (lotDetails?.bomName || lotDetails?.bom_name) {
          setSelectedBOM({
            id: resolvedBomId,
            name: lotDetails.bomName || lotDetails.bom_name,
          } as BOM);
        } else {
          setSelectedBOM({
            id: resolvedBomId,
            name: `Production Lot BOM (${lotDetails?.lotNumber || 'Lot'})`,
          } as BOM);
        }
      } catch (err) {
        setSelectedBOM({
          id: bomIdFromLot || lotId,
          name: 'Production Lot BOM',
        } as BOM);
      }
    } catch (error: any) {
      toast.error(
        'Failed to load BOM items for the selected lot. Please try selecting a different lot.',
      );
    }
  };

  const generateStandardChecklist = (
    items: BOMItem[],
    standards: string[],
  ): InspectionChecklistItem[] => {
    const checklist: InspectionChecklistItem[] = [];

    items.forEach((item, index) => {
      checklist.push({
        id: `inspection-${item.id}-${index}`,
        category: 'dimensional',
        requirement: `Quality Inspection - ${item.partNumber || (item as any).name}`,
        specification: `Inspection of ${item.description || (item as any).name} per drawing requirements`,
        measurementType: 'measurement',
        criticalLevel: 'major',
        inspectionMethod: 'As Required',
        acceptanceCriteria: 'Per Drawing Specification',
        tools: ['As Required'],
        standardReference: standards.join(', ') || 'Per Engineering Drawing',
      });
    });

    return checklist;
  };

  const handleItemSelection = (itemId: string, checked: boolean) => {
    const newSelectedItems = checked
      ? [...selectedItems, itemId]
      : selectedItems.filter((id) => id !== itemId);

    setSelectedItems(newSelectedItems);

    if (newSelectedItems.length > 0) {
      const selectedBOMItems = bomItems.filter((item) =>
        newSelectedItems.includes(item.id),
      );
      const generatedChecklist = generateStandardChecklist(
        selectedBOMItems,
        selectedStandards,
      );
      setCustomChecklists(generatedChecklist);
    } else {
      setCustomChecklists([]);
    }
  };

  const handleCreateInspection = async () => {
    if (!inspectionName.trim()) {
      toast.error(
        'Inspection name is required. Please enter a descriptive name for your quality inspection.',
      );
      return;
    }

    if (!selectedLot) {
      toast.error(
        'Please select a production lot for inspection. Choose from the available production lots.',
      );
      return;
    }

    const activeBom =
      selectedBOM ||
      ({ id: selectedLot || 'general-bom', name: 'Production Lot BOM' } as BOM);

    let activeItems = selectedItems;
    if (activeItems.length === 0 && bomItems.length > 0) {
      activeItems = bomItems.map((i) => i.id);
    } else if (activeItems.length === 0) {
      activeItems = [activeBom.id || selectedLot];
    }

    let activeChecklists = customChecklists;
    if (!activeChecklists || activeChecklists.length === 0) {
      if (bomItems.length > 0) {
        activeChecklists = generateStandardChecklist(bomItems, selectedStandards);
      } else {
        activeChecklists = [
          {
            id: `checklist-item-gen-${Date.now()}`,
            category: 'visual',
            requirement: `Quality Inspection - ${inspectionName}`,
            specification:
              'General review of production lot against drawing specifications and quality standards',
            measurementType: 'visual',
            criticalLevel: 'major',
            inspectionMethod: 'Visual Inspection',
            acceptanceCriteria: 'No visible defects or non-conformities',
            tools: ['Visual Check'],
            standardReference:
              selectedStandards.join(', ') || 'Standard Quality Protocol',
          },
        ];
      }
    }

    try {
      const lotId = selectedLot || undefined;
      const apiPayload = {
        name: inspectionName,
        ...(inspectionDescription ? { description: inspectionDescription } : {}),
        type: inspectionType,
        projectId: projectId,
        project_id: projectId,
        bomId: activeBom.id,
        ...(lotId !== undefined ? { lotId } : {}),
        ...(inspector ? { inspector } : {}),
        plannedDate: plannedDate || undefined,
        selectedItems: activeItems,
        qualityStandards: selectedStandards,
        checklist: activeChecklists.map((item, idx) => ({
          ...item,
          id: item.id || `checklist-item-${idx + 1}-${Date.now()}`,
        })),
      };

      const newInspection = await createInspectionMutation.mutateAsync(apiPayload);

      if (onInspectionCreated) {
        onInspectionCreated(newInspection);
      }

      toast.success('Quality inspection created successfully! Opening report dialog...');

      setInspectionName('');
      setInspectionDescription('');
      setSelectedBOM(null);
      setSelectedLot('');
      setBomItems([]);
      setSelectedItems([]);
      setCustomChecklists([]);
      setSelectedStandards([]);
      setInspector('');
      setPlannedDate('');

      setOpen(false);
    } catch (error: any) {
      let errorMessage = 'Failed to create quality inspection. Please try again.';
      if (error?.message) {
        if (error.message.includes('permission')) {
          errorMessage =
            'You do not have permission to create quality inspections. Please contact your administrator.';
        } else if (error.message.includes('network')) {
          errorMessage =
            'Network error occurred while creating inspection. Please check your connection and try again.';
        } else if (error.message.includes('validation')) {
          errorMessage =
            'Invalid inspection data. Please check all required fields and try again.';
        } else if (error.message.includes('duplicate')) {
          errorMessage =
            'An inspection with this name already exists. Please use a different name.';
        } else {
          errorMessage = `Failed to create inspection: ${error.message}`;
        }
      }
      toast.error(errorMessage, { duration: 6000 });
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="flex items-center gap-2 bg-linear-to-r from-muted to-muted hover:from-muted hover:to-muted text-white border-0 shadow-lg hover:shadow-xl transition-all duration-200">
          <Shield className="h-4 w-4" />
          Create QC Inspection
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-[95vw] sm:max-w-4xl lg:max-w-6xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Quality Control
            </Button>
            <DialogTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" />
              Create Quality Control Inspection
            </DialogTitle>
          </div>
          <DialogDescription className="ml-28">
            Create a comprehensive quality control inspection report for production lots
            and BOM items
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5" />
                Quality Inspection Report
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="inspection-name">Inspection Name *</Label>
                <Input
                  id="inspection-name"
                  placeholder="e.g., First Article Inspection - Main Assembly"
                  value={inspectionName}
                  onChange={(e) => setInspectionName(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="inspection-description">Description</Label>
                <Textarea
                  id="inspection-description"
                  placeholder="Brief description of the inspection purpose and scope"
                  value={inspectionDescription}
                  onChange={(e) => setInspectionDescription(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="inspection-type">Inspection Type</Label>
                  <Select value={inspectionType} onValueChange={setInspectionType}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select inspection type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="first-article">
                        First Article Inspection
                      </SelectItem>
                      <SelectItem value="in-process">In-Process Inspection</SelectItem>
                      <SelectItem value="final">Final Inspection</SelectItem>
                      <SelectItem value="receiving">Receiving Inspection</SelectItem>
                      <SelectItem value="audit">Quality Audit</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="inspector">Inspector</Label>
                  <Input
                    id="inspector"
                    placeholder="Inspector name (optional)"
                    value={inspector}
                    onChange={(e) => setInspector(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="planned-date">Planned Date</Label>
                <Input
                  id="planned-date"
                  type="date"
                  value={plannedDate}
                  onChange={(e) => setPlannedDate(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Production Lot Number *</Label>
                  <Select
                    value={selectedLot}
                    onValueChange={(lotId) => {
                      setSelectedLot(lotId);
                      const lot = filteredProductionLots.find((l: any) => l.id === lotId);
                      if (lot) {
                        const bomId = lot.bom?.id || lot.bomId || lot.bom_id;
                        if (lot.bom && lot.bom.name) {
                          setSelectedBOM({ id: lot.bom.id, name: lot.bom.name } as BOM);
                        } else {
                          setSelectedBOM({ id: bomId || lotId, name: 'Loading…' } as BOM);
                        }
                        loadBOMItemsForLot(lotId, bomId);
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select production lot" />
                    </SelectTrigger>
                    <SelectContent>
                      {loadingLots ? (
                        <div className="p-2 text-center text-muted-foreground">
                          Loading lots...
                        </div>
                      ) : lotsError ? (
                        <div className="p-2 text-center text-muted-foreground text-destructive">
                          Error: {lotsError.message}
                        </div>
                      ) : !filteredProductionLots ||
                        filteredProductionLots.length === 0 ? (
                        <div className="p-4 text-center space-y-3">
                          <div className="space-y-1">
                            <p className="text-muted-foreground">
                              No production lots found for this project
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Create production lots in the Production Planning module
                              first to enable quality inspections.
                            </p>
                          </div>
                          <Link
                            href={`/projects/${projectId}/production-planning`}
                            className="inline-flex items-center gap-2 text-xs text-primary hover:text-primary underline"
                            onClick={(e) => {
                              e.stopPropagation();
                              window.open(
                                `/projects/${projectId}/production-planning`,
                                '_blank',
                              );
                            }}
                          >
                            <Package className="h-3 w-3" />
                            Go to Production Planning
                          </Link>
                        </div>
                      ) : (
                        filteredProductionLots.map((lot: any) => (
                          <SelectItem key={lot.id} value={lot.id}>
                            <div className="flex items-center justify-between w-full">
                              <span>{lot.lotNumber}</span>
                              <Badge variant="outline" className="ml-2">
                                {lot.status}
                              </Badge>
                            </div>
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>BOM Name</Label>
                  <Input
                    value={selectedBOM?.name ?? ''}
                    placeholder="Select lot first to see BOM"
                    disabled
                  />
                </div>
              </div>

              {selectedLot && bomItems.length === 0 && (
                <div className="p-4 border rounded-lg text-center text-sm text-muted-foreground">
                  No BOM items found for this production lot. Add items to the lot first
                  in Production Planning.
                </div>
              )}
              {selectedLot && bomItems.length > 0 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Label className="text-base font-semibold">
                      BOM Parts for Quality Inspection ({selectedItems.length} of{' '}
                      {bomItems.length} selected)
                    </Label>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const allIds = bomItems.map((item) => item.id);
                          setSelectedItems(allIds);
                          const generatedChecklist = generateStandardChecklist(
                            bomItems,
                            selectedStandards,
                          );
                          setCustomChecklists(generatedChecklist);
                        }}
                      >
                        Select All
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSelectedItems([]);
                          setCustomChecklists([]);
                        }}
                      >
                        Clear All
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 max-h-80 overflow-y-auto">
                    {bomItems.map((item, index) => (
                      <Card
                        key={item.id}
                        className={`p-4 transition-all ${selectedItems.includes(item.id) ? 'ring-2 ring-primary bg-primary/5' : 'hover:bg-muted/50'}`}
                      >
                        <div className="flex items-start space-x-3">
                          <Checkbox
                            checked={selectedItems.includes(item.id)}
                            onCheckedChange={(checked) =>
                              handleItemSelection(item.id, !!checked)
                            }
                            className="mt-1"
                          />
                          <div className="flex-1 space-y-2">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <Badge variant="secondary" className="text-xs font-mono">
                                  #{index + 1}
                                </Badge>
                                <span className="font-semibold text-sm">
                                  {item.partNumber || (item as any).name}
                                </span>
                                <Badge variant="outline" className="text-xs">
                                  {(item as any).itemType}
                                </Badge>
                              </div>
                              <div className="flex gap-1">
                                {((item as any).file2dPath ||
                                  (item as any).drawingFile ||
                                  (item as any).cadFile2D ||
                                  (item as any).drawing2DFile) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      const filePath =
                                        (item as any).file2dPath ||
                                        (item as any).drawingFile ||
                                        (item as any).cadFile2D ||
                                        (item as any).drawing2DFile;
                                      if (filePath) {
                                        window.open(
                                          `${process.env.NEXT_PUBLIC_API_URL}/files/download?path=${encodeURIComponent(filePath)}`,
                                          '_blank',
                                        );
                                      }
                                    }}
                                    className="h-7 px-2"
                                  >
                                    <Eye className="h-3 w-3 mr-1" />
                                    2D Drawing
                                  </Button>
                                )}
                                {((item as any).file3dPath ||
                                  (item as any).cadFile ||
                                  (item as any).cadFile3D ||
                                  (item as any).model3DFile ||
                                  (item as any).stepFile) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      const filePath =
                                        (item as any).file3dPath ||
                                        (item as any).cadFile ||
                                        (item as any).cadFile3D ||
                                        (item as any).model3DFile ||
                                        (item as any).stepFile;
                                      if (filePath) {
                                        window.open(
                                          `${process.env.NEXT_PUBLIC_API_URL}/files/download?path=${encodeURIComponent(filePath)}`,
                                          '_blank',
                                        );
                                      }
                                    }}
                                    className="h-7 px-2"
                                  >
                                    <Layers className="h-3 w-3 mr-1" />
                                    3D Model
                                  </Button>
                                )}
                              </div>
                            </div>

                            {item.description && (
                              <div className="text-sm text-muted-foreground">
                                {item.description}
                              </div>
                            )}

                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                              <div className="flex items-center gap-1">
                                <span className="font-medium">Qty:</span>
                                <span>
                                  {item.quantity} {item.unitOfMeasure || 'pcs'}
                                </span>
                              </div>
                              {((item as any).materialGrade ||
                                (item as any).material) && (
                                <div className="flex items-center gap-1">
                                  <span className="font-medium">Material:</span>
                                  <span className="truncate">
                                    {(item as any).materialGrade ||
                                      (item as any).material}
                                  </span>
                                </div>
                              )}
                              {item.unitCost && (
                                <div className="flex items-center gap-1">
                                  <span className="font-medium">Cost:</span>
                                  <span>${item.unitCost.toFixed(2)}</span>
                                </div>
                              )}
                              <div className="flex items-center gap-1">
                                <span className="font-medium">Level:</span>
                                <span>{item.level || 0}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button
              onClick={handleCreateInspection}
              disabled={
                createInspectionMutation.isPending || !inspectionName || !selectedLot
              }
              className="flex items-center gap-2"
            >
              {createInspectionMutation.isPending ? (
                <>
                  <Clock className="h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <CheckCircle className="h-4 w-4" />
                  Create Quality Inspection Report
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
