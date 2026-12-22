'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState, useEffect, useRef, useCallback } from 'react';

import { BomCostReportWrapper } from '@/components/features/cost-analysis/BomCostReportWrapper';
import { CostAnalysisEngine } from '@/components/features/cost-analysis/CostAnalysisEngine';
import { BOMSelectionCard } from '@/components/features/process-planning/BOMSelectionCard';
import { ManufacturingProcessSection } from '@/components/features/process-planning/ManufacturingProcessSection';
import { PackagingLogisticsSection } from '@/components/features/process-planning/PackagingLogisticsSection';
import { ProcuredPartsSection } from '@/components/features/process-planning/ProcuredPartsSection';
import { RawMaterialsSection } from '@/components/features/process-planning/RawMaterialsSection';
import { ProjectNav } from '@/components/features/projects/ProjectNav';
import { PageHeader } from '@/components/layout/PageHeader';
import {
  ArrowLeft,
  DollarSign,
  Download,
  RefreshCw,
  Image as ImageIcon,
  FileText as FileTextIcon,
  FileSpreadsheet,
  CheckCircle2,
  Ruler,
} from '@/components/ui/icons';
import { Mark } from '@/components/ui/status-mark';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Viewer2D } from '@/components/ui/viewer-2d';
import { apiClient } from '@/lib/api/client';
import { useBOMs } from '@/lib/api/hooks/useBOM';
import { useBOMItems } from '@/lib/api/hooks/useBOMItems';
import { useProcessPlanningSpecsByBomItem } from '@/lib/api/hooks/useProcessPlanningSpecs';
import { ModelViewer } from '@/components/ui/model-viewer';
import { PartDimensionViewer } from '@/components/ui/part-dimension-viewer';

if (typeof window !== 'undefined') {
  try {
    apiClient.resetCircuitBreaker();
  } catch (error) {
    // Could not reset circuit breaker
  }
}
import { ToolingSection } from '@/components/features/process-planning/ToolingSection';
import { CostDataProvider } from '@/lib/providers/cost-data-provider';
import { useBomItemCostAnalysis } from '@/lib/api/hooks/useCostAnalysis';
import { downloadBomItemExcel } from '@/lib/utils/download-bom-item-excel';
import { toViewerFeature, FEATURE_GROUP_META } from '@/lib/utils/feature-colors';
import type { FeatureGroup } from '@/lib/utils/feature-colors';
import { generateEMithranImage } from '@/lib/utils/generate-emithran-image';
import { generateEMithranPdf } from '@/lib/utils/generate-emithran-pdf';
import { WorkflowNavigation } from '@/components/features/workflow/WorkflowNavigation';

function DimMetricCard({
  label,
  value,
  unit,
  accent,
}: {
  label: string;
  value: string;
  unit?: string;
  accent?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 bg-muted rounded-lg p-2.5">
      <span
        className="text-[9px] uppercase tracking-widest font-medium text-muted-foreground"
        style={accent ? { color: accent } : undefined}
      >
        {label}
      </span>
      <span className="text-sm font-mono font-bold text-foreground leading-tight">
        {value}
      </span>
      {unit && <span className="text-[9px] text-muted-foreground">{unit}</span>}
    </div>
  );
}

function DimensionValidationDialog({
  open,
  onClose,
  fileUrl,
  fileType,
  screenshot,
  dims,
  volumeMm3,
  surfaceAreaMm2,
  material,
  weight,
  tolerance,
  surfaceFinish,
  densityGcm3 = 7.85,
}: {
  open: boolean;
  onClose: () => void;
  fileUrl: string | null;
  fileType: string;
  screenshot: string | null;
  dims: { x: number; y: number; z: number } | null;
  volumeMm3: number | null;
  surfaceAreaMm2: number | null;
  material?: string;
  weight?: string;
  tolerance?: string;
  surfaceFinish?: string;
  densityGcm3?: number;
}) {
  const volMm3 = volumeMm3 ?? 0;
  const saMm2 = surfaceAreaMm2 ?? 0;
  const volCm3 = volMm3 / 1000;
  const calcWeightKg = (volCm3 * densityGcm3) / 1000;

  const displaySA = saMm2 > 0 ? `${saMm2.toFixed(0)} mm²` : '—';
  const displayVol = volMm3 > 0 ? `${volCm3.toFixed(3)} cm³` : '—';
  const displayWt =
    calcWeightKg > 0
      ? `${calcWeightKg.toFixed(4)} kg`
      : weight && parseFloat(weight) > 0
        ? `${parseFloat(weight).toFixed(4)} kg`
        : '—';

  const isStl = fileType?.toLowerCase() === 'stl';

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent className="max-w-[640px] p-0 overflow-hidden border border-border bg-card">
        <DialogHeader className="px-5 pt-4 pb-3 border-b border-border">
          <DialogTitle className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Ruler className="h-4 w-4 text-primary" />
            Part Dimension Validation
          </DialogTitle>
          <DialogDescription className="text-[10px] text-muted-foreground">
            Bounding envelope extracted from CAD geometry
          </DialogDescription>
        </DialogHeader>

        <div
          className="flex flex-col gap-0 overflow-y-auto"
          style={{ maxHeight: '85vh' }}
        >
          <div
            className="relative bg-[#0d1520] border-b border-border flex justify-center overflow-hidden"
            style={{ height: 320 }}
          >
            {screenshot && (
              <div
                className="absolute top-2 right-2 z-10 rounded overflow-hidden border border-[#1a2540]"
                style={{ width: 80, height: 60 }}
              >
                <img
                  src={screenshot}
                  alt="iso"
                  style={{
                    width: 80,
                    height: 60,
                    objectFit: 'cover',
                    background: '#0d1117',
                  }}
                />
                <span className="absolute bottom-0 left-0 right-0 text-center text-[7px] font-mono text-[#4a6080] bg-[#0b0f1a]/80 py-0.5">
                  ISO
                </span>
              </div>
            )}

            {dims?.z != null && (
              <div className="absolute top-2 left-2 z-10 flex items-center gap-1 bg-[#0b0f1a]/90 border border-[#2a3f60] rounded px-2 py-1">
                <span className="text-[8px] uppercase tracking-widest text-[#4a6080]">
                  D
                </span>
                <span className="text-[11px] font-mono font-bold text-[#f59e0b]">
                  {dims.z.toFixed(2)}
                </span>
                <span className="text-[8px] text-[#4a6080]">mm</span>
              </div>
            )}

            {isStl && fileUrl ? (
              <PartDimensionViewer
                fileUrl={fileUrl}
                {...(dims?.x != null ? { maxLength: dims.x } : {})}
                {...(dims?.y != null ? { maxWidth: dims.y } : {})}
                {...(dims?.z != null ? { maxHeight: dims.z } : {})}
                canvasWidth={580}
                canvasHeight={320}
              />
            ) : screenshot ? (
              <img
                src={screenshot}
                alt="Part 3D"
                style={{
                  display: 'block',
                  width: '100%',
                  height: 320,
                  objectFit: 'contain',
                  background: '#0d1520',
                }}
              />
            ) : (
              <div
                className="flex flex-col items-center justify-center gap-2 text-[#3a5070]"
                style={{ height: 320 }}
              >
                <Ruler className="h-10 w-10 opacity-20" />
                <p className="text-xs">Load a 3D model in the viewer first.</p>
              </div>
            )}
          </div>

          <div className="px-5 py-4 grid grid-cols-3 gap-3 border-b border-border">
            <DimMetricCard
              label="Width (X)"
              value={dims?.x ? dims.x.toFixed(2) : '—'}
              unit="mm"
              accent="#60a5fa"
            />
            <DimMetricCard
              label="Height (Y)"
              value={dims?.y ? dims.y.toFixed(2) : '—'}
              unit="mm"
              accent="#34d399"
            />
            <DimMetricCard
              label="Depth (Z)"
              value={dims?.z ? dims.z.toFixed(2) : '—'}
              unit="mm"
              accent="#f59e0b"
            />
          </div>

          <div className="px-5 py-4 grid grid-cols-3 gap-3 border-b border-border">
            <DimMetricCard label="Surface Area" value={displaySA} accent="#f57a44" />
            <DimMetricCard label="Volume" value={displayVol} accent="#38bdf8" />
            <DimMetricCard label="Calc. Weight" value={displayWt} accent="#34d399" />
          </div>

          <div className="px-5 py-4 grid grid-cols-4 gap-3">
            <DimMetricCard label="Material" value={material || '—'} accent="#fb923c" />
            <DimMetricCard
              label="Density"
              value={densityGcm3 > 0 ? `${densityGcm3.toFixed(2)} g/cm³` : '—'}
            />
            <DimMetricCard label="Tolerance" value={tolerance || '—'} />
            <DimMetricCard label="Surface Finish" value={surfaceFinish || '—'} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function getMaterialDensityGcm3(material: string): number {
  const m = material.toLowerCase();
  if (m.includes('stainless') || m.includes('ss ') || /\b(304|316|202|410|430)\b/.test(m))
    return 7.93;
  if (
    m.includes('cast iron') ||
    m.includes('grey iron') ||
    m.includes('ductile iron') ||
    /\bci\b/.test(m)
  )
    return 7.2;
  if (m.includes('alumin') || /\b(6061|7075|2024|5052|6082)\b/.test(m)) return 2.7;
  if (m.includes('titanium') || m.includes('ti-6') || m.includes('grade 5')) return 4.51;
  if (m.includes('brass')) return 8.5;
  if (m.includes('copper') || /\bcu\b/.test(m)) return 8.96;
  if (
    m.includes('plastic') ||
    m.includes('nylon') ||
    m.includes('pom') ||
    m.includes('abs') ||
    m.includes('peek') ||
    m.includes('ptfe') ||
    m.includes('polymer')
  )
    return 1.2;
  return 7.85;
}

function ProcessPlanningPageContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = params.id as string;
  const queryClient = useQueryClient();
  const [isExporting, setIsExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [validationDialogOpen, setValidationDialogOpen] = useState(false);

  const [selectedBomId, setSelectedBomId] = useState<string>('');
  const [selectedPartNumber, setSelectedPartNumber] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [location, setLocation] = useState<string>('USA');
  const [file3dUrl, setFile3dUrl] = useState<string | null>(null);
  const [file2dUrl, setFile2dUrl] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>(() => {
    const tabParam = searchParams.get('tab');
    return tabParam && ['overview', 'process', 'costing'].includes(tabParam)
      ? tabParam
      : 'overview';
  });

  const [isEditingPartDetails, setIsEditingPartDetails] = useState(false);
  const [editablePartData, setEditablePartData] = useState({
    partNumber: '',
    name: '',
    description: '',
    itemType: 'child_part',
    material: '',
    quantity: '',
    unit: '',
    annualVolume: '',
    unitWeight: '',
    unitCost: '',
    length: '',
    width: '',
    height: '',
    toleranceGrade: 'IT8',
    surfaceFinish: 'Ra 3.2 μm',
    heatTreatment: 'As Required',
    hardness: '',
    manufacturingFamilyOverride: '' as string,
  });

  const modelViewerRef = useRef<HTMLDivElement>(null);
  const [cadVolumeMm3, setCadVolumeMm3] = useState<number | null>(null);
  const [cadSurfaceArea, setCadSurfaceArea] = useState<number | null>(null);
  const [cadDimensions, setCadDimensions] = useState<{
    x: number;
    y: number;
    z: number;
  } | null>(null);
  const [localScreenshot, setLocalScreenshot] = useState<string | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<any | null>(null);

  const [highlightFeature, setHighlightFeature] = useState<any | null>(null);
  const [highlightGroup, setHighlightGroup] = useState<FeatureGroup | null>(null);
  const [lockedFeature, setLockedFeature] = useState<any | null>(null);
  const [lockedGroup, setLockedGroup] = useState<FeatureGroup | null>(null);

  const handleFeatureHighlight = (feat: any | null, group: FeatureGroup | null) => {
    setHighlightFeature(feat);
    setHighlightGroup(group);
  };

  const handleFeatureFocus = (feat: any | null, group: FeatureGroup | null) => {
    const isUnlocking = lockedFeature?.type === feat?.type && lockedGroup === group;
    setLockedFeature(isUnlocking ? null : feat);
    setLockedGroup(isUnlocking ? null : group);
    if (!isUnlocking && feat) {
      modelViewerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const activeRawFeature = highlightFeature ?? lockedFeature;
  const activeGroup = highlightGroup ?? lockedGroup;
  const activeViewerFeat = toViewerFeature(activeRawFeature);
  const activeCameraPreset = activeGroup
    ? (FEATURE_GROUP_META[activeGroup]?.cameraPreset ?? null)
    : null;

  const handleModelMeasurements = (data: any) => {
    if (data?.volume && data.volume > 0) setCadVolumeMm3(data.volume);
    if (data?.surfaceArea && data.surfaceArea > 0) setCadSurfaceArea(data.surfaceArea);
    if (data?.dimensions) setCadDimensions(data.dimensions);
  };

  const {
    data: bomsData,
    isLoading: bomsLoading,
    error: bomsError,
    refetch: refetchBOMs,
  } = useBOMs({
    projectId,
    limit: 50,
    page: 1,
  });
  const boms = bomsData?.boms || [];

  useEffect(() => {
    refetchBOMs();
  }, [projectId, refetchBOMs]);

  useEffect(() => {
    const firstBom = boms[0];
    if (firstBom && !selectedBomId) {
      setSelectedBomId(firstBom.id);
    }
  }, [boms, selectedBomId]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (
      tabParam &&
      ['overview', 'process', 'costing'].includes(tabParam) &&
      tabParam !== activeTab
    ) {
      setActiveTab(tabParam);
    }
  }, [searchParams, activeTab]);

  const handleTabChange = (newTab: string) => {
    setActiveTab(newTab);
    const newSearchParams = new URLSearchParams(searchParams.toString());
    if (newTab === 'overview') {
      newSearchParams.delete('tab');
    } else {
      newSearchParams.set('tab', newTab);
    }
    const newUrl = `${window.location.pathname}${newSearchParams.toString() ? '?' + newSearchParams.toString() : ''}`;
    router.push(newUrl);
  };

  const {
    data: bomItemsData,
    isLoading: bomItemsLoading,
    error: bomItemsError,
  } = useBOMItems(selectedBomId);
  const bomItems = bomItemsData?.items || [];
  const selectedItem = bomItems.find((item) => item.partNumber === selectedPartNumber);
  const { data: exportAnalysis } = useBomItemCostAnalysis(selectedItem?.id);

  const handleScreenshotReady = useCallback(
    async (dataUrl: string) => {
      setLocalScreenshot(dataUrl);

      const itemId = selectedItem?.id;
      if (!itemId) return;
      if (selectedItem?.thumbnailUrl && selectedItem.thumbnailUrl.length > 100) return;

      try {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
          img.src = dataUrl;
        });
        const thumb = document.createElement('canvas');
        thumb.width = 256;
        thumb.height = 256;
        const ctx = thumb.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#2d2d2d';
        ctx.fillRect(0, 0, 256, 256);
        const aspect = img.width / img.height;
        const dw = aspect > 1 ? 256 : 256 * aspect;
        const dh = aspect > 1 ? 256 / aspect : 256;
        ctx.drawImage(img, (256 - dw) / 2, (256 - dh) / 2, dw, dh);
        const jpegUrl = thumb.toDataURL('image/jpeg', 0.8);

        await apiClient.patch(`/bom-items/${itemId}/thumbnail`, {
          thumbnailUrl: jpegUrl,
        });
        queryClient.invalidateQueries({ queryKey: ['bom-items'], exact: false });
      } catch {
        // Non-fatal — thumbnail capture is best-effort
      }
    },
    [selectedItem?.id, selectedItem?.thumbnailUrl, queryClient],
  );

  const exportReport = useCallback(
    async (_scope: 'part' | 'full', format: 'pdf' | 'image' | 'excel') => {
      setExportMenuOpen(false);
      if (isExporting) return;
      setIsExporting(true);

      const partInfo = {
        partNumber: selectedItem?.partNumber ?? undefined,
        partName: selectedItem?.partName ?? selectedItem?.name ?? undefined,
        material: selectedItem?.material ?? undefined,
        thumbnailUrl: selectedItem?.thumbnailUrl ?? undefined,
      };

      try {
        if (format === 'excel') {
          if (!selectedItem?.id) {
            setIsExporting(false);
            return;
          }
          await downloadBomItemExcel(
            selectedItem.id,
            `${selectedItem.partNumber ?? selectedItem.partName ?? 'cost-report'}-Cost-Report.xlsx`,
          );
          return;
        }

        if (!exportAnalysis) {
          setIsExporting(false);
          return;
        }

        if (format === 'pdf') {
          await generateEMithranPdf(exportAnalysis, partInfo);
          return;
        }

        await generateEMithranImage(exportAnalysis, partInfo);
      } catch (e) {
        console.error('Export failed', e);
      } finally {
        setIsExporting(false);
      }
    },
    [isExporting, exportAnalysis, selectedItem],
  );

  useEffect(() => {
    setCadVolumeMm3(null);
  }, [selectedItem?.id]);

  const { data: processSpecs } = useProcessPlanningSpecsByBomItem(selectedItem?.id);

  useEffect(() => {
    if (selectedItem) {
      setEditablePartData({
        partNumber: String(selectedItem.partNumber || selectedItem.id || ''),
        name: String(selectedItem.name || ''),
        description: String(selectedItem.description || ''),
        itemType: String(selectedItem.itemType || 'child_part'),
        material: String(selectedItem.material || selectedItem.materialGrade || ''),
        quantity: String(selectedItem.quantity || ''),
        unit: String(selectedItem.unit || ''),
        annualVolume: String(selectedItem.annualVolume || ''),
        unitWeight: String(selectedItem.unitWeight || selectedItem.weight || ''),
        unitCost: String(selectedItem.unitCost || ''),
        length: String(selectedItem.maxLength || selectedItem.length || ''),
        width: String(selectedItem.maxWidth || selectedItem.width || ''),
        height: String(selectedItem.maxHeight || selectedItem.height || ''),
        toleranceGrade: String(processSpecs?.toleranceGrade || 'IT8'),
        surfaceFinish: String(processSpecs?.surfaceFinish || 'Ra 3.2 μm'),
        heatTreatment: String(processSpecs?.heatTreatment || 'As Required'),
        hardness: String(processSpecs?.hardness || ''),
        manufacturingFamilyOverride: String(
          (selectedItem as any).manufacturingFamilyOverride || '',
        ),
      });
    } else {
      setEditablePartData({
        partNumber: '',
        name: '',
        description: '',
        itemType: 'child_part',
        material: '',
        quantity: '',
        unit: '',
        annualVolume: '',
        unitWeight: '',
        unitCost: '',
        length: '',
        width: '',
        height: '',
        toleranceGrade: 'IT8',
        surfaceFinish: 'Ra 3.2 μm',
        heatTreatment: 'As Required',
        hardness: '',
        manufacturingFamilyOverride: '',
      });
    }
  }, [selectedItem?.id, processSpecs]);

  const cadDerivedWeightKg =
    cadVolumeMm3 != null && editablePartData.material
      ? (cadVolumeMm3 / 1_000_000) * getMaterialDensityGcm3(editablePartData.material)
      : null;

  useEffect(() => {
    if (cadDerivedWeightKg == null) return;
    const w = parseFloat(editablePartData.unitWeight);
    if (!editablePartData.unitWeight || isNaN(w) || w <= 0) {
      setEditablePartData((prev) => ({
        ...prev,
        unitWeight: cadDerivedWeightKg.toFixed(4),
      }));
    }
  }, [cadDerivedWeightKg]); // eslint-disable-line react-hooks/exhaustive-deps

  const bomWeightKg = parseFloat(editablePartData.unitWeight);
  const cadWeightDiffPct =
    cadDerivedWeightKg != null &&
    cadDerivedWeightKg > 0 &&
    !isNaN(bomWeightKg) &&
    bomWeightKg > 0
      ? Math.round(
          (Math.abs(bomWeightKg - cadDerivedWeightKg) / cadDerivedWeightKg) * 100,
        )
      : null;
  const cadWeightMismatch = cadWeightDiffPct != null && cadWeightDiffPct > 30;

  const handleBomChange = (bomId: string) => {
    setSelectedBomId(bomId);
    setSelectedPartNumber('');
    setSearchTerm('');
    setStatusFilter('all');
    setTypeFilter('all');
  };

  const tabs = ['overview', 'process', 'costing'];
  const currentTabIndex = tabs.indexOf(activeTab);

  const handlePrevious = () => {
    if (currentTabIndex > 0) {
      const prevTab = tabs[currentTabIndex - 1];
      if (prevTab) setActiveTab(prevTab);
    }
  };

  const handleNext = () => {
    if (currentTabIndex < tabs.length - 1) {
      const nextTab = tabs[currentTabIndex + 1];
      if (nextTab) setActiveTab(nextTab);
    }
  };

  const handleEditPartDetails = () => {
    setIsEditingPartDetails(true);
  };

  const handleSavePartDetails = async () => {
    if (!selectedItem || !projectId) return;

    try {
      const manufacturingSpecs = {
        bomItemId: selectedItem.id,
        projectId: projectId,
        toleranceGrade: editablePartData.toleranceGrade,
        surfaceFinish: editablePartData.surfaceFinish,
        heatTreatment: editablePartData.heatTreatment,
        hardness: editablePartData.hardness,
      };

      await apiClient.post('/process-specifications', manufacturingSpecs);

      await apiClient.put(`/bom-items/${selectedItem.id}`, {
        manufacturingFamilyOverride: editablePartData.manufacturingFamilyOverride || null,
      });

      setIsEditingPartDetails(false);

      alert('Manufacturing specifications saved.');
    } catch (error) {
      alert('Failed to save manufacturing specifications. Please try again.');
    }
  };

  const handleCancelEdit = () => {
    if (selectedItem) {
      setEditablePartData({
        partNumber: String(selectedItem.partNumber || selectedItem.id || ''),
        name: String(selectedItem.name || ''),
        description: String(selectedItem.description || ''),
        itemType: String(selectedItem.itemType || 'child_part'),
        material: String(selectedItem.material || selectedItem.materialGrade || ''),
        quantity: String(selectedItem.quantity || ''),
        unit: String(selectedItem.unit || ''),
        annualVolume: String(selectedItem.annualVolume || ''),
        unitWeight: String(selectedItem.unitWeight || selectedItem.weight || ''),
        unitCost: String(selectedItem.unitCost || ''),
        length: String(selectedItem.maxLength || selectedItem.length || ''),
        width: String(selectedItem.maxWidth || selectedItem.width || ''),
        height: String(selectedItem.maxHeight || selectedItem.height || ''),
        toleranceGrade: String(processSpecs?.toleranceGrade || 'IT8'),
        surfaceFinish: String(processSpecs?.surfaceFinish || 'Ra 3.2 μm'),
        heatTreatment: String(processSpecs?.heatTreatment || 'As Required'),
        hardness: String(processSpecs?.hardness || ''),
        manufacturingFamilyOverride: String(
          (selectedItem as any).manufacturingFamilyOverride || '',
        ),
      });
    }
    setIsEditingPartDetails(false);
  };

  useEffect(() => {
    if (!selectedItem) {
      setFile3dUrl(null);
      setFile2dUrl(null);
      return;
    }

    const itemId = selectedItem.id;
    const path3d = selectedItem.file3dPath;
    const path2d = selectedItem.file2dPath;

    const loadFile3dUrl = async () => {
      try {
        if (path3d) {
          const response = await apiClient.get<{ url: string }>(
            `/bom-items/${itemId}/file-url/3d`,
          );
          setFile3dUrl(response.url);
        } else {
          setFile3dUrl(null);
        }
      } catch (error) {
        setFile3dUrl(null);
      }
    };

    const loadFile2dUrl = async () => {
      try {
        if (path2d) {
          const response = await apiClient.get<{ url: string }>(
            `/bom-items/${itemId}/file-url/2d`,
          );
          setFile2dUrl(response.url);
        } else {
          setFile2dUrl(null);
        }
      } catch (error) {
        setFile2dUrl(null);
      }
    };

    loadFile3dUrl();
    loadFile2dUrl();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItem?.id, selectedItem?.file3dPath, selectedItem?.file2dPath]);

  const transformedBoms = boms.map((bom) => ({
    ...bom,
    items:
      bom.id === selectedBomId
        ? bomItems
            .filter((item) => item.itemType !== 'specification')
            .map((item) => ({
              id: item.id,
              partNumber: item.partNumber || item.id,
              description: item.name || item.description || '',
              itemType: (item.itemType || 'child_part') as
                'assembly' | 'sub_assembly' | 'child_part',
              status: 'pending' as const,
            }))
        : [],
  }));

  return (
    <div className="animate-fade-in">
      <div className="space-y-6">
        <div className="flex items-start gap-3">
          <Button
            variant="outline"
            size="icon"
            className="mt-0.5 h-8 w-8 shrink-0"
            aria-label="Back to project"
            onClick={() => router.push(`/projects/${projectId}`)}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0 flex-1">
            <PageHeader
              title="Manufacturing Engineering Platform"
              description="Integrated workflow for process planning, costing, and project management"
            >
              {selectedPartNumber && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Active Part:</span>
                  <Badge variant="default" className="text-xs">
                    {selectedPartNumber}
                  </Badge>
                </div>
              )}
            </PageHeader>
          </div>
        </div>

        <ProjectNav projectId={projectId} />

        <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
          <div className="flex items-center justify-between">
            <TabsList className="grid grid-cols-3 h-10">
              <TabsTrigger value="overview" className="text-xs">
                Project Overview
              </TabsTrigger>
              <TabsTrigger value="process" className="text-xs">
                Process Planning
              </TabsTrigger>
              <TabsTrigger value="costing" className="text-xs">
                Cost Analysis
              </TabsTrigger>
            </TabsList>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-3"
                onClick={handlePrevious}
                disabled={currentTabIndex === 0}
              >
                Previous
              </Button>
              <Button
                size="sm"
                className="h-8 px-3"
                onClick={handleNext}
                disabled={currentTabIndex === tabs.length - 1}
              >
                Next →
              </Button>
            </div>
          </div>

          <TabsContent value="overview" className="space-y-6">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Card>
                <CardContent className="p-3">
                  <p className="text-xs text-muted-foreground">Total BOMs</p>
                  <p className="text-xl font-semibold tabular-nums">{boms.length}</p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-3">
                  <p className="text-xs text-muted-foreground">Parts Ready</p>
                  <p className="text-xl font-semibold tabular-nums">{bomItems.length}</p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-3">
                  <p className="text-xs text-muted-foreground">In Progress</p>
                  <p className="text-xl font-semibold tabular-nums">0</p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-3">
                  <p className="text-xs text-muted-foreground">Project Progress</p>
                  <p className="text-xl font-semibold tabular-nums">0%</p>
                </CardContent>
              </Card>
            </div>

            {bomsLoading && (
              <div className="bg-card border border-border rounded-lg p-8 text-center">
                <p className="text-muted-foreground">Loading BOMs...</p>
              </div>
            )}

            {bomsError && (
              <div className="bg-destructive/10 border border-destructive rounded-lg p-4">
                <p className="text-destructive">
                  Error loading BOMs: {bomsError.message}
                </p>
              </div>
            )}

            {!bomsLoading && !bomsError && (
              <div className="border-2 border-primary/50 rounded-lg bg-primary/5 p-1">
                <BOMSelectionCard
                  boms={transformedBoms}
                  selectedBomId={selectedBomId}
                  selectedPartNumber={selectedPartNumber}
                  searchTerm={searchTerm}
                  statusFilter={statusFilter}
                  typeFilter={typeFilter}
                  onBomChange={handleBomChange}
                  onPartChange={setSelectedPartNumber}
                  onSearchChange={setSearchTerm}
                  onStatusFilterChange={setStatusFilter}
                  onTypeFilterChange={setTypeFilter}
                />
              </div>
            )}

            {selectedBomId && bomItemsLoading && (
              <div className="bg-card border border-border rounded-lg p-8 text-center">
                <p className="text-muted-foreground">Loading BOM items...</p>
              </div>
            )}

            {selectedBomId && bomItemsError && (
              <div className="bg-destructive/10 border border-destructive rounded-lg p-4">
                <p className="text-destructive">
                  Error loading BOM items: {bomItemsError.message}
                </p>
              </div>
            )}

            {selectedBomId &&
              !bomItemsLoading &&
              !bomItemsError &&
              bomItems.length > 0 && (
                <Card className="mt-6">
                  <CardHeader>
                    <CardTitle className="text-lg">
                      BOM Details - {boms.find((b) => b.id === selectedBomId)?.name}
                    </CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Complete breakdown of all parts and components in this BOM
                    </p>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {bomItems.map((item, index) => (
                        <div
                          key={item.id}
                          className={`rounded-lg border bg-card text-card-foreground shadow-xs border-l-4 ${
                            item.itemType === 'assembly'
                              ? 'border-l-success'
                              : item.itemType === 'sub_assembly'
                                ? 'border-l-primary'
                                : 'border-l-warning'
                          }`}
                        >
                          <div className="p-4">
                            <div className="flex flex-col md:flex-row items-start justify-between gap-4">
                              <div className="flex items-start gap-4 flex-1 w-full">
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 mb-2">
                                    <span className="text-sm font-bold text-muted-foreground">
                                      #{index + 1}
                                    </span>
                                    <h3 className="text-lg font-semibold text-foreground truncate">
                                      {item.name ||
                                        item.partNumber ||
                                        `Item ${index + 1}`}
                                    </h3>
                                    <Badge
                                      variant="outline"
                                      className={`text-xs ${
                                        item.itemType === 'assembly'
                                          ? 'bg-success/10 text-success border-success/20'
                                          : item.itemType === 'sub_assembly'
                                            ? 'bg-primary/10 text-primary border-primary/20'
                                            : 'bg-warning/10 text-warning border-warning/20'
                                      }`}
                                    >
                                      {item.itemType === 'assembly'
                                        ? 'Assembly'
                                        : item.itemType === 'sub_assembly'
                                          ? 'Sub-Assembly'
                                          : 'Child Part'}
                                    </Badge>
                                  </div>

                                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-3">
                                    <div className="text-sm">
                                      <p className="text-muted-foreground text-xs mb-1">
                                        Part Number
                                      </p>
                                      <p className="font-medium text-foreground">
                                        {item.partNumber || '—'}
                                      </p>
                                    </div>
                                    <div className="text-sm">
                                      <p className="text-muted-foreground text-xs mb-1">
                                        Quantity
                                      </p>
                                      <p className="font-medium text-foreground">
                                        {item.quantity} {item.unit}
                                      </p>
                                    </div>
                                    <div className="text-sm">
                                      <p className="text-muted-foreground text-xs mb-1">
                                        Annual Volume
                                      </p>
                                      <p className="font-medium text-foreground">
                                        {item.annualVolume?.toLocaleString() || '—'}
                                      </p>
                                    </div>
                                    <div className="text-sm">
                                      <p className="text-muted-foreground text-xs mb-1">
                                        Material
                                      </p>
                                      <p
                                        className="font-medium text-foreground"
                                        title={item.materialGrade || '—'}
                                      >
                                        {item.materialGrade || item.material || '—'}
                                      </p>
                                    </div>
                                    <div className="text-sm">
                                      <p className="text-muted-foreground text-xs mb-1">
                                        Status
                                      </p>
                                      <Badge variant="secondary" className="text-xs">
                                        Pending
                                      </Badge>
                                    </div>
                                  </div>

                                  {item.description && (
                                    <div className="text-sm mt-3">
                                      <p className="text-muted-foreground text-xs mb-1">
                                        Description
                                      </p>
                                      <p className="font-medium text-foreground">
                                        {item.description}
                                      </p>
                                    </div>
                                  )}

                                  <div className="mt-3 pt-3 border-t border-border">
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                      <div>
                                        <p className="text-muted-foreground mb-1">
                                          3D Model
                                        </p>
                                        <p className="font-medium text-foreground">
                                          {item.file3dPath ? (
                                            <>
                                              <Mark kind="ok" /> Available
                                            </>
                                          ) : (
                                            '— Not Available'
                                          )}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-muted-foreground mb-1">
                                          2D Drawing
                                        </p>
                                        <p className="font-medium text-foreground">
                                          {item.file2dPath ? (
                                            <>
                                              <Mark kind="ok" /> Available
                                            </>
                                          ) : (
                                            '— Not Available'
                                          )}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-muted-foreground mb-1">
                                          Procurement
                                        </p>
                                        <p className="font-medium text-foreground">
                                          {item.itemType === 'child_part'
                                            ? 'Manufacturing'
                                            : 'Assembly'}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-muted-foreground mb-1">
                                          Priority
                                        </p>
                                        <Badge variant="outline" className="text-xs">
                                          {item.itemType === 'assembly'
                                            ? 'High'
                                            : 'Medium'}
                                        </Badge>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 w-full md:w-auto justify-end">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setSelectedPartNumber(item.partNumber || item.id);
                                    setActiveTab('process');
                                  }}
                                  className={`${selectedPartNumber === (item.partNumber || item.id) ? 'bg-primary text-primary-foreground' : ''}`}
                                >
                                  {selectedPartNumber === (item.partNumber || item.id)
                                    ? 'Selected'
                                    : 'Select'}
                                </Button>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
          </TabsContent>

          <TabsContent value="process" className="space-y-4">
            {selectedPartNumber && selectedItem ? (
              <>
                <Card className="overflow-hidden">
                  <CardHeader className="border-b bg-muted/40 py-2.5 px-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-sm font-semibold text-foreground">
                        Complete BOM Details & Process Planning
                      </CardTitle>
                      <div className="flex items-center gap-2">
                        <select
                          value={location}
                          onChange={(e) => setLocation(e.target.value)}
                          className="h-6 text-xs bg-card text-foreground font-medium border border-input rounded px-1.5 focus:outline-hidden focus:ring-2 focus:ring-ring shadow-xs [&>option]:bg-card [&>option]:text-foreground"
                        >
                          <option value="India">India</option>
                          <option value="USA">USA</option>
                          <option value="China">China</option>
                          <option value="Germany">Germany</option>
                          <option value="France">France</option>
                          <option value="W. Europe">W. Europe</option>
                          <option value="E. Europe">E. Europe</option>
                          <option value="UK">UK</option>
                          <option value="Vietnam">Vietnam</option>
                          <option value="Mexico">Mexico</option>
                        </select>
                        {!isEditingPartDetails ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleEditPartDetails}
                            className="h-6 px-2 text-xs text-foreground hover:bg-accent"
                          >
                            Edit All
                          </Button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={handleSavePartDetails}
                              className="h-6 px-2 text-xs text-foreground hover:bg-accent"
                            >
                              Save
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={handleCancelEdit}
                              className="h-6 px-2 text-xs text-foreground hover:bg-accent"
                            >
                              Cancel
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-3">
                    <div className="mb-3">
                      <h4 className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                        Basic Information
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Part Number
                          </label>
                          {isEditingPartDetails ? (
                            <Input
                              value={editablePartData.partNumber}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  partNumber: e.target.value,
                                }))
                              }
                              className="h-7 text-xs"
                            />
                          ) : (
                            <p className="text-xs font-medium">
                              {editablePartData.partNumber}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Part Name
                          </label>
                          {isEditingPartDetails ? (
                            <Input
                              value={editablePartData.name}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  name: e.target.value,
                                }))
                              }
                              className="h-7 text-xs"
                            />
                          ) : (
                            <p className="text-xs font-medium">
                              {editablePartData.name || '—'}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Item Type
                          </label>
                          {isEditingPartDetails ? (
                            <select
                              value={editablePartData.itemType}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  itemType: e.target.value,
                                }))
                              }
                              className="h-7 w-full text-xs border rounded px-2"
                            >
                              <option value="child_part">Child Part</option>
                              <option value="sub_assembly">Sub Assembly</option>
                              <option value="assembly">Assembly</option>
                            </select>
                          ) : (
                            <Badge variant="outline" className="text-xs h-5">
                              {editablePartData.itemType.replace('_', ' ').toUpperCase()}
                            </Badge>
                          )}
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Material
                          </label>
                          {isEditingPartDetails ? (
                            <Input
                              value={editablePartData.material}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  material: e.target.value,
                                }))
                              }
                              className="h-7 text-xs"
                            />
                          ) : (
                            <p className="text-xs font-medium">
                              {editablePartData.material || '—'}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mb-3">
                      <h4 className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                        Technical Specs
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Quantity
                          </label>
                          {isEditingPartDetails ? (
                            <Input
                              value={editablePartData.quantity}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  quantity: e.target.value,
                                }))
                              }
                              className="h-7 text-xs"
                            />
                          ) : (
                            <p className="text-xs font-medium">
                              {editablePartData.quantity || '—'}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">Unit</label>
                          {isEditingPartDetails ? (
                            <Input
                              value={editablePartData.unit}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  unit: e.target.value,
                                }))
                              }
                              className="h-7 text-xs"
                            />
                          ) : (
                            <p className="text-xs font-medium">
                              {editablePartData.unit || '—'}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Annual Volume
                          </label>
                          {isEditingPartDetails ? (
                            <Input
                              value={editablePartData.annualVolume}
                              onChange={(e) =>
                                setEditablePartData((prev) => ({
                                  ...prev,
                                  annualVolume: e.target.value,
                                }))
                              }
                              className="h-7 text-xs"
                            />
                          ) : (
                            <p className="text-xs font-medium">
                              {editablePartData.annualVolume
                                ? Number(editablePartData.annualVolume).toLocaleString()
                                : '—'}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="text-xs text-muted-foreground">
                            Unit Weight (kg)
                          </label>
                          {isEditingPartDetails ? (
                            <div className="space-y-1">
                              <Input
                                value={editablePartData.unitWeight}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    unitWeight: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                              {cadDerivedWeightKg != null && (
                                <div className="flex items-center gap-1 flex-wrap">
                                  <span className="text-xs text-warning">
                                    CAD est: {cadDerivedWeightKg.toFixed(4)} kg
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditablePartData((prev) => ({
                                        ...prev,
                                        unitWeight: cadDerivedWeightKg.toFixed(4),
                                      }))
                                    }
                                    className="text-xs text-primary hover:underline"
                                  >
                                    Use CAD
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div>
                              <p className="text-xs font-medium">
                                {editablePartData.unitWeight || '—'}
                              </p>
                              {cadWeightMismatch && cadDerivedWeightKg != null && (
                                <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                                  <span className="text-xs bg-warning/15 text-warning px-1 py-0.5 rounded">
                                    <Mark kind="warn" /> CAD:{' '}
                                    {cadDerivedWeightKg.toFixed(4)} kg ({cadWeightDiffPct}
                                    % diff)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditablePartData((prev) => ({
                                        ...prev,
                                        unitWeight: cadDerivedWeightKg.toFixed(4),
                                      }));
                                      setIsEditingPartDetails(true);
                                    }}
                                    className="text-xs text-primary hover:underline"
                                  >
                                    Use CAD Weight
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <h4 className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                          Dimensions (mm)
                        </h4>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Length
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.length}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    length: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.length || '—'}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">Width</label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.width}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    width: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.width || '—'}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Height
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.height}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    height: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.height || '—'}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Tolerance
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.toleranceGrade}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    toleranceGrade: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.toleranceGrade}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div>
                        <h4 className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                          Manufacturing
                        </h4>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Surface Finish
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.surfaceFinish}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    surfaceFinish: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.surfaceFinish}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Heat Treatment
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.heatTreatment}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    heatTreatment: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.heatTreatment}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Hardness (HRC)
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.hardness}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    hardness: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.hardness || '—'}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Manufacturing Family
                            </label>
                            {isEditingPartDetails ? (
                              <Select
                                value={
                                  editablePartData.manufacturingFamilyOverride || 'auto'
                                }
                                onValueChange={(v) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    manufacturingFamilyOverride: v === 'auto' ? '' : v,
                                  }))
                                }
                              >
                                <SelectTrigger className="h-7 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="auto">
                                    Auto-detect (material + geometry)
                                  </SelectItem>
                                  <SelectItem value="sheet_metal">Sheet Metal</SelectItem>
                                  <SelectItem value="plastic_molded">
                                    Injection Molding
                                  </SelectItem>
                                  <SelectItem value="milled">Milled</SelectItem>
                                  <SelectItem value="turned">Turned</SelectItem>
                                </SelectContent>
                              </Select>
                            ) : (
                              <p className="text-xs font-medium">
                                {editablePartData.manufacturingFamilyOverride
                                  ? editablePartData.manufacturingFamilyOverride.replace(
                                      /_/g,
                                      ' ',
                                    )
                                  : 'Auto-detect'}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <h4 className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                          Cost
                        </h4>
                        <div className="space-y-1">
                          <div>
                            <label className="text-xs text-muted-foreground">
                              Unit Cost ($)
                            </label>
                            {isEditingPartDetails ? (
                              <Input
                                value={editablePartData.unitCost}
                                onChange={(e) =>
                                  setEditablePartData((prev) => ({
                                    ...prev,
                                    unitCost: e.target.value,
                                  }))
                                }
                                className="h-7 text-xs"
                              />
                            ) : (
                              <p className="text-xs font-medium">
                                ${editablePartData.unitCost || '—'}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div>
                        <h4 className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                          Files
                        </h4>
                        <div className="space-y-1">
                          <div className="flex items-center gap-1">
                            <Badge
                              variant={selectedItem?.file3dPath ? 'default' : 'secondary'}
                              className="text-xs h-5"
                            >
                              3D{' '}
                              {selectedItem?.file3dPath ? (
                                <Mark kind="ok" inherit />
                              ) : (
                                <Mark kind="fail" inherit />
                              )}
                            </Badge>
                            {selectedItem?.file3dPath && (
                              <span className="text-xs text-muted-foreground">
                                {selectedItem.file3dPath.split('.').pop()?.toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <Badge
                              variant={selectedItem?.file2dPath ? 'default' : 'secondary'}
                              className="text-xs h-5"
                            >
                              2D{' '}
                              {selectedItem?.file2dPath ? (
                                <Mark kind="ok" inherit />
                              ) : (
                                <Mark kind="fail" inherit />
                              )}
                            </Badge>
                            {selectedItem?.file2dPath && (
                              <span className="text-xs text-muted-foreground">
                                {selectedItem.file2dPath.split('.').pop()?.toUpperCase()}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {(selectedItem?.description || isEditingPartDetails) && (
                      <div className="mt-3">
                        <label className="text-xs font-medium text-muted-foreground">
                          Description
                        </label>
                        {isEditingPartDetails ? (
                          <Input
                            value={editablePartData.description}
                            onChange={(e) =>
                              setEditablePartData((prev) => ({
                                ...prev,
                                description: e.target.value,
                              }))
                            }
                            className="h-7 text-xs mt-1"
                            placeholder="Enter part description"
                          />
                        ) : (
                          <p className="text-xs text-foreground bg-muted/30 p-2 rounded mt-1">
                            {editablePartData.description || 'No description available'}
                          </p>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <div
                  ref={modelViewerRef}
                  className="border border-border rounded-lg overflow-hidden shadow-xs"
                >
                  <div className="border-b bg-muted/40 p-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-foreground">
                      3D Model Viewer
                    </h2>
                    <div className="flex items-center gap-2">
                      {selectedItem.file3dPath && (
                        <span className="text-xs text-muted-foreground font-mono">
                          {selectedItem.file3dPath.split('.').pop()?.toUpperCase()}
                        </span>
                      )}
                      <button
                        onClick={() => setValidationDialogOpen(true)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold bg-success/20 hover:bg-success/30 text-success border border-success/30 transition-colors"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        Validation
                      </button>
                    </div>
                  </div>
                  <div className="bg-card h-[calc(100vh-220px)] min-h-[600px]">
                    {selectedItem.file3dPath && file3dUrl ? (
                      <ModelViewer
                        fileUrl={file3dUrl}
                        fileName={
                          selectedItem.file3dPath.split('/').pop() ||
                          selectedItem.name ||
                          'model'
                        }
                        fileType={selectedItem.file3dPath.split('.').pop() || 'step'}
                        bomItemId={selectedItem.id}
                        onMeasurements={handleModelMeasurements}
                        onScreenshotReady={handleScreenshotReady}
                        selectedFeature={activeViewerFeat ?? selectedFeature}
                        onFeatureSelect={setSelectedFeature}
                        cameraPreset={activeCameraPreset}
                      />
                    ) : (
                      <div className="h-full flex items-center justify-center text-muted-foreground">
                        <p className="text-sm">No 3D file available for this part</p>
                      </div>
                    )}
                  </div>
                </div>

                <DimensionValidationDialog
                  open={validationDialogOpen}
                  onClose={() => setValidationDialogOpen(false)}
                  fileUrl={file3dUrl}
                  fileType={selectedItem.file3dPath?.split('.').pop() ?? ''}
                  screenshot={localScreenshot}
                  dims={cadDimensions}
                  volumeMm3={cadVolumeMm3}
                  surfaceAreaMm2={cadSurfaceArea}
                  material={editablePartData.material}
                  weight={editablePartData.unitWeight}
                  tolerance={editablePartData.toleranceGrade}
                  surfaceFinish={editablePartData.surfaceFinish}
                  densityGcm3={getMaterialDensityGcm3(editablePartData.material)}
                />

                {selectedItem.file2dPath && (
                  <div className="border border-border rounded-lg overflow-hidden shadow-xs">
                    <div className="border-b bg-muted/40 p-3">
                      <h2 className="text-sm font-semibold">2D Drawing</h2>
                    </div>
                    <div className="bg-card p-4">
                      <div className="h-[600px] bg-secondary border border-border rounded overflow-hidden">
                        {file2dUrl ? (
                          <Viewer2D
                            fileUrl={file2dUrl}
                            fileName={
                              selectedItem.file2dPath.split('/').pop() ||
                              selectedItem.name ||
                              'drawing'
                            }
                            fileType={
                              selectedItem.file2dPath.toLowerCase().endsWith('.pdf')
                                ? 'pdf'
                                : ['.png', '.jpg', '.jpeg', '.webp'].some((ext) =>
                                      selectedItem.file2dPath
                                        ?.toLowerCase()
                                        .endsWith(ext),
                                    )
                                  ? 'img'
                                  : 'other'
                            }
                          />
                        ) : (
                          <div className="h-full flex items-center justify-center text-muted-foreground">
                            <p className="text-sm">Loading 2D drawing...</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <RawMaterialsSection
                  bomItemId={selectedItem.id}
                  bomItem={selectedItem}
                  location={location}
                />

                <ManufacturingProcessSection
                  bomItemId={selectedItem.id}
                  bomItem={selectedItem}
                  location={location}
                  onFeatureHighlight={handleFeatureHighlight}
                  onFeatureFocus={handleFeatureFocus}
                />

                <PackagingLogisticsSection bomItemId={selectedItem.id} />

                <ProcuredPartsSection bomItemId={selectedItem.id} />

                <ToolingSection bomItemId={selectedItem.id} bomItem={selectedItem} />
              </>
            ) : (
              <div className="text-center py-8 bg-card border-2 border-dashed border-border rounded-lg">
                <p className="text-sm font-medium text-muted-foreground mb-1">
                  No Part Selected
                </p>
                <p className="text-xs text-muted-foreground">
                  Go to Project Overview tab to select a part for process planning
                </p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="costing" className="space-y-6">
            <div className="flex justify-end">
              <div className="relative">
                <button
                  onClick={() => setExportMenuOpen((v) => !v)}
                  disabled={isExporting}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-muted transition-colors disabled:opacity-50"
                >
                  {isExporting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {isExporting ? 'Exporting…' : 'Export'}
                </button>

                {exportMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setExportMenuOpen(false)}
                    />
                    <div className="absolute right-0 top-full mt-1 w-56 rounded-md border border-border bg-popover shadow-lg z-50 py-1">
                      <p className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Selected Part
                      </p>
                      <button
                        onClick={() => exportReport('part', 'pdf')}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-muted text-left"
                      >
                        <FileTextIcon className="w-3.5 h-3.5 text-muted-foreground" />{' '}
                        Download PDF
                      </button>
                      <button
                        onClick={() => exportReport('part', 'image')}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-muted text-left"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-muted-foreground" />{' '}
                        Download Image
                      </button>
                      <button
                        onClick={() => exportReport('part', 'excel')}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-muted text-left"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-muted-foreground" />{' '}
                        Download Excel
                      </button>
                      <div className="my-1 border-t border-border" />
                      <p className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Full Report
                      </p>
                      <button
                        onClick={() => exportReport('full', 'pdf')}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-muted text-left"
                      >
                        <FileTextIcon className="w-3.5 h-3.5 text-muted-foreground" />{' '}
                        Download PDF
                      </button>
                      <button
                        onClick={() => exportReport('full', 'image')}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-muted text-left"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-muted-foreground" />{' '}
                        Download Image
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {boms.length > 0 ? (
              <div className="space-y-6">
                {boms.map((bom, index) => {
                  const targetBom = selectedBomId
                    ? bom.id === selectedBomId
                      ? bom
                      : null
                    : index === 0
                      ? bom
                      : null;
                  if (!targetBom) return null;

                  return (
                    <div
                      key={targetBom.id}
                      id="cost-analysis-full-report"
                      className="space-y-6"
                    >
                      <CostAnalysisEngine
                        bomId={targetBom.id}
                        bomName={targetBom.name || 'Assembly'}
                        location={location}
                        {...(selectedItem?.id ? { bomItemId: selectedItem.id } : {})}
                        {...(selectedItem?.thumbnailUrl
                          ? { thumbnailUrl: selectedItem.thumbnailUrl }
                          : {})}
                        {...(selectedItem?.partNumber
                          ? { partNumber: String(selectedItem.partNumber) }
                          : {})}
                        {...((selectedItem?.partName ?? selectedItem?.partNumber)
                          ? {
                              partName: String(
                                selectedItem?.partName ?? selectedItem?.partNumber,
                              ),
                            }
                          : {})}
                        {...(selectedItem?.material
                          ? { material: selectedItem.material }
                          : {})}
                      />

                      <div className="border-t border-border pt-6">
                        <div className="mb-4">
                          <h3 className="text-lg font-semibold text-foreground">
                            Detailed BOM Cost Breakdown
                          </h3>
                          <p className="text-sm text-muted-foreground">
                            Comprehensive part-by-part cost analysis with raw materials,
                            processes, and margins
                          </p>
                        </div>
                        <BomCostReportWrapper
                          bomId={targetBom.id}
                          bomName={targetBom.name || 'Assembly'}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <Card>
                <CardContent className="py-12">
                  <div className="text-center">
                    <DollarSign className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                    <h3 className="text-lg font-semibold text-foreground mb-2">
                      No BOMs Available
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      Create a BOM in the Project Overview to begin cost analysis
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>

        <WorkflowNavigation
          currentModuleId={
            activeTab === 'overview'
              ? 'process'
              : activeTab === 'process'
                ? 'process-planning'
                : 'costing'
          }
          projectId={projectId}
        />
      </div>
    </div>
  );
}

export default function ProcessPlanningPage() {
  return (
    <CostDataProvider>
      <ProcessPlanningPageContent />
    </CostDataProvider>
  );
}
