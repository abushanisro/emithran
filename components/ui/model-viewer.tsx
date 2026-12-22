'use client';

import { useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { Suspense, useState, useEffect, useCallback, Component } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Loader2,
  Download,
  RotateCcw,
  AlertTriangle,
  FileText,
  Upload,
} from '@/components/ui/icons';
import { OriginalDownloadLink } from '@/components/ui/original-download-link';
import { apiClient, ApiError } from '@/lib/api/client';
import {
  modelPreviewApi,
  modelPreviewKey,
  useModelPreview,
} from '@/lib/api/model-preview';
import type { AnnotationSource } from '@/lib/features/dimension-annotations';
import { modelFileKind } from '@/lib/models/model-view';
import { isWebGLAvailable } from '@/lib/utils/webgl';

import type { ReactNode } from 'react';

class ErrorBoundary extends Component<
  { children: ReactNode; onError: (error: string) => void },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode; onError: (error: string) => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override componentDidCatch(error: Error) {
    console.error('WebGL Error:', error);
    const message = error.message.includes('WebGL')
      ? 'WebGL context lost. Your graphics card may be experiencing issues.'
      : `3D rendering error: ${error.message}`;
    this.props.onError(message);
  }

  override render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

const EDrawingsViewer = dynamic(
  () => import('./edrawings-viewer').then((mod) => mod.EDrawingsViewer),
  {
    ssr: false,
    loading: () => (
      <div className="h-full w-full flex items-center justify-center bg-[#2d2d2d]">
        <div className="text-center text-white">
          <Loader2 className="h-12 w-12 mx-auto mb-3 animate-spin" />
          <p className="text-sm font-medium">Initializing 3D viewer...</p>
          <p className="text-xs text-gray-300 mt-1">Loading WebGL engine</p>
        </div>
      </div>
    ),
  },
);

function ModelPoster({ url, name, gone }: { url: string; name: string; gone: boolean }) {
  return (
    <div
      aria-hidden={gone}
      className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-[#e6f0e7] pointer-events-none transition-opacity duration-300 ${gone ? 'opacity-0' : 'opacity-100'}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed link to the store: next/image cannot optimise it */}
      <img
        src={url}
        alt={`Picture of ${name}`}
        className="max-h-[62%] max-w-[78%] object-contain"
        draggable={false}
      />
      <div className="flex items-center gap-2 rounded-full border border-[#c4cfc6] bg-white/80 px-3 py-1 text-xs font-medium text-[#1f2d3a]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Loading 3D model...
      </div>
    </div>
  );
}

const POSTER_LONGEST_MS = 45_000;

interface ManufacturingFeature {
  id: string;
  type:
    'hole' | 'pocket' | 'slot' | 'boss' | 'rib' | 'thin_wall' | 'overhang' | 'undercut';
  position: { x: number; y: number; z: number };
  dimensions: { length?: number; width?: number; diameter?: number; depth?: number };
  manufacturingProcess: string;
  cycleTime: number;
  tooling: string[];
  warnings: string[];
  aiRecommendations: string[];
}

interface FaceMapEntry {
  face_id: number;
  tri_start: number;
  tri_count: number;
}
interface FeatureOccurrenceHL {
  centroid: [number, number, number];
  face_ids: number[];
}
interface FeatureNodeV2HL {
  id: string;
  feature_type: string;
  occurrences: FeatureOccurrenceHL[];
  bbox_centered?: { x_min: number; x_max: number; y_min: number; y_max: number };
  diameter_mm?: number;
  radius_mm?: number;
  centroidFromFaces?: boolean;
}

interface ModelViewerProps {
  fileUrl: string;
  fileName: string;
  fileType: string;
  bomItemId?: string;
  isExploded?: boolean;
  explodeDistance?: number;
  onMeasurements?: (data: {
    volume: number;
    dimensions: { x: number; y: number; z: number };
    surfaceArea: number;
  }) => void;
  manufacturingFeatures?: ManufacturingFeature[];
  selectedFeature?: ManufacturingFeature | null;
  onFeatureSelect?: (feature: ManufacturingFeature | null) => void;
  showFeatures?: boolean;
  selectedBOMItems?: any[];
  showOnlySelected?: boolean;
  hoveredBOMItem?: any;
  onPartsDetected?: (parts: any[]) => void;
  dfmAnalysisData?: any;
  cameraPreset?: 'top' | 'front' | 'right' | 'isometric' | null;
  onScreenshotReady?: (dataUrl: string) => void;
  highlightOccurrences?: FeatureNodeV2HL | null;
  selectedOccurrenceIndex?: number | null;
  selectionDetail?: ReactNode;
  onModelPickWithoutFaces?: () => void;
  onOccurrenceSelect?: (index: number | null) => void;
  onEmptySpaceClick?: () => void;
  faceMap?: FaceMapEntry[] | null;
  annotationSource?: AnnotationSource | null;
  sheetThickness?: number;
  dfmOccurrenceScores?: { occurrenceIndex: number; riskLevel: string }[];
  onBrepFacePick?: (faceId: number, pick?: { additive: boolean }) => void;
  highlightColor?: string;
  setupAxes?: [number, number, number][];
}

export function ModelViewer({
  fileUrl,
  fileName,
  fileType,
  bomItemId,
  isExploded = false,
  explodeDistance = 50,
  onMeasurements,
  manufacturingFeatures,
  selectedFeature,
  onFeatureSelect,
  showFeatures,
  selectedBOMItems,
  showOnlySelected = false,
  hoveredBOMItem,
  onPartsDetected,
  dfmAnalysisData,
  cameraPreset,
  onScreenshotReady,
  highlightOccurrences,
  selectedOccurrenceIndex,
  selectionDetail,
  onModelPickWithoutFaces,
  onOccurrenceSelect,
  onEmptySpaceClick,
  faceMap,
  annotationSource,
  sheetThickness,
  dfmOccurrenceScores,
  onBrepFacePick,
  highlightColor,
  setupAxes,
}: ModelViewerProps) {
  const [error, setError] = useState<string | null>(null);
  const [viewerKey, setViewerKey] = useState(0);
  const [webglSupported, setWebglSupported] = useState<boolean | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isAdding2d, setIsAdding2d] = useState(false);
  const [modelSettled, setModelSettled] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    setWebglSupported(isWebGLAvailable());
  }, []);

  const fileExt = fileType.toLowerCase().replace(/^\.+/, '');

  const urlPath = fileUrl.split('?')[0] || fileUrl;
  const actualFileExt = urlPath.toLowerCase().split('.').pop() || fileExt;

  const isSTL = fileExt === 'stl' || actualFileExt === 'stl';
  const isOBJ = fileExt === 'obj' || actualFileExt === 'obj';
  const isInteractiveSupported =
    ['stl', 'obj'].includes(actualFileExt) || ['stl', 'obj'].includes(fileExt);
  const isOriginalSTEP = ['step', 'stp', 'iges', 'igs', 'sldprt'].includes(fileExt);
  const isConvertedToSTL = isOriginalSTEP && actualFileExt === 'stl';
  const isSTLFromFilename = fileName.toLowerCase().includes('.stl');
  const isSTLFromFileType = fileType.toLowerCase().includes('stl');
  const isMeshFile =
    isSTL || isOBJ || isConvertedToSTL || isSTLFromFilename || isSTLFromFileType;

  const preview = useModelPreview(bomItemId).data;
  const awaitingMesh =
    !isMeshFile && (isOriginalSTEP || modelFileKind(urlPath) === 'cad');
  const preparedUrl =
    awaitingMesh && preview?.status === 'ready' ? preview.modelUrl : undefined;
  const viewerUrl = preparedUrl ?? fileUrl;
  const viewerName = preparedUrl ? (preview?.fileName ?? fileName) : fileName;
  const shouldShow3DViewer = isMeshFile || !!preparedUrl;
  const posterUrl = preview?.status === 'ready' ? preview.posterUrl : undefined;

  const onModelSettled = useCallback(() => {
    setModelSettled(true);
  }, []);
  useEffect(() => {
    setModelSettled(false);
    const latest = setTimeout(() => {
      setModelSettled(true);
    }, POSTER_LONGEST_MS);
    return () => {
      clearTimeout(latest);
    };
  }, [viewerUrl, viewerKey]);

  const handleRetryPreparing = async () => {
    if (!bomItemId) return;
    setIsRetrying(true);
    try {
      queryClient.setQueryData(
        modelPreviewKey(bomItemId),
        await modelPreviewApi.retry(bomItemId),
      );
    } catch (retryError) {
      toast.error(
        retryError instanceof ApiError
          ? retryError.getUserMessage()
          : 'The model could not be queued again. Try once more in a moment.',
      );
    } finally {
      setIsRetrying(false);
    }
  };

  const handleAdd2d = async (file: File | undefined) => {
    if (!bomItemId || !file) return;
    setIsAdding2d(true);
    try {
      const form = new FormData();
      form.append('file2d', file);
      await apiClient.uploadFiles(`/bom-items/${bomItemId}/files`, form);
      void queryClient.invalidateQueries({ queryKey: ['bom-items'] });
      toast.success(`${file.name} is kept with this entry. Open its 2D tab to see it.`);
    } catch (addError) {
      toast.error(
        addError instanceof ApiError
          ? addError.getUserMessage()
          : 'The document could not be added. Try once more in a moment.',
      );
    } finally {
      setIsAdding2d(false);
    }
  };

  const handleRetry = () => {
    setError(null);
    setViewerKey((prev) => prev + 1);
  };

  const renderWebGLUnavailable = () => (
    <div className="relative h-full min-h-[400px] border rounded-lg overflow-hidden bg-muted/20 flex items-center justify-center p-8">
      <div className="text-center max-w-md">
        <div className="h-16 w-16 mx-auto mb-4 rounded-full bg-destructive/10 flex items-center justify-center">
          <AlertTriangle className="h-8 w-8 text-destructive" />
        </div>
        <h3 className="text-lg font-semibold mb-2">3D preview unavailable</h3>
        <p className="text-sm text-muted-foreground mb-4">
          This browser or environment can&apos;t create a WebGL context (hardware
          acceleration may be disabled, or you&apos;re on a sandboxed/remote session).
          Download the file to view it in CAD software instead.
        </p>
        <Button asChild>
          <OriginalDownloadLink fileUrl={fileUrl} bomItemId={bomItemId}>
            <Download className="h-4 w-4 mr-2" />
            Download {fileExt.toUpperCase()}
          </OriginalDownloadLink>
        </Button>
      </div>
    </div>
  );

  if (shouldShow3DViewer) {
    if (webglSupported === false) {
      return renderWebGLUnavailable();
    }
    return (
      <div className="h-full relative overflow-hidden">
        <Suspense
          fallback={
            <div className="h-full w-full flex items-center justify-center bg-[#4a4a4a]">
              <div className="text-center text-white">
                <Loader2 className="h-12 w-12 mx-auto mb-3 animate-spin" />
                <p className="text-sm font-medium">Loading 3D model...</p>
              </div>
            </div>
          }
        >
          <ErrorBoundary onError={setError}>
            <EDrawingsViewer
              key={viewerKey}
              fileUrl={viewerUrl}
              fileName={viewerName}
              onModelSettled={onModelSettled}
              isExploded={isExploded}
              explodeDistance={explodeDistance}
              {...(onMeasurements ? { onMeasurements } : {})}
              {...(manufacturingFeatures !== undefined ? { manufacturingFeatures } : {})}
              {...(selectedFeature !== undefined ? { selectedFeature } : {})}
              {...(onFeatureSelect ? { onFeatureSelect } : {})}
              {...(showFeatures !== undefined ? { showFeatures } : {})}
              {...(selectedBOMItems !== undefined ? { selectedBOMItems } : {})}
              {...(showOnlySelected !== undefined ? { showOnlySelected } : {})}
              {...(hoveredBOMItem !== undefined ? { hoveredBOMItem } : {})}
              {...(onPartsDetected ? { onPartsDetected } : {})}
              {...(dfmAnalysisData !== undefined ? { dfmAnalysisData } : {})}
              {...(cameraPreset !== undefined ? { cameraPreset } : {})}
              {...(onScreenshotReady ? { onScreenshotReady } : {})}
              {...(highlightOccurrences !== undefined ? { highlightOccurrences } : {})}
              {...(selectedOccurrenceIndex !== undefined
                ? { selectedOccurrenceIndex }
                : {})}
              {...(selectionDetail !== undefined ? { selectionDetail } : {})}
              {...(onModelPickWithoutFaces ? { onModelPickWithoutFaces } : {})}
              {...(onOccurrenceSelect ? { onOccurrenceSelect } : {})}
              {...(onEmptySpaceClick ? { onEmptySpaceClick } : {})}
              {...(faceMap !== undefined ? { faceMap } : {})}
              {...(annotationSource !== undefined ? { annotationSource } : {})}
              {...(sheetThickness !== undefined ? { sheetThickness } : {})}
              {...(dfmOccurrenceScores !== undefined ? { dfmOccurrenceScores } : {})}
              {...(onBrepFacePick ? { onBrepFacePick } : {})}
              {...(highlightColor !== undefined ? { highlightColor } : {})}
              {...(setupAxes !== undefined ? { setupAxes } : {})}
              {...(bomItemId ? { bomItemId } : {})}
            />
          </ErrorBoundary>
        </Suspense>

        {posterUrl && !error && (
          <ModelPoster url={posterUrl} name={viewerName} gone={modelSettled} />
        )}

        {error && (
          <div className="absolute inset-0 bg-background/95 backdrop-blur-xs flex items-center justify-center p-6 z-50">
            <div className="text-center max-w-md">
              <div className="h-16 w-16 mx-auto mb-4 rounded-full bg-destructive/10 flex items-center justify-center">
                <AlertTriangle className="h-8 w-8 text-warning" />
              </div>
              <h3 className="text-lg font-semibold mb-2">Failed to load 3D model</h3>
              <p className="text-sm text-muted-foreground mb-4">{error}</p>
              <div className="flex gap-2 justify-center">
                <Button variant="outline" onClick={handleRetry}>
                  <RotateCcw className="h-4 w-4 mr-2" />
                  Retry
                </Button>
                <Button asChild>
                  <OriginalDownloadLink fileUrl={fileUrl} bomItemId={bomItemId}>
                    <Download className="h-4 w-4 mr-2" />
                    Download File
                  </OriginalDownloadLink>
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (awaitingMesh) {
    const downloadOnly = !bomItemId || preview?.status === 'none';
    const failed = preview?.status === 'failed';
    const noShape = failed && preview.noShape === true;
    return (
      <div className="relative h-full min-h-[400px] border rounded-lg overflow-hidden bg-linear-to-br from-muted/30 via-muted/10 to-background">
        <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
          <div className="mb-6 space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-primary/10 border border-primary/20">
              <span className="text-xs font-mono font-semibold text-primary uppercase">
                {fileExt}
              </span>
              <span className="text-xs text-muted-foreground">CAD File</span>
            </div>
            <h3 className="text-lg font-semibold text-foreground max-w-md truncate">
              {fileName}
            </h3>
          </div>

          {noShape ? (
            <div role="status" className="mb-5 flex max-w-md flex-col items-center gap-2">
              <FileText className="h-6 w-6 text-primary" />
              <p className="text-sm font-medium text-foreground">
                Specification · no 3D model
              </p>
              <p className="text-sm text-muted-foreground">{preview.message}</p>
            </div>
          ) : failed ? (
            <div role="alert" className="mb-5 flex max-w-md flex-col items-center gap-2">
              <AlertTriangle className="h-6 w-6 text-warning" />
              <p className="text-sm font-medium text-foreground">
                The 3D view could not be prepared
              </p>
              <p className="text-sm text-muted-foreground">{preview.message}</p>
            </div>
          ) : (
            !downloadOnly && (
              <div
                role="status"
                aria-live="polite"
                className="mb-5 flex max-w-md flex-col items-center gap-2"
              >
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
                <p className="text-sm font-medium text-foreground">
                  Preparing the 3D view
                </p>
                <p className="text-sm text-muted-foreground">
                  This happens by itself. The model opens here as soon as it is ready.
                </p>
              </div>
            )
          )}

          <div className="flex gap-3">
            {noShape && bomItemId && (
              <Button size="lg" className="gap-2" asChild disabled={isAdding2d}>
                <label className="cursor-pointer">
                  {isAdding2d ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Add 2D document
                  <input
                    type="file"
                    className="sr-only"
                    accept=".pdf,.png,.jpg,.jpeg"
                    disabled={isAdding2d}
                    onChange={(e) => {
                      void handleAdd2d(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </Button>
            )}
            {failed && !noShape && bomItemId && (
              <Button
                size="lg"
                className="gap-2"
                onClick={() => {
                  void handleRetryPreparing();
                }}
                disabled={isRetrying}
              >
                {isRetrying ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                Try again
              </Button>
            )}
            <Button size="lg" variant="outline" className="gap-2" asChild>
              <OriginalDownloadLink fileUrl={fileUrl} bomItemId={bomItemId}>
                <Download className="h-4 w-4" />
                Download {fileExt.toUpperCase()}
              </OriginalDownloadLink>
            </Button>
          </div>

          {downloadOnly && (
            <p className="text-xs text-muted-foreground mt-4">
              Download to view in professional CAD software
            </p>
          )}
        </div>
      </div>
    );
  }

  if (isInteractiveSupported) {
    if (webglSupported === false) {
      return renderWebGLUnavailable();
    }
    return (
      <div className="h-full relative overflow-hidden">
        <Suspense
          fallback={
            <div className="h-full w-full flex items-center justify-center bg-[#4a4a4a]">
              <div className="text-center text-white">
                <Loader2 className="h-12 w-12 mx-auto mb-3 animate-spin" />
                <p className="text-sm font-medium">Loading 3D model...</p>
              </div>
            </div>
          }
        >
          <ErrorBoundary onError={setError}>
            <EDrawingsViewer
              key={viewerKey}
              fileUrl={viewerUrl}
              fileName={viewerName}
              onModelSettled={onModelSettled}
              isExploded={isExploded}
              explodeDistance={explodeDistance}
              {...(onMeasurements ? { onMeasurements } : {})}
              {...(manufacturingFeatures !== undefined ? { manufacturingFeatures } : {})}
              {...(selectedFeature !== undefined ? { selectedFeature } : {})}
              {...(onFeatureSelect ? { onFeatureSelect } : {})}
              {...(showFeatures !== undefined ? { showFeatures } : {})}
              {...(selectedBOMItems !== undefined ? { selectedBOMItems } : {})}
              {...(showOnlySelected !== undefined ? { showOnlySelected } : {})}
              {...(hoveredBOMItem !== undefined ? { hoveredBOMItem } : {})}
              {...(onPartsDetected ? { onPartsDetected } : {})}
              {...(dfmAnalysisData !== undefined ? { dfmAnalysisData } : {})}
              {...(cameraPreset !== undefined ? { cameraPreset } : {})}
              {...(onScreenshotReady ? { onScreenshotReady } : {})}
              {...(highlightOccurrences !== undefined ? { highlightOccurrences } : {})}
              {...(selectedOccurrenceIndex !== undefined
                ? { selectedOccurrenceIndex }
                : {})}
              {...(selectionDetail !== undefined ? { selectionDetail } : {})}
              {...(onModelPickWithoutFaces ? { onModelPickWithoutFaces } : {})}
              {...(onOccurrenceSelect ? { onOccurrenceSelect } : {})}
              {...(onEmptySpaceClick ? { onEmptySpaceClick } : {})}
              {...(faceMap !== undefined ? { faceMap } : {})}
              {...(annotationSource !== undefined ? { annotationSource } : {})}
              {...(sheetThickness !== undefined ? { sheetThickness } : {})}
              {...(dfmOccurrenceScores !== undefined ? { dfmOccurrenceScores } : {})}
              {...(onBrepFacePick ? { onBrepFacePick } : {})}
              {...(highlightColor !== undefined ? { highlightColor } : {})}
              {...(setupAxes !== undefined ? { setupAxes } : {})}
              {...(bomItemId ? { bomItemId } : {})}
            />
          </ErrorBoundary>
        </Suspense>

        {posterUrl && !error && (
          <ModelPoster url={posterUrl} name={viewerName} gone={modelSettled} />
        )}

        {error && (
          <div className="absolute inset-0 bg-background/95 backdrop-blur-xs flex items-center justify-center p-6 z-50">
            <div className="text-center max-w-md">
              <div className="h-16 w-16 mx-auto mb-4 rounded-full bg-destructive/10 flex items-center justify-center">
                <AlertTriangle className="h-8 w-8 text-warning" />
              </div>
              <h3 className="text-lg font-semibold mb-2">Failed to load 3D model</h3>
              <p className="text-sm text-muted-foreground mb-4">{error}</p>
              <div className="flex gap-2 justify-center">
                <Button variant="outline" onClick={handleRetry}>
                  <RotateCcw className="h-4 w-4 mr-2" />
                  Retry
                </Button>
                <Button asChild>
                  <OriginalDownloadLink fileUrl={fileUrl} bomItemId={bomItemId}>
                    <Download className="h-4 w-4 mr-2" />
                    Download File
                  </OriginalDownloadLink>
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative h-full min-h-[400px] border rounded-lg overflow-hidden bg-muted/20 flex items-center justify-center p-8">
      <div className="text-center max-w-md">
        <div className="h-16 w-16 mx-auto mb-4 rounded-full bg-muted flex items-center justify-center">
          <FileText className="h-8 w-8" />
        </div>
        <h3 className="text-lg font-semibold mb-2">Unsupported File Format</h3>
        <p className="text-sm text-muted-foreground mb-4">
          File type "{fileType}" cannot be previewed in browser
        </p>
        <Button asChild>
          <OriginalDownloadLink fileUrl={fileUrl} bomItemId={bomItemId}>
            <Download className="h-4 w-4 mr-2" />
            Download File
          </OriginalDownloadLink>
        </Button>
      </div>
    </div>
  );
}
