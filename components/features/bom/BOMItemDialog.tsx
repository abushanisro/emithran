'use client';

import { useQueryClient, useQuery, keepPreviousData } from '@tanstack/react-query';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useDropzone, type FileRejection } from 'react-dropzone';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandList } from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  FileText,
  Package,
  AlertTriangle,
  CheckCircle,
  Info,
  XCircle,
  Loader2,
  HelpCircle,
  ChevronsUpDown,
  Plus,
  Check,
  X,
  DollarSign,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiClient } from '@/lib/api/client';
import { createBOMItem, updateBOMItem } from '@/lib/api/hooks/useBOMItems';
import { useProcessCalculatorMappings } from '@/lib/api/hooks/useProcessCalculatorMappings';
import type { DrawingAnalysisResult } from '@/lib/api/vave';
import { beginProtectedJob } from '@/lib/auth/session-idle/protected-jobs';
import { isSpecification } from '@/lib/bom/add-under';
import { BATCHES_PER_YEAR } from '@/lib/costing/batch-size';
import {
  BOARD_SET_ACCEPT,
  describeRejection,
  isBoardSetFile,
} from '@/lib/features/board-files';
import {
  asProcess,
  familyToProcessGroupLabel,
  processGroupOptionLabel,
  processGroupOptionsFrom,
  processesForMaterialGroups,
} from '@/lib/features/process-group';
import { BOMItemType, ITEM_TYPE_LABELS } from '@/lib/types/bom.types';
import { cn } from '@/lib/utils';

interface RawMaterial {
  id?: string;
  materialName?: string;
  materialGrade?: string;
  material?: string;
  materialGroup?: string;
  materialType?: string;
  materialDescription?: string;
  description?: string;
  density?: number;
  densityKgM3?: number;
  unitCost?: number;
  cost?: number;
  currency?: string;
  ultimateTensileStrength?: number;
  ultimate_tensile_strength?: number;
  yieldTensileStrength?: number;
  yield_tensile_strength?: number;
  shearingStrength?: number;
  shearing_strength?: number;
  astmStandard?: string;
  astm_standard?: string;
  dinStandard?: string;
  din_standard?: string;
  enStandard?: string;
  en_standard?: string;
  jisStandard?: string;
  jis_standard?: string;
}

interface RawMaterialsResponse {
  items: RawMaterial[];
}

type EnhancedBOMError = {
  category:
    | 'validation'
    | 'duplication'
    | 'hierarchy'
    | 'fileupload'
    | 'network'
    | 'permission'
    | 'business'
    | 'data';
  severity: 'low' | 'medium' | 'high' | 'critical';
  userMessage: string;
  technicalMessage?: string | undefined;
  suggestion: string;
  actionable: boolean;
  recoverable: boolean;
  helpUrl?: string | undefined;
  affectedFields?: string[] | undefined;
};

interface FileSuggestions {
  name: string;
  partNumber: string;
}

function suggestionsFor(file: File): FileSuggestions {
  const name = file.name.replace(/\.[^.]+$/, '').trim();
  return { name, partNumber: name };
}

interface PendingFile {
  id: string;
  file: File;
  result?: FileSuggestions;
  familyOverride?: string | undefined;
}

const familyToProcessLabel = familyToProcessGroupLabel;

function resolveStoredProcessLabel(
  item: { familyClassification?: string } | null | undefined,
): string {
  return familyToProcessLabel(item?.familyClassification) ?? '';
}

function resolveProcessDropdownValue(pf: PendingFile): string {
  return pf.familyOverride ?? '';
}

function categorizeBOMError(error: unknown): EnhancedBOMError {
  const err = error as Record<string, unknown>;
  const errorMessage = (
    typeof err?.message === 'string' ? err.message : ''
  ).toLowerCase();
  const statusCode = (err?.status ?? err?.code) as number | undefined;

  if (
    errorMessage.includes('validation') ||
    errorMessage.includes('required') ||
    statusCode === 400
  ) {
    return {
      category: 'validation',
      severity: 'high',
      userMessage: 'Invalid BOM Data',
      technicalMessage: err?.message as string | undefined,
      suggestion:
        'Please review all required fields and ensure values are within acceptable ranges',
      actionable: true,
      recoverable: true,
      helpUrl: '/help/bom-validation',
      affectedFields: (err?.fields as string[]) ?? [],
    };
  }

  if (
    errorMessage.includes('duplicate') ||
    errorMessage.includes('unique') ||
    statusCode === 409
  ) {
    return {
      category: 'duplication',
      severity: 'medium',
      userMessage: 'Duplicate Item Detected',
      suggestion: 'Use a different part number or update the existing item instead',
      actionable: true,
      recoverable: true,
      helpUrl: '/help/part-numbering',
    };
  }

  if (
    errorMessage.includes('parent') ||
    errorMessage.includes('hierarchy') ||
    errorMessage.includes('circular')
  ) {
    return {
      category: 'hierarchy',
      severity: 'high',
      userMessage: 'Invalid BOM Structure',
      suggestion: 'Check parent-child relationships and avoid circular dependencies',
      actionable: true,
      recoverable: true,
    };
  }

  if (
    errorMessage.includes('file') ||
    errorMessage.includes('upload') ||
    errorMessage.includes('size') ||
    errorMessage.includes('format')
  ) {
    const severity =
      errorMessage.includes('size') || errorMessage.includes('format') ? 'medium' : 'low';
    return {
      category: 'fileupload',
      severity,
      userMessage: 'File Upload Issue',
      suggestion:
        'Check file size (max 100MB) and format (PDF, DXF, DWG, STEP, STL, images)',
      actionable: true,
      recoverable: true,
    };
  }

  if (
    errorMessage.includes('permission') ||
    errorMessage.includes('forbidden') ||
    statusCode === 403
  ) {
    return {
      category: 'permission',
      severity: 'medium',
      userMessage: 'Access Denied',
      suggestion: 'Contact your administrator for BOM editing permissions',
      actionable: false,
      recoverable: false,
    };
  }

  if (
    errorMessage.includes('network') ||
    errorMessage.includes('timeout') ||
    (statusCode !== undefined && statusCode >= 500)
  ) {
    return {
      category: 'network',
      severity: 'critical',
      userMessage: 'Connection Problem',
      suggestion: 'Check your internet connection and try again',
      actionable: true,
      recoverable: true,
    };
  }

  if (
    errorMessage.includes('business') ||
    errorMessage.includes('rule') ||
    errorMessage.includes('constraint')
  ) {
    return {
      category: 'business',
      severity: 'medium',
      userMessage: 'Business Rule Violation',
      suggestion: 'Review manufacturing constraints and BOM policies',
      actionable: true,
      recoverable: true,
    };
  }

  if (errorMessage.includes('not found') || statusCode === 404) {
    return {
      category: 'data',
      severity: 'low',
      userMessage: 'Data Not Found',
      suggestion:
        'The item may have been deleted or moved. Please refresh and try again.',
      actionable: true,
      recoverable: false,
    };
  }

  return {
    category: 'data',
    severity: 'medium',
    userMessage: 'Unexpected Error',
    technicalMessage: err?.message as string | undefined,
    suggestion: 'Please try again. If the problem persists, contact support.',
    actionable: true,
    recoverable: true,
  };
}

interface BOMItemDialogProps {
  bomId: string;
  item?: any;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  parentItemId?: string | null;
  defaultItemType?: BOMItemType;
  getAutoParent?: (type: BOMItemType) => string | null;
}

const AutoBadgeFor = React.memo(function AutoBadgeFor({
  field,
  autoFilledFields,
  fieldLineage,
}: {
  field: string;
  autoFilledFields: Set<string>;
  fieldLineage: Record<string, { source: string }>;
}) {
  if (!autoFilledFields.has(field)) return null;
  const lineage = fieldLineage[field];
  if (!lineage) return null;
  if (lineage.source === 'derived') {
    return (
      <Badge
        variant="outline"
        className="text-[10px] px-1 py-0 h-4 text-primary border-primary/40 ml-1"
      >
        DERIVED
      </Badge>
    );
  }
  if (lineage.source === 'drawing') {
    return (
      <Badge
        variant="outline"
        className="text-[10px] px-1 py-0 h-4 text-primary border-primary/40 ml-1"
      >
        DRAWING
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="text-[10px] px-1 py-0 h-4 text-primary border-primary/40 ml-1"
    >
      CAD
    </Badge>
  );
});

export function BOMItemDialog({
  bomId,
  item,
  open,
  onOpenChange,
  onSuccess,
  parentItemId,
  defaultItemType,
  getAutoParent,
}: BOMItemDialogProps) {
  const queryClient = useQueryClient();

  const [materialOpen, setMaterialOpen] = useState(false);
  const [materialSearch, setMaterialSearch] = useState('');
  const [debouncedMaterialSearch, setDebouncedMaterialSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedMaterialSearch(materialSearch), 500);
    return () => clearTimeout(timer);
  }, [materialSearch]);

  const handleMaterialQueryError = async (
    error: unknown,
    endpoint: string,
    params: Record<string, unknown>,
  ): Promise<RawMaterialsResponse> => {
    const err = error as Record<string, unknown>;
    if (
      typeof err?.message === 'string' &&
      err.message.includes('failed to parse logic tree') &&
      params.search
    ) {
      const fallbackParams = { ...params };
      delete fallbackParams.search;
      return (await apiClient.get(endpoint, {
        params: fallbackParams,
      })) as RawMaterialsResponse;
    }
    if (
      typeof err?.message === 'string' &&
      (err.message.includes('Circuit breaker is OPEN') ||
        err.message.includes('does not exist') ||
        err.message.includes('column'))
    ) {
      return { items: [] };
    }
    throw error;
  };

  const materialQueryRetry = (failureCount: number, error: unknown): boolean => {
    const err = error as Record<string, unknown>;
    if (
      typeof err?.message === 'string' &&
      (err.message.includes('Circuit breaker is OPEN') ||
        err.message.includes('does not exist') ||
        err.message.includes('column'))
    ) {
      return false;
    }
    return failureCount < 2;
  };

  const {
    data: rawMaterialsData,
    isLoading: isLoadingMaterials,
    isFetching: isFetchingMaterials,
  } = useQuery<RawMaterialsResponse>({
    queryKey: ['raw-materials-names', debouncedMaterialSearch],
    queryFn: async (): Promise<RawMaterialsResponse> => {
      const endpoint = '/raw-materials/enhanced';
      const params: Record<string, unknown> = { limit: 1000 };
      if (debouncedMaterialSearch?.trim()) params.search = debouncedMaterialSearch.trim();
      try {
        return (await apiClient.get(endpoint, { params })) as RawMaterialsResponse;
      } catch (error: unknown) {
        return handleMaterialQueryError(error, endpoint, params);
      }
    },
    enabled: true,
    placeholderData: keepPreviousData,
    staleTime: 1000 * 60 * 5,
    retry: materialQueryRetry,
    retryDelay: (attemptIndex: number) => Math.min(1000 * 2 ** attemptIndex, 30000),
  });

  const materialNameOptions = useMemo((): string[] => {
    if (!rawMaterialsData?.items) return [];
    const seen = new Set<string>();
    return rawMaterialsData.items
      .map((m: RawMaterial) => (m.materialName ?? m.material ?? '').trim())
      .filter((name: string) => {
        if (!name || seen.has(name)) return false;
        seen.add(name);
        return true;
      });
  }, [rawMaterialsData]);

  const { data: processMappingsData } = useProcessCalculatorMappings();
  const processGroupOptions = useMemo(
    () => processGroupOptionsFrom(processMappingsData?.mappings),
    [processMappingsData],
  );

  const materialOptionMatches = materialNameOptions;
  const isMaterialSearchPending =
    materialSearch.trim() !== debouncedMaterialSearch.trim() || isFetchingMaterials;

  const MATERIAL_ROW_HEIGHT_PX = 36;
  const MATERIAL_LIST_HEIGHT_PX = 240;
  const MATERIAL_ROW_OVERSCAN = 6;
  const [materialListScrollTop, setMaterialListScrollTop] = useState(0);
  useEffect(() => {
    setMaterialListScrollTop(0);
  }, [materialOptionMatches]);
  const materialVisibleRange = useMemo(() => {
    const start = Math.max(
      0,
      Math.floor(materialListScrollTop / MATERIAL_ROW_HEIGHT_PX) - MATERIAL_ROW_OVERSCAN,
    );
    const count =
      Math.ceil(MATERIAL_LIST_HEIGHT_PX / MATERIAL_ROW_HEIGHT_PX) +
      MATERIAL_ROW_OVERSCAN * 2;
    const end = Math.min(materialOptionMatches.length, start + count);
    return { start, end };
  }, [materialListScrollTop, materialOptionMatches.length]);

  const [loading, setLoading] = useState(false);
  const [autoParentId, setAutoParentId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    file2d?: number;
    file3d?: number;
  }>({});
  const [boardFiles, setBoardFiles] = useState<File[]>([]);
  const [showHelp, setShowHelp] = useState<Record<string, boolean>>({});
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [autoFilledFields, setAutoFilledFields] = useState<Set<string>>(new Set());
  const [isBatchCreating, setIsBatchCreating] = useState(false);
  const lastAnalyzedHashRef = useRef<string | null>(null);
  const drawing2dAnalysisRef = useRef<Promise<void> | null>(null);
  const [isAnalyzing2d, setIsAnalyzing2d] = useState(false);
  const itemRef = useRef(item);
  type FieldLineage = { source: 'cad' | 'drawing' | 'derived'; inputs?: string[] };
  const [fieldLineage, setFieldLineage] = useState<Record<string, FieldLineage>>({});
  const [, setFieldConfidences] = useState<Record<string, number>>({});
  const [formData, setFormData] = useState({
    name: '',
    partNumber: '',
    description: '',
    itemType: defaultItemType || ('' as BOMItemType),
    quantity: 1,
    annualVolume: null as number | null,
    unit: 'pcs',
    material: '',
    materialGrade: '',
    makeBuy: 'make' as 'make' | 'buy',
    unitCost: '',
    bomLevel: '',
    volume: 0,
    weight: 0,
    maxLength: 0,
    maxWidth: 0,
    maxHeight: 0,
    surfaceArea: 0,
    sheetThicknessMm: 0,
    bendCount: 0,
    holeCount: 0,
    cutLengthMm: 0,
    pierceCount: 0,
    flatPatternAreaMm2: 0,
    processType: '',
    materialSource: '',
    materialConfidence: 0,
    coating: '',
    heatTreatment: '',
    surfaceFinishRa: 0,
    surfaceFinishConfidence: 0,
    complexity: '',
    tightestToleranceMm: 0,
    toleranceConfidence: 0,
    drawingIntelligence: null as import('@/lib/api/vave').DrawingAnalysisResult | null,
    file2d: null as File | null,
    file3d: null as File | null,
  });

  const formDataRef = useRef(formData);
  formDataRef.current = formData;

  const [processSource, setProcessSource] = useState<'user' | 'material' | null>(null);
  const [materialProcessChoices, setMaterialProcessChoices] = useState<string[]>([]);
  const { data: processMaterialLinks } = useQuery<
    Array<{ processGroup: string; materialGroup: string }>
  >({
    queryKey: ['process-material-groups'],
    queryFn: () => apiClient.get('/raw-materials/process-material-groups'),
    staleTime: 1000 * 60 * 30,
  });

  useEffect(() => {
    itemRef.current = item;
  }, [item]);

  const calculateCompletionPercentage = () => {
    const requiredFields = ['name', 'partNumber', 'quantity', 'annualVolume', 'itemType'];
    const optionalFields = ['description', 'material', 'weight'];
    let completed = 0;
    let total = requiredFields.length + optionalFields.length;

    requiredFields.forEach((field) => {
      if (
        formData[field as keyof typeof formData] &&
        String(formData[field as keyof typeof formData]).trim()
      ) {
        completed += 2;
      }
      total += 1;
    });
    optionalFields.forEach((field) => {
      if (
        formData[field as keyof typeof formData] &&
        String(formData[field as keyof typeof formData]).trim()
      ) {
        completed += 1;
      }
    });
    return Math.round((completed / total) * 100);
  };

  const validationStatus = useMemo(() => {
    const errors: Record<string, string> = {};

    if (!formData.name.trim()) {
      errors.name = 'Item name is required';
    } else if (formData.name.length < 3) {
      errors.name = 'Name must be at least 3 characters';
    } else if (formData.name.length > 100) {
      errors.name = 'Name must not exceed 100 characters';
    }

    if (!formData.partNumber.trim()) {
      if (!isSpecification(formData.itemType))
        errors.partNumber = 'Part number is required';
    } else if (formData.partNumber.length < 2) {
      errors.partNumber = 'Part number must be at least 2 characters';
    } else if (formData.partNumber.length > 50) {
      errors.partNumber = 'Part number must not exceed 50 characters';
    }

    if (formData.quantity <= 0) {
      errors.quantity = 'Quantity must be greater than 0';
    } else if (formData.quantity > 10000) {
      errors.quantity = 'Quantity seems unusually high. Please verify.';
    }

    if (formData.annualVolume == null) {
      if (!isSpecification(formData.itemType))
        errors.annualVolume =
          'Annual volume is required — it sets batch size and route economics';
    } else if (formData.annualVolume <= 0) {
      errors.annualVolume = 'Annual volume must be greater than 0';
    } else if (formData.annualVolume > 10000000) {
      errors.annualVolume = 'Annual volume seems extremely high. Please verify.';
    }

    if ((formData.itemType as string) === '') {
      errors.itemType = 'Type is required';
    }

    if (formData.weight && formData.weight < 0) {
      errors.weight = 'Weight cannot be negative';
    } else if (formData.weight && formData.weight > 10000) {
      errors.weight = 'Weight seems extremely high for a component';
    }

    if (formData.maxLength && formData.maxLength < 0)
      errors.maxLength = 'Length cannot be negative';
    if (formData.maxWidth && formData.maxWidth < 0)
      errors.maxWidth = 'Width cannot be negative';
    if (formData.maxHeight && formData.maxHeight < 0)
      errors.maxHeight = 'Height cannot be negative';
    if (formData.surfaceArea && formData.surfaceArea < 0)
      errors.surfaceArea = 'Surface area cannot be negative';

    const unitCostNum = parseFloat(formData.unitCost) || 0;
    if (formData.makeBuy === 'buy' && (!formData.unitCost || unitCostNum <= 0)) {
      errors.unitCost = 'Unit cost is required for purchased items';
    } else if (formData.makeBuy === 'buy' && unitCostNum > 1000000) {
      errors.unitCost = 'Unit cost seems extremely high. Please verify.';
    }

    if (formData.file2d && formData.file2d.size > 100 * 1024 * 1024) {
      errors.file2d = 'File size must be less than 100MB';
    }

    if (formData.file3d && formData.file3d.size > 25 * 1024 * 1024) {
      errors.file3d = 'File size must be less than 25MB';
    }

    return {
      errors,
      isValid: Object.keys(errors).length === 0,
      completionPercentage: calculateCompletionPercentage(),
    };
  }, [formData]);

  const validationErrors = validationStatus.errors;

  const populateFormFromResult = useCallback((r: FileSuggestions) => {
    const filled = new Set<string>();
    setFormData((prev) => {
      const patch: Partial<typeof prev> = {};
      if (!prev.name) {
        patch.name = r.name;
        filled.add('name');
      }
      if (!prev.partNumber) {
        patch.partNumber = r.partNumber;
        filled.add('partNumber');
      }
      return { ...prev, ...patch };
    });
    setAutoFilledFields(filled);
  }, []);

  const handleFamilyOverrideChange = useCallback(
    (pf: PendingFile, value: string) => {
      if (value === resolveProcessDropdownValue(pf)) return;
      const label = value;
      const nextItem: PendingFile = { ...pf, familyOverride: label };
      setPendingFiles((prev) => prev.map((p) => (p.id === pf.id ? nextItem : p)));
      if (pf.id === activeFileId) {
        setFormData((prevForm) => ({ ...prevForm, processType: label ?? '' }));
        setAutoFilledFields((prev) => {
          const s = new Set(prev);
          s.delete('processType');
          return s;
        });
      }
    },
    [activeFileId],
  );

  const selectProcess = useCallback(
    (value: string, source: 'user' | 'material') => {
      setProcessSource(source);
      setFormData((prev) => ({ ...prev, processType: value }));
      setAutoFilledFields((prev) => {
        const s = new Set(prev);
        s.delete('processType');
        return s;
      });
      for (const pf of pendingFiles) {
        if (!/\.(dxf|dwg)$/i.test(pf.file.name)) handleFamilyOverrideChange(pf, value);
      }
    },
    [pendingFiles, handleFamilyOverrideChange],
  );

  const materialGroupsByName = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const m of rawMaterialsData?.items ?? []) {
      const name = (m.materialName ?? m.material ?? '').trim();
      if (!name || !m.materialGroup) continue;
      (map.get(name) ?? map.set(name, new Set()).get(name)!).add(m.materialGroup);
    }
    return map;
  }, [rawMaterialsData]);

  const applyMaterialProcess = useCallback(
    (name: string) => {
      const candidates = processesForMaterialGroups(
        [...(materialGroupsByName.get(name) ?? [])],
        processMaterialLinks ?? [],
        processGroupOptions,
      );
      setMaterialProcessChoices(candidates.length > 1 ? candidates : []);
      if (processSource === 'user') return;
      if (candidates.length !== 1) return;
      if (formDataRef.current.processType === candidates[0]) return;
      selectProcess(candidates[0]!, 'material');
    },
    [
      materialGroupsByName,
      processMaterialLinks,
      processGroupOptions,
      processSource,
      selectProcess,
    ],
  );

  const handleFileDrop = useCallback(
    (dropped: File[]) => {
      if (!dropped.length) return;
      const board = dropped.filter((f) => isBoardSetFile(f.name));
      if (board.length)
        setBoardFiles((prev) => [
          ...prev.filter((p) => !board.some((b) => b.name === p.name)),
          ...board,
        ]);
      const acceptedFiles = dropped.filter((f) => !isBoardSetFile(f.name));
      if (!acceptedFiles.length) return;
      const isDxfFile = (f: File) => /\.(dxf|dwg)$/i.test(f.name);
      const dxfFiles = acceptedFiles.filter(isDxfFile);
      const modelFiles = acceptedFiles.filter((f) => !isDxfFile(f));

      const dxfItems: PendingFile[] = dxfFiles.map((f) => ({
        id: crypto.randomUUID(),
        file: f,
      }));

      const isFirstBatch = pendingFiles.length === 0;
      const chosen = formDataRef.current.processType;
      const modelItems: PendingFile[] = modelFiles.map((f) => ({
        id: crypto.randomUUID(),
        file: f,
        result: suggestionsFor(f),
        ...(chosen ? { familyOverride: chosen } : {}),
      }));

      setPendingFiles((prev) => [...prev, ...dxfItems, ...modelItems]);

      if (modelFiles.length > 0) {
        if (isFirstBatch && modelFiles[0]) {
          setFormData((prev) => ({ ...prev, file3d: modelFiles[0] ?? null }));
          setActiveFileId(modelItems[0]!.id);
        }
        if (isFirstBatch && modelItems[0]?.result)
          populateFormFromResult(modelItems[0].result);
      }
    },
    [pendingFiles.length, populateFormFromResult],
  );

  const removePendingFile = useCallback(
    (id: string) => {
      setPendingFiles((prev) => {
        const next = prev.filter((pf) => pf.id !== id);
        if (activeFileId === id) {
          const nextReady = next[0];
          if (nextReady?.result) {
            setActiveFileId(nextReady.id);
            populateFormFromResult(nextReady.result);
          } else {
            setActiveFileId(null);
            setAutoFilledFields(new Set());
          }
        }
        return next;
      });
    },
    [activeFileId, populateFormFromResult],
  );

  const handleFileRejected = useCallback((rejections: FileRejection[]) => {
    const message = describeRejection(
      rejections.map((r) => ({
        name: r.file.name,
        tooLarge: r.errors.some((e) => e.code === 'file-too-large'),
      })),
      100,
    );
    toast.error(message.title, { description: message.description, duration: 10000 });
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: handleFileDrop,
    onDropRejected: handleFileRejected,
    accept: {
      'application/octet-stream': [
        '.step',
        '.stp',
        '.stl',
        '.x_t',
        '.x_b',
        '.dxf',
        '.dwg',
        ...BOARD_SET_ACCEPT,
      ],
      'model/stl': ['.stl'],
    },
    maxSize: 100 * 1024 * 1024,
    multiple: true,
    noClick: false,
  });

  useEffect(() => {
    if (!item && getAutoParent) {
      setAutoParentId(getAutoParent(formData.itemType));
    }

    let bomLevel = '';
    switch (formData.itemType) {
      case BOMItemType.ASSEMBLY:
        bomLevel = 'L0';
        break;
      case BOMItemType.SUB_ASSEMBLY:
        bomLevel = 'L1';
        break;
      case BOMItemType.CHILD_PART:
        bomLevel = 'L2';
        break;
      case BOMItemType.SPECIFICATION:
        bomLevel = 'L2';
        break;
      default:
        bomLevel = '';
    }

    if (formData.bomLevel !== bomLevel) {
      setFormData((prev) => ({ ...prev, bomLevel }));
    }
  }, [formData.itemType, getAutoParent, item, formData.bomLevel]);

  useEffect(() => {
    if (item) {
      setFormData({
        name: item.name || '',
        partNumber: item.partNumber || '',
        description: item.description || '',
        itemType: item.itemType || BOMItemType.ASSEMBLY,
        quantity: item.quantity || 1,
        annualVolume: item.annualVolume ?? null,
        unit: item.unit || 'pcs',
        material: item.material || '',
        materialGrade: item.materialGrade || '',
        makeBuy: item.makeBuy || 'make',
        unitCost: item.unitCost ? item.unitCost.toString() : '',
        bomLevel: item.bomLevel || 'L0',
        volume: item.volume || 0,
        weight: item.weight || 0,
        maxLength: item.maxLength || 0,
        maxWidth: item.maxWidth || 0,
        maxHeight: item.maxHeight || 0,
        surfaceArea: item.surfaceArea || 0,
        sheetThicknessMm: (item as any).sheetThicknessMm || 0,
        bendCount: (item as any).bendCount || 0,
        holeCount: (item as any).holeCount || 0,
        cutLengthMm: (item as any).cutLengthMm || 0,
        pierceCount: (item as any).pierceCount || 0,
        flatPatternAreaMm2: (item as any).flatPatternAreaMm2 || 0,
        processType:
          asProcess(item.scenarioOverrides?.['processGroup'] as string | undefined) ||
          resolveStoredProcessLabel(item),
        materialSource: (item as any).materialSource || '',
        materialConfidence: (item as any).materialConfidence || 0,
        coating: (item as any).coating || '',
        heatTreatment: (item as any).heatTreatment || '',
        surfaceFinishRa: (item as any).surfaceFinishRa || 0,
        surfaceFinishConfidence: (item as any).surfaceFinishConfidence || 0,
        complexity: (item as any).complexity || '',
        tightestToleranceMm: (item as any).tightestToleranceMm || 0,
        toleranceConfidence: (item as any).toleranceConfidence || 0,
        drawingIntelligence: (item as any).drawingIntelligence || null,
        file2d: null,
        file3d: null,
      });
    } else {
      setFormData({
        name: '',
        partNumber: '',
        description: '',
        itemType: defaultItemType || ('' as BOMItemType),
        quantity: 1,
        annualVolume: null,
        unit: 'pcs',
        material: '',
        materialGrade: '',
        makeBuy: 'make',
        unitCost: '',
        bomLevel: '',
        volume: 0,
        weight: 0,
        maxLength: 0,
        maxWidth: 0,
        maxHeight: 0,
        surfaceArea: 0,
        sheetThicknessMm: 0,
        bendCount: 0,
        holeCount: 0,
        cutLengthMm: 0,
        pierceCount: 0,
        flatPatternAreaMm2: 0,
        processType: '',
        materialSource: '',
        materialConfidence: 0,
        coating: '',
        heatTreatment: '',
        surfaceFinishRa: 0,
        surfaceFinishConfidence: 0,
        complexity: '',
        tightestToleranceMm: 0,
        toleranceConfidence: 0,
        drawingIntelligence: null,
        file2d: null,
        file3d: null,
      });
    }
    setProcessSource(null);
    setMaterialProcessChoices([]);
    setPendingFiles([]);
    setBoardFiles([]);
    setActiveFileId(null);
    setAutoFilledFields(new Set());
    lastAnalyzedHashRef.current = null;
    setFieldLineage({});
    setFieldConfidences({});
  }, [item, open, defaultItemType]);

  useEffect(() => {
    const file = formData.file2d;
    if (!file) return;
    const fileKey = `${file.name}-${file.size}-${file.lastModified}`;
    if (fileKey === lastAnalyzedHashRef.current) return;
    lastAnalyzedHashRef.current = fileKey;

    const ext = file.name.toLowerCase();
    const is2dSupported =
      ext.endsWith('.png') ||
      ext.endsWith('.jpg') ||
      ext.endsWith('.jpeg') ||
      ext.endsWith('.pdf') ||
      ext.endsWith('.tiff') ||
      ext.endsWith('.tif') ||
      ext.endsWith('.bmp') ||
      ext.endsWith('.webp');
    if (!is2dSupported) return;

    const mediaType = ext.endsWith('.pdf')
      ? 'application/pdf'
      : ext.endsWith('.jpg') || ext.endsWith('.jpeg')
        ? 'image/jpeg'
        : ext.endsWith('.tiff') || ext.endsWith('.tif')
          ? 'image/tiff'
          : ext.endsWith('.bmp')
            ? 'image/bmp'
            : ext.endsWith('.webp')
              ? 'image/webp'
              : 'image/png';

    const extract = async () => {
      setIsAnalyzing2d(true);
      try {
        const imageBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const base64Part = (reader.result as string).split(',')[1];
            if (base64Part === undefined) {
              reject(new Error('Failed to read file as base64 data URL'));
              return;
            }
            resolve(base64Part);
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        const res = await fetch('/api/vave/drawing-analysis', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64,
            mediaType,
            partNumber: formData.partNumber,
          }),
        });
        if (!res.ok) {
          const body = await res
            .json()
            .catch(() => ({ error: 'Drawing analysis failed' }));
          if (res.status === 415 || res.status === 422) {
            toast.warning('Drawing analysis skipped', {
              description: body.detail ?? body.error,
            });
            return;
          }
          throw new Error(
            body.detail ?? body.error ?? `Drawing analysis failed (${res.status})`,
          );
        }
        const result: DrawingAnalysisResult = await res.json();

        const filled = new Set<string>();

        setFormData((prev) => {
          const patch: Partial<typeof prev> = {};

          const mat = result.material ?? '';
          if (mat && !/^(unknown|not\s*specified|none|n\/?a)$/i.test(mat.trim())) {
            patch.material = mat;
            patch.materialSource = 'drawing';
            patch.materialConfidence = result.material_confidence ?? 0.5;
            filled.add('material');
          }

          const d = result.dimensions_mm ?? { L: 0, W: 0, H: 0 };
          if (!prev.maxLength && d.L > 0) {
            patch.maxLength = d.L;
            filled.add('maxLength');
          }
          if (!prev.maxWidth && d.W > 0) {
            patch.maxWidth = d.W;
            filled.add('maxWidth');
          }
          if (!prev.maxHeight && d.H > 0) {
            patch.maxHeight = d.H;
            filled.add('maxHeight');
          }

          if ((result.sheet_thickness_mm ?? 0) > 0 && !prev.sheetThicknessMm) {
            patch.sheetThicknessMm = result.sheet_thickness_mm;
            filled.add('sheetThicknessMm');
          }
          if ((result.bend_count ?? 0) > 0 && !prev.bendCount) {
            patch.bendCount = result.bend_count;
            filled.add('bendCount');
          }

          if (result.coating && result.coating !== 'None') {
            patch.coating = result.coating;
            filled.add('coating');
          }
          if (result.heat_treatment && result.heat_treatment !== 'None') {
            patch.heatTreatment = result.heat_treatment;
            filled.add('heatTreatment');
          }
          if ((result.surface_finish_ra ?? 0) > 0) {
            patch.surfaceFinishRa = result.surface_finish_ra;
            patch.surfaceFinishConfidence = result.surface_finish_confidence ?? 0;
            filled.add('surfaceFinishRa');
          }
          if (result.complexity) {
            patch.complexity = result.complexity;
            filled.add('complexity');
          }
          if ((result.tightest_tolerance_mm ?? 0) > 0) {
            patch.tightestToleranceMm = result.tightest_tolerance_mm;
            patch.toleranceConfidence = result.tolerance_confidence ?? 0;
            filled.add('tightestToleranceMm');
          }
          patch.drawingIntelligence = result;
          filled.add('drawingIntelligence');

          return { ...prev, ...patch };
        });

        setAutoFilledFields((prev) => {
          const s = new Set(prev);
          filled.forEach((f) => s.add(f));
          return s;
        });
        setFieldLineage((prev) => {
          const next = { ...prev };
          filled.forEach((f) => {
            next[f] = { source: 'drawing' };
          });
          return next;
        });
        setFieldConfidences((prev) => {
          const next = { ...prev };
          if (filled.has('material'))
            next['material'] = result.material_confidence ?? 0.5;
          if (filled.has('sheetThicknessMm'))
            next['sheetThicknessMm'] = result.sheet_thickness_confidence ?? 0.5;
          if (filled.has('maxLength')) next['maxLength'] = 0.6;
          if (filled.has('maxWidth')) next['maxWidth'] = 0.6;
          if (filled.has('maxHeight')) next['maxHeight'] = 0.6;
          if (filled.has('bendCount')) next['bendCount'] = 0.7;
          if (filled.has('surfaceFinishRa'))
            next['surfaceFinishRa'] = result.surface_finish_confidence ?? 0.5;
          if (filled.has('tightestToleranceMm'))
            next['tightestToleranceMm'] = result.tolerance_confidence ?? 0.5;
          if (filled.has('coating'))
            next['coating'] = result.drawing_intelligence_confidence ?? 0.7;
          return next;
        });
        if (
          result.material_confidence != null &&
          result.material_confidence < 0.6 &&
          result.material &&
          result.material !== 'Unknown'
        ) {
          toast.warning('Low-confidence material extraction', {
            description: `"${result.material}" extracted from drawing with ${Math.round(result.material_confidence * 100)}% confidence. Verify before saving.`,
            duration: 6000,
          });
        }
        if (filled.size > 0) {
          toast.success(
            `Auto-filled ${filled.size} field${filled.size > 1 ? 's' : ''} from 2D drawing`,
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        console.error('Drawing analysis error:', err);
        toast.error('Drawing analysis failed', {
          description: msg,
          duration: 6000,
        });
      } finally {
        setIsAnalyzing2d(false);
        drawing2dAnalysisRef.current = null;
      }
    };

    const promise = extract();
    drawing2dAnalysisRef.current = promise;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.file2d]);

  useEffect(() => {
    const densityKey = formData.materialGrade || formData.material;
    if (!formData.volume || !densityKey) return;
    if (formData.weight && !autoFilledFields.has('weight')) return;

    const controller = new AbortController();
    const recalculate = async () => {
      try {
        const result = await apiClient.get<{ densityGCm3: number | null }>(
          `/bom-items/material-density?grade=${encodeURIComponent(densityKey)}`,
        );
        if (!result?.densityGCm3 || result.densityGCm3 < 0.5) return;
        if (controller.signal.aborted) return;
        const computed = parseFloat(
          ((formData.volume / 1e6) * result.densityGCm3).toFixed(4),
        );
        setFormData((prev) => ({ ...prev, weight: computed }));
        setAutoFilledFields((prev) => {
          const s = new Set(prev);
          s.add('weight');
          return s;
        });
        setFieldLineage((prev) => ({
          ...prev,
          weight: {
            source: 'derived',
            inputs: ['volume', formData.materialGrade ? 'materialGrade' : 'material'],
          },
        }));
        const storedWeight = itemRef.current?.weight ?? 0;
        if (storedWeight > 0 && Math.abs(computed - storedWeight) / storedWeight > 0.25) {
          toast.warning('Derived weight mismatch', {
            description: `Calculated weight (${computed.toFixed(3)} kg) differs from BOM record (${storedWeight.toFixed(3)} kg) by ${Math.round((Math.abs(computed - storedWeight) / storedWeight) * 100)}%. Check material density or BOM entry.`,
            duration: 8000,
          });
        }
      } catch {
        // Network error — silently ignore
      }
    };

    recalculate();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.volume, formData.materialGrade, formData.material]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validationStatus.isValid) {
      toast.error('Please fix validation errors before saving', {
        description: 'Check highlighted fields and try again',
        duration: 5000,
      });
      return;
    }

    if (drawing2dAnalysisRef.current) {
      await drawing2dAnalysisRef.current;
    }
    const latestFormData = formDataRef.current;

    setLoading(true);

    try {
      const finalParentId = parentItemId !== undefined ? parentItemId : autoParentId;

      const payload = {
        bomId,
        name: formData.name,
        partNumber: formData.partNumber,
        description: formData.description || undefined,
        itemType: formData.itemType,
        parentItemId: finalParentId || undefined,
        quantity: formData.quantity,
        annualVolume: formData.annualVolume ?? undefined,
        unit: formData.unit,
        material: formData.material || undefined,
        materialGrade: formData.materialGrade || undefined,
        bomLevel: formData.bomLevel,
        makeBuy: formData.makeBuy,
        unitCost:
          formData.makeBuy === 'buy' ? parseFloat(formData.unitCost) || 0 : undefined,
        weight: formData.weight || undefined,
        maxLength: formData.maxLength || undefined,
        maxWidth: formData.maxWidth || undefined,
        maxHeight: formData.maxHeight || undefined,
        surfaceArea: formData.surfaceArea || undefined,
        volume: formData.volume || undefined,
        materialSource: formData.materialSource || undefined,
        materialConfidence: formData.materialConfidence || undefined,
        sheetThicknessMm: formData.sheetThicknessMm || undefined,
        bendCount: formData.bendCount || undefined,
        holeCount: formData.holeCount || undefined,
        cutLengthMm: formData.cutLengthMm || undefined,
        pierceCount: formData.pierceCount || undefined,
        flatPatternAreaMm2: formData.flatPatternAreaMm2 || undefined,
        coating: latestFormData.coating || undefined,
        heatTreatment: latestFormData.heatTreatment || undefined,
        surfaceFinishRa: latestFormData.surfaceFinishRa || undefined,
        surfaceFinishConfidence: latestFormData.surfaceFinishConfidence || undefined,
        complexity: latestFormData.complexity || undefined,
        tightestToleranceMm: latestFormData.tightestToleranceMm || undefined,
        toleranceConfidence: latestFormData.toleranceConfidence || undefined,
        drawingIntelligence: latestFormData.drawingIntelligence ?? undefined,
      };

      let itemId: string;

      if (item) {
        await updateBOMItem(item.id, payload);
        itemId = item.id;
        toast.success(`"${formData.name}" updated successfully`, {
          description: 'BOM item has been updated with your changes',
          duration: 4000,
        });
      } else {
        const newItem = await createBOMItem(payload);
        itemId = newItem.id;
        toast.success(`"${formData.name}" added to BOM`, {
          description: 'New item is now part of your Bill of Materials',
          duration: 4000,
        });
      }

      await apiClient.patch(`/bom-items/${itemId}/scenario-overrides`, {
        processGroup: formData.processType || null,
      });

      const dxfPending = pendingFiles.find((pf) => /\.(dxf|dwg)$/i.test(pf.file.name));
      if (formData.file2d || formData.file3d || dxfPending || boardFiles.length > 0) {
        const formDataUpload = new FormData();
        const fileNames: string[] = [];
        for (const board of boardFiles) formDataUpload.append('fileBoard', board);
        if (boardFiles.length > 0)
          fileNames.push(
            boardFiles.length === 1
              ? boardFiles[0]!.name
              : `${boardFiles.length} board files`,
          );

        if (dxfPending) {
          formDataUpload.append('file2d', dxfPending.file);
          fileNames.push(dxfPending.file.name);
        } else if (formData.file2d) {
          formDataUpload.append('file2d', formData.file2d);
          fileNames.push(formData.file2d.name);
        }
        if (formData.file3d) {
          formDataUpload.append('file3d', formData.file3d);
          fileNames.push(formData.file3d.name);
        }

        try {
          setUploadProgress({ file2d: 0, file3d: 0 });
          await apiClient.uploadFiles(`/bom-items/${itemId}/files`, formDataUpload);
          setUploadProgress({ file2d: 100, file3d: 100 });
          toast.success('Files uploaded successfully', {
            description: `${fileNames.join(', ')} attached to ${formData.name}`,
            duration: 4000,
          });
        } catch (uploadError: unknown) {
          const errorInfo = categorizeBOMError(uploadError);
          const baseMessage = `Item saved but file upload ${errorInfo.recoverable ? 'failed' : 'was blocked'}`;

          toast.error(baseMessage, {
            description: errorInfo.suggestion,
            duration: errorInfo.severity === 'critical' ? 10000 : 7000,
            action: errorInfo.recoverable
              ? {
                  label: 'Retry Upload',
                  onClick: async () => {
                    try {
                      await apiClient.uploadFiles(
                        `/bom-items/${itemId}/files`,
                        formDataUpload,
                      );
                      toast.success('Files uploaded successfully on retry');
                    } catch {
                      toast.error('Upload failed again. Please try manually later.');
                    }
                  },
                }
              : undefined,
          });

          setUploadProgress({});
        }
      }

      await queryClient.invalidateQueries({ queryKey: ['bom-items', 'list', bomId] });
      await queryClient.invalidateQueries({ queryKey: ['bom-items', 'detail', itemId] });
      onOpenChange(false);
      onSuccess?.();
    } catch (error: unknown) {
      const errorInfo = categorizeBOMError(error);
      const toastOptions: Parameters<typeof toast.error>[1] & {
        action?: { label: string; onClick: () => void };
      } = {
        description: errorInfo.suggestion,
        duration: errorInfo.severity === 'critical' ? 10000 : 7000,
      };

      if (errorInfo.actionable && errorInfo.recoverable) {
        switch (errorInfo.category) {
          case 'validation':
            toastOptions.action = {
              label: 'Show Help',
              onClick: () => {
                if (errorInfo.helpUrl) {
                  window.open(errorInfo.helpUrl, '_blank');
                } else {
                  setShowHelp((prev) => ({ ...prev, validation: true }));
                }
              },
            };
            break;
          case 'duplication':
            toastOptions.action = {
              label: 'Generate New Part#',
              onClick: () => {
                const timestamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
                const randomSuffix = Math.random()
                  .toString(36)
                  .substring(2, 5)
                  .toUpperCase();
                setFormData((prev) => ({
                  ...prev,
                  partNumber: `${prev.partNumber || 'PT'}-${timestamp}-${randomSuffix}`,
                }));
                toast.info(
                  'New part number generated. Please review and adjust as needed.',
                );
              },
            };
            break;
          case 'network':
            toastOptions.action = {
              label: 'Retry Save',
              onClick: () => handleSubmit(e),
            };
            break;
        }
      }

      toast.error(errorInfo.userMessage, toastOptions);
    } finally {
      setLoading(false);
      setUploadProgress({});
    }
  };

  const toggleHelp = (field: string) => {
    setShowHelp((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const handleBatchCreate = async () => {
    const readyFiles = pendingFiles.filter((pf) => pf.result);
    if (!readyFiles.length) return;
    setIsBatchCreating(true);
    const endProtectedJob = beginProtectedJob('bom-batch-create');

    const finalParentId = parentItemId !== undefined ? parentItemId : autoParentId;
    let successCount = 0;

    for (const pf of readyFiles) {
      try {
        populateFormFromResult(pf.result!);
        const r = pf.result!;
        const payload = {
          bomId,
          name: r.name,
          partNumber: r.partNumber,
          itemType: formData.itemType,
          parentItemId: finalParentId || undefined,
          quantity: 1,
          unit: 'pcs',
          makeBuy: formData.makeBuy,
        };
        const newItem = await createBOMItem(payload);
        const fileProcess = resolveProcessDropdownValue(pf);
        if (fileProcess) {
          await apiClient.patch(`/bom-items/${newItem.id}/scenario-overrides`, {
            processGroup: fileProcess,
          });
        }

        const uploadForm = new FormData();
        uploadForm.append('file3d', pf.file);
        try {
          await apiClient.uploadFiles(`/bom-items/${newItem.id}/files`, uploadForm);
        } catch (_) {
          /* file upload failure is non-fatal */
        }

        successCount++;
        toast.success(`Created: ${r.name}`);
      } catch (err: any) {
        toast.error(`Failed to create item from ${pf.file.name}`, {
          description: err?.message ?? 'Unknown error',
          duration: 5000,
        });
      }
    }
    endProtectedJob();

    await queryClient.invalidateQueries({ queryKey: ['bom-items', 'list', bomId] });
    setIsBatchCreating(false);
    if (successCount > 0) {
      onSuccess?.();
      onOpenChange(false);
    }
  };

  const AutoBadge = useCallback(
    ({ field }: { field: string }) => (
      <AutoBadgeFor
        field={field}
        autoFilledFields={autoFilledFields}
        fieldLineage={fieldLineage}
      />
    ),
    [autoFilledFields, fieldLineage],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[780px] w-[95vw] h-[90vh] flex flex-col overflow-hidden p-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b shrink-0">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <DialogTitle className="flex items-center gap-2">
                  <Package className="h-5 w-5" />
                  {item ? 'Edit BOM Item' : 'Create BOM Item'}
                </DialogTitle>
                <DialogDescription className="mt-1">
                  {item
                    ? 'Update item details and specifications'
                    : 'Add a new item to the Bill of Materials'}
                </DialogDescription>
              </div>

              {!item && (
                <div className="text-right">
                  <div className="text-sm font-medium text-muted-foreground">
                    Completion
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <Progress
                      value={validationStatus.completionPercentage}
                      className="w-16 h-2"
                    />
                    <span className="text-xs text-muted-foreground">
                      {validationStatus.completionPercentage}%
                    </span>
                  </div>
                </div>
              )}
            </div>

            {Object.keys(validationErrors).length > 0 && (
              <Alert variant="destructive" className="py-2">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-sm">Please fix validation errors</AlertTitle>
                <AlertDescription className="text-xs mt-1">
                  {Object.keys(validationErrors).length} field
                  {Object.keys(validationErrors).length !== 1 ? 's' : ''} need attention
                  before saving
                </AlertDescription>
              </Alert>
            )}
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <div className="grid gap-5">
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-2">
                    <Package className="h-4 w-4" />
                    3D Model (STEP) · 2D drawing (DXF, DWG) · Board files (Gerber)
                    {pendingFiles.length + boardFiles.length > 0 && (
                      <Badge variant="secondary" className="text-xs ml-1">
                        {pendingFiles.length + boardFiles.length} file
                        {pendingFiles.length + boardFiles.length !== 1 ? 's' : ''}
                      </Badge>
                    )}
                  </Label>
                  <span className="text-[11px] text-muted-foreground">
                    Upload to auto-fill BOM fields
                  </span>
                </div>
                <div
                  {...getRootProps()}
                  className={cn(
                    'border-2 border-dashed rounded-lg p-4 transition-colors cursor-pointer',
                    isDragActive
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:border-primary/60 hover:bg-muted/30',
                  )}
                >
                  <input {...getInputProps()} />
                  {pendingFiles.length === 0 && boardFiles.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 text-muted-foreground py-2">
                      <Package className="h-7 w-7 opacity-50" />
                      <p className="text-sm font-medium">
                        {isDragActive
                          ? 'Drop files here…'
                          : 'Drop STEP (.step / .stp), STL or Parasolid models, DXF / DWG drawings, or click to browse'}
                      </p>
                      <p className="text-xs">
                        Multiple files supported · 100 MB max each · STEP is analysed by
                        the CAD engine and fills the form · DXF/DWG are stored as the
                        drawing only (not analysed)
                      </p>
                      <p className="text-xs">
                        Circuit board? Drop its Gerber set (layers, drill file, Pick
                        Place) or one .zip of it: it is kept with the part and read when
                        the part is analysed.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
                      {pendingFiles.map((pf) => (
                        <div
                          key={pf.id}
                          onClick={() => {
                            setActiveFileId(pf.id);
                            if (pf.result) {
                              setAutoFilledFields(new Set());
                              populateFormFromResult(pf.result);
                            }
                          }}
                          className={cn(
                            'flex items-center gap-2 px-3 py-2 rounded-md cursor-pointer transition-colors select-none',
                            pf.id === activeFileId
                              ? 'bg-primary/10 border border-primary/30'
                              : 'hover:bg-muted',
                          )}
                        >
                          <CheckCircle className="h-3 w-3 text-green-500 shrink-0" />
                          <span className="text-sm truncate flex-1 min-w-0">
                            {pf.file.name}
                          </span>
                          <span className="text-xs text-muted-foreground shrink-0">
                            {(pf.file.size / 1024 / 1024).toFixed(1)} MB
                          </span>
                          {/\.(dxf|dwg)$/i.test(pf.file.name) && (
                            <Badge variant="outline" className="text-xs shrink-0">
                              DXF Drawing
                            </Badge>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removePendingFile(pf.id);
                            }}
                            className="ml-1 shrink-0 text-muted-foreground hover:text-foreground"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      {boardFiles.length > 0 && (
                        <div className="rounded-md border border-dashed px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium">Board files</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setBoardFiles([]);
                              }}
                              className="text-xs text-muted-foreground hover:text-foreground"
                            >
                              Remove all
                            </button>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {boardFiles.map((b) => (
                              <Badge
                                key={b.name}
                                variant="outline"
                                className="gap-1 text-xs font-normal"
                              >
                                {b.name}
                                <button
                                  type="button"
                                  aria-label={`Remove ${b.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setBoardFiles((prev) => prev.filter((p) => p !== b));
                                  }}
                                  className="text-muted-foreground hover:text-foreground"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Kept with the part; the board is measured when the part is
                            analysed, which starts by itself.
                          </p>
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground pt-1 px-1">
                        Click a file to load its properties · Drop more files to add
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="name" className="flex items-center">
                    Name * <AutoBadge field="name" />
                  </Label>
                  <Input
                    id="name"
                    placeholder="e.g., Cylinder Head Assembly"
                    value={formData.name}
                    onChange={(e) => {
                      setFormData({ ...formData, name: e.target.value });
                      setAutoFilledFields((prev) => {
                        const s = new Set(prev);
                        s.delete('name');
                        return s;
                      });
                    }}
                    className={
                      validationErrors.name ? 'border-red-500 focus:border-red-500' : ''
                    }
                    required
                  />
                  {validationErrors.name && (
                    <div className="flex items-center gap-1 text-xs text-red-600">
                      <XCircle className="h-3 w-3" />
                      <span>{validationErrors.name}</span>
                    </div>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="partNumber" className="flex items-center">
                    {isSpecification(formData.itemType)
                      ? 'Document Number'
                      : 'Part Number *'}{' '}
                    <AutoBadge field="partNumber" />
                  </Label>
                  <Input
                    id="partNumber"
                    placeholder="e.g., CH-2024-001"
                    value={formData.partNumber}
                    onChange={(e) => {
                      setFormData({ ...formData, partNumber: e.target.value });
                      setAutoFilledFields((prev) => {
                        const s = new Set(prev);
                        s.delete('partNumber');
                        return s;
                      });
                    }}
                    className={
                      validationErrors.partNumber
                        ? 'border-red-500 focus:border-red-500'
                        : ''
                    }
                    required
                  />
                  {validationErrors.partNumber && (
                    <div className="flex items-center gap-1 text-xs text-red-600">
                      <XCircle className="h-3 w-3" />
                      <span>{validationErrors.partNumber}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="material" className="flex items-center">
                    Material <AutoBadge field="material" />
                  </Label>
                  <Popover open={materialOpen} onOpenChange={setMaterialOpen}>
                    <PopoverTrigger asChild>
                      <div className="relative">
                        <Input
                          id="material"
                          value={formData.material || ''}
                          onChange={(e) => {
                            const value = e.target.value;
                            setFormData((prev) => ({
                              ...prev,
                              material: value,
                              materialGrade: '',
                            }));
                            setMaterialSearch(value);
                            if (!value.trim()) setMaterialProcessChoices([]);
                            if (!materialOpen) setMaterialOpen(true);
                          }}
                          onFocus={() => {
                            setMaterialOpen(true);
                            setMaterialSearch(formData.material || '');
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMaterialOpen(true);
                          }}
                          placeholder="Type or select material..."
                          className="pr-10"
                        />
                        <span className="absolute right-0 top-0 h-full px-3 flex items-center pointer-events-none">
                          <ChevronsUpDown className="h-4 w-4 opacity-50" />
                        </span>
                      </div>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-(--radix-popover-trigger-width) p-0 bg-popover border-border shadow-lg"
                      align="start"
                      onOpenAutoFocus={(e) => e.preventDefault()}
                      onCloseAutoFocus={(e) => e.preventDefault()}
                    >
                      <Command shouldFilter={false}>
                        <CommandList
                          className="max-h-[280px] overflow-y-auto"
                          onWheel={(e) => e.stopPropagation()}
                          onScroll={(e) =>
                            setMaterialListScrollTop(e.currentTarget.scrollTop)
                          }
                        >
                          <CommandGroup>
                            {materialSearch &&
                              !isMaterialSearchPending &&
                              !materialOptionMatches.some(
                                (n) => n.toLowerCase() === materialSearch.toLowerCase(),
                              ) && (
                                <div
                                  onClick={() => {
                                    setFormData((prev) => ({
                                      ...prev,
                                      material: materialSearch,
                                      materialGrade: '',
                                    }));
                                    setMaterialOpen(false);
                                  }}
                                  className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-primary hover:bg-secondary border-b border-border"
                                >
                                  <Plus className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    Use{' '}
                                    <span className="font-medium">
                                      &quot;{materialSearch}&quot;
                                    </span>{' '}
                                    as custom material
                                  </span>
                                </div>
                              )}
                            {materialOptionMatches.length > 0 && (
                              <div
                                style={{
                                  position: 'relative',
                                  height:
                                    materialOptionMatches.length * MATERIAL_ROW_HEIGHT_PX,
                                }}
                              >
                                {materialOptionMatches
                                  .slice(
                                    materialVisibleRange.start,
                                    materialVisibleRange.end,
                                  )
                                  .map((name, i) => {
                                    const index = materialVisibleRange.start + i;
                                    return (
                                      <div
                                        key={name}
                                        onClick={() => {
                                          setFormData((prev) => ({
                                            ...prev,
                                            material: name,
                                            materialGrade: name,
                                            materialSource: 'manual',
                                          }));
                                          setMaterialOpen(false);
                                          applyMaterialProcess(name);
                                        }}
                                        style={{
                                          position: 'absolute',
                                          top: index * MATERIAL_ROW_HEIGHT_PX,
                                          left: 0,
                                          right: 0,
                                          height: MATERIAL_ROW_HEIGHT_PX,
                                        }}
                                        className={`flex cursor-pointer items-center px-3 text-sm ${
                                          formData.material === name
                                            ? 'bg-primary text-primary-foreground font-medium'
                                            : 'text-popover-foreground hover:bg-secondary'
                                        }`}
                                      >
                                        <Check
                                          className={`mr-2 h-4 w-4 shrink-0 ${formData.material === name ? 'opacity-100' : 'opacity-0'}`}
                                        />
                                        <span className="font-medium truncate">
                                          {name}
                                        </span>
                                      </div>
                                    );
                                  })}
                              </div>
                            )}
                            {!isMaterialSearchPending &&
                              materialOptionMatches.length === 0 &&
                              materialSearch && (
                                <div className="px-3 py-4 text-sm text-muted-foreground text-center">
                                  No matches in database — custom value will be saved.
                                </div>
                              )}
                          </CommandGroup>
                          {(isLoadingMaterials || isMaterialSearchPending) && (
                            <div className="flex items-center justify-center gap-2 py-2 border-t border-border text-xs text-muted-foreground">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Searching…
                            </div>
                          )}
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="processType" className="flex items-center">
                    Process <AutoBadge field="processType" />
                  </Label>
                  <Select
                    value={formData.processType || ''}
                    onValueChange={(value) => selectProcess(value, 'user')}
                  >
                    <SelectTrigger id="processType">
                      <SelectValue placeholder="Select process…" />
                    </SelectTrigger>
                    <SelectContent>
                      {processGroupOptions.map((g) => (
                        <SelectItem key={g} value={g}>
                          {processGroupOptionLabel(g)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!formData.processType && materialProcessChoices.length > 1 && (
                    <p className="text-xs text-muted-foreground">
                      {formData.material} is used by {materialProcessChoices.join(', ')}.
                      Choose the process.
                    </p>
                  )}
                  {processSource === 'material' && formData.processType && (
                    <p className="text-xs text-muted-foreground">
                      Set from the material ({formData.material}).
                    </p>
                  )}
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  placeholder="Detailed description of the part..."
                  rows={2}
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-4 border-t pt-4">
                <div className="grid gap-2">
                  <Label className="flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    2D Drawing (PDF, PNG, JPG)
                  </Label>
                  <input
                    id="file2d"
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) =>
                      setFormData({ ...formData, file2d: e.target.files?.[0] || null })
                    }
                  />
                  <label
                    htmlFor="file2d"
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-dashed border-border bg-muted/30 hover:bg-muted/60 cursor-pointer text-xs text-muted-foreground transition-colors w-fit"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {formData.file2d ? formData.file2d.name : 'Choose file…'}
                  </label>
                  {isAnalyzing2d ? (
                    <div className="flex items-center gap-2 text-xs text-primary">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Analysing drawing…</span>
                    </div>
                  ) : formData.file2d ? (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <CheckCircle className="h-3 w-3 text-green-500" />
                      <span>{(formData.file2d.size / 1024 / 1024).toFixed(1)} MB</span>
                      {formData.drawingIntelligence && (
                        <span className="text-green-600 font-medium">
                          · Drawing intelligence ready
                        </span>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Upload technical drawings, blueprints, or dimensional sketches
                    </p>
                  )}
                </div>

                <div className="grid gap-3">
                  <Label>Make or Buy Decision</Label>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="makeBuy"
                        value="make"
                        checked={formData.makeBuy === 'make'}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            makeBuy: e.target.value as 'make' | 'buy',
                          })
                        }
                        className="h-4 w-4 text-primary"
                      />
                      <span className="text-sm">Manufacturing (Make)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="makeBuy"
                        value="buy"
                        checked={formData.makeBuy === 'buy'}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            makeBuy: e.target.value as 'make' | 'buy',
                          })
                        }
                        className="h-4 w-4 text-primary"
                      />
                      <span className="text-sm">Purchasing (Buy)</span>
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formData.makeBuy === 'make'
                      ? 'Part will be manufactured in-house'
                      : 'Part will be purchased from supplier'}
                  </p>

                  {formData.makeBuy === 'buy' && (
                    <div className="grid gap-2 mt-2 p-4 border rounded-lg bg-muted/30">
                      <Label htmlFor="unitCost" className="flex items-center gap-2">
                        Unit Cost (Purchasing)
                        <span className="text-xs text-muted-foreground font-normal">
                          ($)
                        </span>
                      </Label>
                      <Input
                        id="unitCost"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Enter supplier quoted price"
                        value={formData.unitCost}
                        onChange={(e) =>
                          setFormData({ ...formData, unitCost: e.target.value })
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Supplier quoted price per unit in Indian Rupees (INR)
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="grid gap-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="quantity">Quantity *</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-auto p-0 text-muted-foreground hover:text-foreground"
                      onClick={() => toggleHelp('quantity')}
                    >
                      <HelpCircle className="h-3 w-3" />
                    </Button>
                  </div>
                  <Input
                    id="quantity"
                    type="number"
                    min="1"
                    value={formData.quantity || ''}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        quantity: parseInt(e.target.value) || 0,
                      })
                    }
                    className={
                      validationErrors.quantity
                        ? 'border-red-500 focus:border-red-500'
                        : ''
                    }
                    required
                  />
                  {validationErrors.quantity && (
                    <div className="flex items-center gap-1 text-xs text-red-600">
                      <XCircle className="h-3 w-3" />
                      <span>{validationErrors.quantity}</span>
                    </div>
                  )}
                  {showHelp.quantity && (
                    <Alert className="mt-2">
                      <Info className="h-4 w-4" />
                      <AlertTitle className="text-sm">Quantity Guidelines</AlertTitle>
                      <AlertDescription className="text-xs mt-1">
                        <ul className="list-disc list-inside space-y-1">
                          <li>Number of this item needed in the parent assembly</li>
                          <li>
                            Should be the quantity per assembly, not total production
                          </li>
                          <li>
                            For example: If an engine needs 4 pistons, enter &quot;4&quot;
                          </li>
                          <li>Must be a positive integer greater than 0</li>
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="annualVolume">
                      {isSpecification(formData.itemType)
                        ? 'Annual Volume'
                        : 'Annual Volume *'}
                    </Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-auto p-0 text-muted-foreground hover:text-foreground"
                      onClick={() => toggleHelp('annualVolume')}
                    >
                      <HelpCircle className="h-3 w-3" />
                    </Button>
                  </div>
                  <Input
                    id="annualVolume"
                    type="number"
                    min="1"
                    value={formData.annualVolume ?? ''}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        annualVolume:
                          e.target.value === '' ? null : parseInt(e.target.value) || null,
                      })
                    }
                    className={
                      validationErrors.annualVolume
                        ? 'border-red-500 focus:border-red-500'
                        : ''
                    }
                    required
                  />
                  {validationErrors.annualVolume && (
                    <div className="flex items-center gap-1 text-xs text-red-600">
                      <XCircle className="h-3 w-3" />
                      <span>{validationErrors.annualVolume}</span>
                    </div>
                  )}
                  {showHelp.annualVolume && (
                    <Alert className="mt-2">
                      <Info className="h-4 w-4" />
                      <AlertTitle className="text-sm">
                        Annual Volume Guidelines
                      </AlertTitle>
                      <AlertDescription className="text-xs mt-1">
                        <ul className="list-disc list-inside space-y-1">
                          <li>Expected number of units needed per year</li>
                          <li>Used for cost calculations and supplier negotiations</li>
                          <li>Consider production forecasts and demand planning</li>
                          <li>Include safety stock and buffer requirements</li>
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label>Batch Production</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={
                      formData.annualVolume == null
                        ? ''
                        : parseFloat(
                            (formData.annualVolume / BATCHES_PER_YEAR).toFixed(2),
                          )
                    }
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const batch = parseFloat(e.target.value) || 0;
                      setFormData({
                        ...formData,
                        annualVolume:
                          batch > 0 ? Math.round(batch * BATCHES_PER_YEAR) : null,
                      });
                    }}
                  />
                  <p className="text-xs text-muted-foreground">Quarterly batch size</p>
                </div>
              </div>

              <div className="border-t pt-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-medium">
                      Physical Properties (Optional)
                    </h4>
                    {(formData.volume > 0 ||
                      formData.weight > 0 ||
                      formData.surfaceArea > 0 ||
                      formData.maxLength > 0) && (
                      <span className="text-xs text-primary bg-primary/10 dark:bg-primary/20 px-2 py-1 rounded">
                        Auto-extracted
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {[
                    { id: 'volume', label: 'Volume (mm³)', decimals: 2 },
                    { id: 'weight', label: 'Weight (kg)', decimals: 4 },
                    { id: 'surfaceArea', label: 'Surface Area (mm²)', decimals: 2 },
                    { id: 'maxLength', label: 'Max Length (mm)', decimals: 2 },
                    { id: 'maxWidth', label: 'Max Width (mm)', decimals: 2 },
                    { id: 'maxHeight', label: 'Max Height (mm)', decimals: 2 },
                  ].map(({ id, label, decimals }) => (
                    <div key={id} className="grid gap-2">
                      <Label htmlFor={id} className="flex items-center">
                        {label}
                        <AutoBadge field={id} />
                      </Label>
                      <Input
                        id={id}
                        type="number"
                        step={decimals === 4 ? '0.0001' : '0.01'}
                        min="0"
                        value={(() => {
                          const v = formData[id as keyof typeof formData] as number;
                          return v ? parseFloat(v.toFixed(decimals)) : '';
                        })()}
                        onChange={(e) => {
                          setFormData({
                            ...formData,
                            [id]:
                              parseFloat(parseFloat(e.target.value).toFixed(decimals)) ||
                              0,
                          });
                          setAutoFilledFields((prev) => {
                            const s = new Set(prev);
                            s.delete(id);
                            return s;
                          });
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="unit">UOM</Label>
                  <Select
                    value={formData.unit}
                    onValueChange={(value) => setFormData({ ...formData, unit: value })}
                  >
                    <SelectTrigger id="unit">
                      <SelectValue placeholder="Select unit" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pcs">Pieces</SelectItem>
                      <SelectItem value="kg">Kilograms</SelectItem>
                      <SelectItem value="lbs">Pounds</SelectItem>
                      <SelectItem value="m">Meters</SelectItem>
                      <SelectItem value="ft">Feet</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="itemType">Type *</Label>
                    {formData.bomLevel && (
                      <Badge variant="secondary" className="text-xs">
                        BOM Level: {formData.bomLevel}
                      </Badge>
                    )}
                  </div>
                  <Select
                    value={formData.itemType}
                    onValueChange={(value) =>
                      setFormData({ ...formData, itemType: value as BOMItemType })
                    }
                  >
                    <SelectTrigger
                      id="itemType"
                      className={
                        validationErrors.itemType
                          ? 'border-red-500 focus:border-red-500'
                          : ''
                      }
                      aria-invalid={validationErrors.itemType ? true : undefined}
                    >
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      {(
                        [
                          BOMItemType.CHILD_PART,
                          BOMItemType.SUB_ASSEMBLY,
                          BOMItemType.ASSEMBLY,
                          BOMItemType.SPECIFICATION,
                        ] as BOMItemType[]
                      ).map((type) => (
                        <SelectItem key={type} value={type}>
                          {ITEM_TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {validationErrors.itemType && (
                    <div className="flex items-center gap-1 text-xs text-red-600">
                      <XCircle className="h-3 w-3" />
                      <span>{validationErrors.itemType}</span>
                    </div>
                  )}
                  <div className="space-y-1">
                    {!item &&
                      autoParentId &&
                      formData.itemType !== BOMItemType.ASSEMBLY && (
                        <p className="text-xs text-muted-foreground">
                          Will be added under:{' '}
                          {formData.itemType === BOMItemType.SUB_ASSEMBLY ||
                          formData.itemType === BOMItemType.SPECIFICATION
                            ? 'Latest Assembly'
                            : 'Latest Sub-Assembly'}
                        </p>
                      )}
                    <p className="text-xs text-muted-foreground">
                      BOM Level is automatically assigned based on item type
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 px-6 py-4 border-t shrink-0 bg-background">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading || isBatchCreating}
            >
              Cancel
            </Button>

            {!item && pendingFiles.length > 1 && (
              <Button
                type="button"
                variant="default"
                onClick={handleBatchCreate}
                disabled={isBatchCreating || loading}
                className="min-w-36"
              >
                {isBatchCreating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Creating…
                  </>
                ) : (
                  <>
                    <DollarSign className="mr-2 h-4 w-4" />
                    Create {pendingFiles.length} BOM Items
                  </>
                )}
              </Button>
            )}

            <Button
              type="submit"
              disabled={loading || isBatchCreating || !validationStatus.isValid}
              className="min-w-24"
            >
              {loading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {item ? 'Updating...' : 'Creating...'}
                  {(uploadProgress.file2d !== undefined ||
                    uploadProgress.file3d !== undefined) && (
                    <span className="ml-2 text-xs opacity-75">
                      {uploadProgress.file2d ?? uploadProgress.file3d ?? 0}%
                    </span>
                  )}
                </>
              ) : item ? (
                <>
                  <CheckCircle className="mr-2 h-4 w-4" />
                  Update Item
                </>
              ) : (
                <>
                  <Plus className="mr-2 h-4 w-4" />
                  Create Item
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
