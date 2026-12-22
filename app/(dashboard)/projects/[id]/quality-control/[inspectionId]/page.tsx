'use client';

declare global {
  interface Window {
    savedBalloonData?: Record<string, any[]>;
    balloonDataForSave?: Record<string, any[]>;
  }
}

import { useQuery } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { useState, useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';

import { ProjectNav } from '@/components/features/projects/ProjectNav';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  FileText,
  Save,
  Send,
  Download,
  ArrowLeft,
  Edit3,
  Edit,
  Check,
  X,
  CheckCircle,
  Clock,
  XCircle,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ListSkeleton } from '@/components/ui/loading-skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiConfig } from '@/lib/api/config';
import type { DetailedInspectionReport } from '@/lib/api/hooks/useQualityControl';
import {
  useSaveDetailedInspectionReport,
  useDetailedInspectionReport,
  useUpdateQualityInspection,
  useQualityInspection,
} from '@/lib/api/hooks/useQualityControl';
import { useAuth } from '@/lib/providers/auth';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const MISSING = '—';

function enteredNumber(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = parseFloat(String(value));
  return Number.isFinite(n) ? n : null;
}

function toleranceLimits(row: {
  nominal?: unknown;
  plusTol?: unknown;
  minusTol?: unknown;
}): { lower: number; upper: number } | null {
  const nominal = enteredNumber(row.nominal);
  const plusTol = enteredNumber(row.plusTol);
  const minusTol = enteredNumber(row.minusTol);
  if (nominal === null || plusTol === null || minusTol === null) return null;
  return { lower: nominal + minusTol, upper: nominal + plusTol };
}

interface DisplayFieldProps {
  label: string;
  value: string;
  placeholder?: string;
  required?: boolean;
  isEditing: boolean;
  onChange?: (value: string) => void;
  type?: 'text' | 'date' | 'number';
  className?: string;
}

function DisplayField({
  label,
  value,
  placeholder,
  required = false,
  isEditing,
  onChange,
  type = 'text',
  className = '',
}: DisplayFieldProps) {
  return (
    <div className={`space-y-2 ${className}`}>
      <Label className="flex items-center gap-1">
        {label}
        {required && <span className="text-destructive">*</span>}
      </Label>

      {isEditing && onChange ? (
        <Input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
      ) : (
        <div className="text-sm py-1">
          {value || (
            <span className="text-muted-foreground italic">
              {placeholder || 'Not set'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface DisplayTextareaProps {
  label: string;
  value: string;
  placeholder?: string;
  required?: boolean;
  isEditing: boolean;
  onChange?: (value: string) => void;
  rows?: number;
  className?: string;
}

function DisplayTextarea({
  label,
  value,
  placeholder,
  required = false,
  isEditing,
  onChange,
  rows = 3,
  className = '',
}: DisplayTextareaProps) {
  return (
    <div className={`space-y-2 ${className}`}>
      <Label className="flex items-center gap-1">
        {label}
        {required && <span className="text-destructive">*</span>}
      </Label>

      {isEditing && onChange ? (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={rows}
        />
      ) : (
        <div className="text-sm py-2">
          {value ? (
            <pre className="whitespace-pre-wrap font-sans">{value}</pre>
          ) : (
            <span className="text-muted-foreground italic">
              {placeholder || 'Not set'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface TableDisplayFieldProps {
  value: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'number';
  isEditing: boolean;
  className?: string;
}

function TableDisplayField({
  value,
  onChange,
  placeholder,
  type = 'text',
  isEditing,
  className = '',
}: TableDisplayFieldProps) {
  return (
    <>
      {isEditing && onChange ? (
        <Input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`text-xs ${className}`}
        />
      ) : (
        <div className={`text-xs py-1 ${className}`}>
          {value || (
            <span className="text-muted-foreground italic">
              {placeholder || 'Not set'}
            </span>
          )}
        </div>
      )}
    </>
  );
}

function InlinePDFViewer({
  bomItem,
  onBalloonsChanged,
  inspectionId,
  onSaveToDatabaseSilently,
  onTableDataExtracted,
}: {
  bomItem: any;
  onBalloonsChanged?: (balloons: any[]) => void;
  inspectionId: string;
  onSaveToDatabaseSilently?: () => void;
  onTableDataExtracted?: (tableData: any) => void;
}) {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const lastScrollTimeRef = useRef<number>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAnnotationMode, setIsAnnotationMode] = useState(false);
  const [activeShape, setActiveShape] = useState<'circle' | 'square' | 'diamond'>(
    'circle',
  );
  const [balloons, setBalloons] = useState<
    Array<{
      id: string;
      number: number;
      x: number;
      y: number;
      shape?: 'circle' | 'square' | 'diamond';
      page?: number;
    }>
  >([]);
  const [selectedBalloon, setSelectedBalloon] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [editingNumber, setEditingNumber] = useState<string | null>(null);
  const [tempNumber, setTempNumber] = useState<number>(0);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [isExtractingTable, setIsExtractingTable] = useState(false);

  const balloonStorageKey = `balloons-${inspectionId}-${bomItem.id}`;

  const extractInspectionTableFromPDF = async () => {
    if (!pdfUrl || !onTableDataExtracted) return;

    setIsExtractingTable(true);
    try {
      const response = await fetch(pdfUrl);
      const arrayBuffer = await response.arrayBuffer();

      const savedBalloons = localStorage.getItem(balloonStorageKey);
      const balloonCoordinates = savedBalloons ? JSON.parse(savedBalloons) : [];

      const form = new FormData();
      form.append(
        'pdf',
        new Blob([arrayBuffer], { type: 'application/pdf' }),
        'drawing.pdf',
      );
      form.append('fileName', bomItem.partNumber || bomItem.name || 'drawing');
      if (balloonCoordinates.length > 0) {
        form.append(
          'balloonCoordinates',
          JSON.stringify(
            balloonCoordinates.map((b: { number: number; x: number; y: number }) => ({
              number: b.number,
              x: b.x,
              y: b.y,
            })),
          ),
        );
      }
      const extractResponse = await fetch('/api/extract-inspection-table', {
        method: 'POST',
        body: form,
      });

      if (!extractResponse.ok) {
        throw new Error('Failed to extract table data from PDF');
      }

      const tableData = await extractResponse.json();

      if (tableData.inspectionRows && tableData.inspectionRows.length > 0) {
        onTableDataExtracted(tableData);

        if (balloonCoordinates.length > 0) {
          const successfulExtractions =
            tableData.successfulExtractions ||
            tableData.inspectionRows.filter(
              (row: any) => row.nominal && row.nominal !== '',
            ).length;
          toast.success(
            `Extracted ${successfulExtractions}/${balloonCoordinates.length} dimensions from balloon locations.`,
          );
        } else {
          toast.success(
            `Extracted ${tableData.inspectionRows.length} inspection items from PDF.`,
          );
        }
      } else {
        if (balloonCoordinates.length > 0) {
          toast.warning(
            `No dimensions found at ${balloonCoordinates.length} balloon locations. Try clicking directly on dimension text.`,
          );
        } else {
          toast.warning(
            'No inspection table data found. Please add balloons to dimension callouts first.',
          );
        }
      }
    } catch (error) {
      toast.error('Failed to extract inspection table from PDF');
    } finally {
      setIsExtractingTable(false);
    }
  };

  const drawingFile =
    bomItem.file2dPath ||
    bomItem.file_2d_path ||
    bomItem.drawingFile ||
    bomItem.cadFile2D ||
    bomItem.drawing2DFile ||
    bomItem.drawing_2d ||
    bomItem.drawing_file;

  const handleOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isAnnotationMode) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;

    const balloonId = `balloon-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const nextNumber = balloons.length + 1;
    const newBalloon = {
      id: balloonId,
      number: nextNumber,
      x,
      y,
      shape: activeShape,
      page: currentPage,
    };

    const updatedBalloons = [...balloons, newBalloon];
    setBalloons(updatedBalloons);
    if (onBalloonsChanged) onBalloonsChanged(updatedBalloons);
  };

  const deleteBalloon = (balloonId: string) => {
    const filtered = balloons.filter((b) => b.id !== balloonId);
    const updatedBalloons = filtered.map((balloon, index) => ({
      ...balloon,
      number: index + 1,
    }));
    setBalloons(updatedBalloons);
    if (onBalloonsChanged) onBalloonsChanged(updatedBalloons);
    setSelectedBalloon(null);
  };

  const updateBalloonPosition = (balloonId: string, x: number, y: number) => {
    const updatedBalloons = balloons.map((balloon) =>
      balloon.id === balloonId ? { ...balloon, x, y } : balloon,
    );
    setBalloons(updatedBalloons);
    if (onBalloonsChanged) onBalloonsChanged(updatedBalloons);
  };

  const updateBalloonShape = (
    balloonId: string,
    shape: 'circle' | 'square' | 'diamond',
  ) => {
    const updatedBalloons = balloons.map((balloon) =>
      balloon.id === balloonId ? { ...balloon, shape } : balloon,
    );
    setBalloons(updatedBalloons);
    if (onBalloonsChanged) onBalloonsChanged(updatedBalloons);
  };

  const updateBalloonNumber = (balloonId: string, newNumber: number) => {
    const existingBalloon = balloons.find(
      (b) => b.number === newNumber && b.id !== balloonId,
    );
    if (existingBalloon) {
      toast.error(`Number ${newNumber} already exists`);
      return false;
    }

    const updatedBalloons = balloons.map((balloon) =>
      balloon.id === balloonId ? { ...balloon, number: newNumber } : balloon,
    );
    setBalloons(updatedBalloons);
    if (onBalloonsChanged) onBalloonsChanged(updatedBalloons);
    return true;
  };

  const handleMouseDown = (e: React.MouseEvent, balloonId: string) => {
    if (!isAnnotationMode) return;

    e.stopPropagation();
    setSelectedBalloon(balloonId);
    setIsDragging(true);

    const balloon = balloons.find((b) => b.id === balloonId);
    if (!balloon) return;

    const containerRect = (
      e.currentTarget.closest('[data-pdf-container]') as HTMLElement
    )?.getBoundingClientRect();
    if (!containerRect) return;

    const balloonX = (balloon.x / 100) * containerRect.width;
    const balloonY = (balloon.y / 100) * containerRect.height;

    setDragOffset({
      x: e.clientX - (containerRect.left + balloonX),
      y: e.clientY - (containerRect.top + balloonY),
    });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !selectedBalloon || !isAnnotationMode) return;

    const containerRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x =
      ((e.clientX - dragOffset.x - containerRect.left) / containerRect.width) * 100;
    const y =
      ((e.clientY - dragOffset.y - containerRect.top) / containerRect.height) * 100;

    const constrainedX = Math.max(2, Math.min(98, x));
    const constrainedY = Math.max(2, Math.min(98, y));

    updateBalloonPosition(selectedBalloon, constrainedX, constrainedY);
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    setDragOffset({ x: 0, y: 0 });
  };

  const handleDoubleClick = (e: React.MouseEvent, balloonId: string) => {
    if (!isAnnotationMode) return;

    e.stopPropagation();
    const balloon = balloons.find((b) => b.id === balloonId);
    if (balloon) {
      setEditingNumber(balloonId);
      setTempNumber(balloon.number);
    }
  };

  const saveEditedNumber = () => {
    if (editingNumber && tempNumber > 0) {
      if (updateBalloonNumber(editingNumber, tempNumber)) {
        setEditingNumber(null);
        toast.success(`Updated balloon number to ${tempNumber}`);
      }
    } else {
      setEditingNumber(null);
    }
  };

  const cancelEditNumber = () => {
    setEditingNumber(null);
    setTempNumber(0);
  };

  const toggleAnnotationMode = () => {
    setIsAnnotationMode(!isAnnotationMode);
    if (isAnnotationMode) {
      localStorage.setItem(balloonStorageKey, JSON.stringify(balloons));
      toast.success(`Saved ${balloons.length} balloon annotations`);
      setSelectedBalloon(null);
    }
  };

  const downloadPDFWithBalloons = async () => {
    if (!pdfUrl) {
      toast.error('No PDF URL available');
      return;
    }

    if (balloons.length === 0) {
      window.open(pdfUrl, '_blank');
      return;
    }

    setIsGeneratingPDF(true);
    try {
      const { PDFDocument, rgb } = await import('pdf-lib');

      const response = await fetch(pdfUrl);
      if (!response.ok) {
        throw new Error('Failed to fetch original PDF');
      }

      const existingPdfBytes = await response.arrayBuffer();
      const pdfDoc = await PDFDocument.load(existingPdfBytes);

      const pages = pdfDoc.getPages();
      if (pages.length === 0) {
        throw new Error('PDF has no pages');
      }

      const pdfContainer = document.querySelector('[data-pdf-container]') as HTMLElement;
      if (!pdfContainer) {
        throw new Error('PDF container not found');
      }
      const containerRect = pdfContainer.getBoundingClientRect();

      balloons.forEach((balloon) => {
        const pageNumber = balloon.page || 1;
        const pageIndex = Math.min(pages.length - 1, Math.max(0, pageNumber - 1));
        const targetPage = pages[pageIndex];
        if (!targetPage) return;

        const { width, height } = targetPage.getSize();

        const containerAspectRatio = containerRect.width / containerRect.height;
        const pdfAspectRatio = width / height;

        let displayedPDFWidth, displayedPDFHeight;

        if (containerAspectRatio > pdfAspectRatio) {
          displayedPDFHeight = containerRect.height;
          displayedPDFWidth = displayedPDFHeight * pdfAspectRatio;
        } else {
          displayedPDFWidth = containerRect.width;
          displayedPDFHeight = displayedPDFWidth / pdfAspectRatio;
        }

        const offsetX = (containerRect.width - displayedPDFWidth) / 2;
        const offsetY = (containerRect.height - displayedPDFHeight) / 2;

        const relativeX = (balloon.x / 100) * containerRect.width - offsetX;
        const relativeY = (balloon.y / 100) * containerRect.height - offsetY;

        const pdfX = (relativeX / displayedPDFWidth) * width;
        const pdfY = height - (relativeY / displayedPDFHeight) * height;

        const shape = (balloon as any).shape || 'circle';
        const redColor = rgb(0.85, 0.15, 0.15);
        const whiteColor = rgb(1, 1, 1);

        if (shape === 'square') {
          const size = 12.5;
          targetPage.drawRectangle({
            x: pdfX - size / 2,
            y: pdfY - size / 2,
            width: size,
            height: size,
            color: whiteColor,
            borderColor: redColor,
            borderWidth: 1.5,
          });
        } else if (shape === 'diamond') {
          const r = 9;
          targetPage.drawSvgPath(`M 0 -${r} L ${r} 0 L 0 ${r} L -${r} 0 Z`, {
            x: pdfX,
            y: pdfY,
            color: whiteColor,
            borderColor: redColor,
            borderWidth: 1.5,
          });
        } else {
          targetPage.drawCircle({
            x: pdfX,
            y: pdfY,
            size: 8,
            color: whiteColor,
            borderColor: redColor,
            borderWidth: 1.5,
          });
        }

        const numberText = balloon.number.toString();
        targetPage.drawText(numberText, {
          x: pdfX - (numberText.length > 1 ? 3.2 : 1.8),
          y: pdfY - 2.5,
          size: 6.5,
          color: redColor,
        });
      });

      pdfDoc.setTitle(
        `${bomItem.partNumber || bomItem.name || 'Drawing'} - Balloon Annotated`,
      );
      pdfDoc.setSubject('Technical Drawing with Balloon Annotations');
      pdfDoc.setCreator('EMITHRAN Quality Control System');
      pdfDoc.setProducer('PDF-lib');
      pdfDoc.setCreationDate(new Date());
      pdfDoc.setModificationDate(new Date());

      const pdfBytes = await pdfDoc.save();

      const blob = new Blob([pdfBytes.buffer as ArrayBuffer], {
        type: 'application/pdf',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${bomItem.partNumber || bomItem.name || 'drawing'}-with-balloons.pdf`;
      a.click();
      URL.revokeObjectURL(url);

      toast.success(`Downloaded PDF with ${balloons.length} balloon annotations`);
    } catch (error) {
      toast.error(
        'Failed to generate PDF with balloons. Downloading original PDF instead.',
      );
      window.open(pdfUrl, '_blank');
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  useEffect(() => {
    if (drawingFile && bomItem.id) {
      loadPDF();
      loadBalloonsFromStorage();
    }
  }, [drawingFile, bomItem.id]);

  const loadBalloonsFromStorage = () => {
    try {
      const savedBalloons = localStorage.getItem(balloonStorageKey);
      if (savedBalloons) {
        const parsed = JSON.parse(savedBalloons);
        setBalloons(parsed);
      }

      if (window.savedBalloonData && window.savedBalloonData[bomItem.id]) {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        setBalloons(window.savedBalloonData[bomItem.id]!);
      }
    } catch (error) {
      // Error loading balloons from storage
    }
  };

  useEffect(() => {
    if (balloons.length > 0 || localStorage.getItem(balloonStorageKey)) {
      localStorage.setItem(balloonStorageKey, JSON.stringify(balloons));

      if (!window.balloonDataForSave) window.balloonDataForSave = {};
      window.balloonDataForSave[bomItem.id] = balloons;
    }

    if (balloons.length > 0 && onSaveToDatabaseSilently) {
      const timer = setTimeout(() => {
        onSaveToDatabaseSilently();
      }, 2000);

      return () => clearTimeout(timer);
    }

    return undefined;
  }, [balloons, balloonStorageKey, bomItem.id]);

  const loadPDF = async () => {
    if (!drawingFile) return;

    setLoading(true);
    setError(null);

    try {
      const headers = JSON_HEADERS;
      const response = await fetch(
        `${apiConfig.endpoints.api.v1}/bom-items/${bomItem.id}/file-url/2d`,
        {
          headers,
        },
      );

      if (response.ok) {
        const data = await response.json();

        const signedUrl =
          data.url ||
          data.signedUrl ||
          data.downloadUrl ||
          data.fileUrl ||
          data.data?.url;

        if (signedUrl) {
          const proxyUrl = `/api/file-proxy?url=${encodeURIComponent(signedUrl)}`;
          setPdfUrl(proxyUrl);
          setCurrentPage(1);

          try {
            const { PDFDocument } = await import('pdf-lib');
            const pdfResp = await fetch(proxyUrl, { credentials: 'include' });
            if (pdfResp.ok) {
              const pdfBuf = await pdfResp.arrayBuffer();
              const doc = await PDFDocument.load(pdfBuf);
              const count = doc.getPageCount();
              if (count && count > 0) setTotalPages(count);
            }
          } catch (e) {
            console.error('Failed to detect PDF page count:', e);
          }
        } else {
          throw new Error(
            `No URL returned from server. Response: ${JSON.stringify(data)}`,
          );
        }
      } else {
        const errorText = await response.text();
        throw new Error(`Failed to get PDF URL: ${response.status} - ${errorText}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load PDF');
    } finally {
      setLoading(false);
    }
  };

  if (!drawingFile) {
    return (
      <div className="space-y-2">
        <div className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-border rounded-lg">
          <FileText className="h-12 w-12 mb-3 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            No 2D drawing file found for this item
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Looked for: file2dPath, file_2d_path, drawingFile, cadFile2D, drawing2DFile
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="w-full overflow-hidden">
        {loading ? (
          <div className="p-8 bg-muted/30 rounded-lg">
            <ListSkeleton rows={3} label="Loading 2D Drawing..." />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center p-8 bg-muted/30 rounded-lg">
            <FileText className="h-12 w-12 mb-3 text-muted-foreground" />
            <p className="text-sm text-destructive mb-2">Failed to load PDF</p>
            <p className="text-xs text-muted-foreground mb-3">{error}</p>
            <Button onClick={loadPDF} variant="outline" size="sm">
              Try Again
            </Button>
          </div>
        ) : pdfUrl ? (
          <div>
            <div className="flex flex-col lg:flex-row lg:items-center gap-2 px-3 py-2 bg-muted border-b">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <FileText className="h-4 w-4 text-primary shrink-0" />
                <span className="text-sm font-medium truncate">
                  {bomItem.partNumber || bomItem.name} — 2D Drawing
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  onClick={toggleAnnotationMode}
                  variant={isAnnotationMode ? 'destructive' : 'default'}
                  size="sm"
                  className={
                    isAnnotationMode
                      ? 'bg-destructive hover:bg-destructive/90 text-white'
                      : 'bg-primary hover:bg-primary/90 text-primary-foreground'
                  }
                >
                  <Edit3 className="h-4 w-4 lg:mr-1" />
                  <span className="hidden lg:inline">
                    {isAnnotationMode ? 'Save Balloons' : 'Add Balloons'}
                  </span>
                </Button>
                {isAnnotationMode && balloons.length > 0 && (
                  <Button
                    onClick={() => {
                      setBalloons([]);
                      setSelectedBalloon(null);
                    }}
                    variant="outline"
                    size="sm"
                  >
                    Clear All
                  </Button>
                )}
                {isAnnotationMode && (
                  <div className="flex items-center gap-1 bg-muted/50 border rounded-md p-1">
                    <span className="text-[11px] font-semibold text-muted-foreground px-1 hidden sm:inline">
                      Shape:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveShape('circle');
                        if (selectedBalloon)
                          updateBalloonShape(selectedBalloon, 'circle');
                      }}
                      className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 font-medium transition-all ${
                        activeShape === 'circle'
                          ? 'bg-destructive/10 text-destructive border border-destructive/40 font-bold shadow-xs'
                          : 'hover:bg-muted text-foreground'
                      }`}
                      title="Circle Outline"
                    >
                      <span className="w-3 h-3 rounded-full border-2 border-destructive/40 inline-block bg-card" />
                      <span className="hidden sm:inline">Circle</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveShape('square');
                        if (selectedBalloon)
                          updateBalloonShape(selectedBalloon, 'square');
                      }}
                      className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 font-medium transition-all ${
                        activeShape === 'square'
                          ? 'bg-destructive/10 text-destructive border border-destructive/40 font-bold shadow-xs'
                          : 'hover:bg-muted text-foreground'
                      }`}
                      title="Square Outline"
                    >
                      <span className="w-3 h-3 rounded-[2px] border-2 border-destructive/40 inline-block bg-card" />
                      <span className="hidden sm:inline">Square</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveShape('diamond');
                        if (selectedBalloon)
                          updateBalloonShape(selectedBalloon, 'diamond');
                      }}
                      className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 font-medium transition-all ${
                        activeShape === 'diamond'
                          ? 'bg-destructive/10 text-destructive border border-destructive/40 font-bold shadow-xs'
                          : 'hover:bg-muted text-foreground'
                      }`}
                      title="Diamond Outline"
                    >
                      <span className="w-3 h-3 rotate-45 border-2 border-destructive/40 inline-block bg-card transform scale-90" />
                      <span className="hidden sm:inline">Diamond</span>
                    </button>
                  </div>
                )}
                {pdfUrl && (
                  <div className="flex items-center gap-1 bg-primary/80 border border-primary/40 rounded-md px-2 py-0.5 shadow-xs">
                    <span className="text-[11px] font-bold text-primary hidden sm:inline">
                      Sheet:
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0 font-bold hover:bg-primary/10 text-primary"
                      disabled={currentPage <= 1}
                      onClick={() => {
                        setCurrentPage((prev) => Math.max(1, prev - 1));
                        setSelectedBalloon(null);
                      }}
                      title="Previous Sheet"
                    >
                      ‹
                    </Button>
                    <span className="text-xs font-extrabold px-2 py-0.5 bg-card border border-primary/40 rounded text-primary shadow-inner">
                      {currentPage} / {totalPages}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0 font-bold hover:bg-primary/10 text-primary"
                      onClick={() => {
                        setCurrentPage((prev) => {
                          const next = prev + 1;
                          if (next > totalPages) setTotalPages(next);
                          return next;
                        });
                        setSelectedBalloon(null);
                      }}
                      title="Next Sheet"
                    >
                      ›
                    </Button>
                  </div>
                )}
                {isAnnotationMode && (
                  <span className="hidden xl:inline text-xs text-destructive font-medium">
                    {isDragging ? 'Dragging…' : `Click to add • Sheet ${currentPage}`}
                  </span>
                )}
                <Button
                  onClick={() => window.open(`${pdfUrl}#page=${currentPage}`, '_blank')}
                  variant="outline"
                  size="sm"
                  title="Open Full Size"
                >
                  <Download className="h-4 w-4 lg:mr-1" />
                  <span className="hidden lg:inline">Open Full Size</span>
                </Button>
                <Button
                  onClick={downloadPDFWithBalloons}
                  variant="outline"
                  size="sm"
                  disabled={isGeneratingPDF}
                  title={balloons.length > 0 ? 'Download with Balloons' : 'Download PDF'}
                >
                  {isGeneratingPDF ? (
                    <div className="animate-spin h-4 w-4 lg:mr-1">⟳</div>
                  ) : (
                    <Download className="h-4 w-4 lg:mr-1" />
                  )}
                  <span className="hidden lg:inline">
                    {balloons.length > 0 ? 'Download with Balloons' : 'Download PDF'}
                  </span>
                </Button>
                <Button
                  onClick={extractInspectionTableFromPDF}
                  variant="default"
                  size="sm"
                  disabled={!pdfUrl || isExtractingTable}
                  className="bg-success text-success-foreground hover:bg-success/90"
                  title="Extract Table Data"
                >
                  {isExtractingTable ? (
                    <div className="animate-spin h-4 w-4 lg:mr-1">⟳</div>
                  ) : (
                    <Download className="h-4 w-4 lg:mr-1" />
                  )}
                  <span className="hidden lg:inline">Extract Table Data</span>
                </Button>
              </div>
            </div>

            <div
              className={`w-full relative ${isAnnotationMode ? 'cursor-crosshair' : ''} h-[50vh] lg:h-[85vh]`}
              onClick={isAnnotationMode ? handleOverlayClick : undefined}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              onWheel={(e) => {
                const now = Date.now();
                if (now - lastScrollTimeRef.current < 400) return;
                if (Math.abs(e.deltaY) < 40) return;
                lastScrollTimeRef.current = now;
                if (e.deltaY > 0) {
                  setCurrentPage((prev) => {
                    const next = prev + 1;
                    if (next > totalPages) setTotalPages(next);
                    return next;
                  });
                  setSelectedBalloon(null);
                } else if (e.deltaY < 0 && currentPage > 1) {
                  setCurrentPage((prev) => Math.max(1, prev - 1));
                  setSelectedBalloon(null);
                }
              }}
              data-pdf-container
            >
              <iframe
                key={`pdf-page-${currentPage}`}
                src={`${pdfUrl}#view=Fit&zoom=page-fit&scrollbar=0&toolbar=0&navpanes=0&statusbar=0&messages=0&page=${currentPage}`}
                title="2D Technical Drawing"
                className="absolute inset-0 w-full h-full border-0"
                style={{
                  pointerEvents: isAnnotationMode
                    ? 'none'
                    : balloons.length > 0 && !isAnnotationMode
                      ? 'none'
                      : 'auto',
                  overflow: 'hidden',
                  border: 'none',
                  margin: '0',
                  padding: '0',
                }}
                scrolling="no"
                frameBorder="0"
                marginHeight={0}
                marginWidth={0}
              />

              {(isAnnotationMode || balloons.length > 0) && (
                <>
                  {balloons
                    .filter((balloon) => (balloon.page || 1) === currentPage)
                    .map((balloon) => (
                      <div
                        key={balloon.id}
                        className={`absolute transform -translate-x-1/2 -translate-y-1/2 transition-all select-none ${
                          isAnnotationMode
                            ? isDragging && selectedBalloon === balloon.id
                              ? 'cursor-grabbing'
                              : 'cursor-grab'
                            : 'cursor-default'
                        } ${
                          selectedBalloon === balloon.id && isAnnotationMode
                            ? 'ring-4 ring-primary/40 ring-opacity-50'
                            : ''
                        } ${
                          isDragging && selectedBalloon === balloon.id
                            ? 'z-50 scale-110'
                            : ''
                        }`}
                        style={{
                          left: `${balloon.x}%`,
                          top: `${balloon.y}%`,
                          zIndex: 10,
                        }}
                        onMouseDown={(e) => handleMouseDown(e, balloon.id)}
                        onDoubleClick={(e) => handleDoubleClick(e, balloon.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isAnnotationMode && !isDragging)
                            setSelectedBalloon(balloon.id);
                        }}
                      >
                        <div className="relative">
                          {((balloon as any).shape || 'circle') === 'square' ? (
                            <div
                              className={`w-6 h-6 rounded-[2px] border-2 flex items-center justify-center text-[11px] font-bold shadow-md transition-all ${
                                selectedBalloon === balloon.id && isAnnotationMode
                                  ? 'border-destructive/40 bg-destructive/10 text-destructive scale-110 ring-2 ring-red-500/30'
                                  : `border-destructive/40 bg-card/95 text-destructive ${isAnnotationMode ? 'hover:bg-destructive/10' : ''}`
                              } ${isDragging && selectedBalloon === balloon.id ? 'shadow-2xl scale-110' : ''}`}
                            >
                              {editingNumber === balloon.id ? (
                                <input
                                  type="number"
                                  value={tempNumber}
                                  onChange={(e) =>
                                    setTempNumber(parseInt(e.target.value) || 0)
                                  }
                                  onBlur={saveEditedNumber}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') saveEditedNumber();
                                    if (e.key === 'Escape') cancelEditNumber();
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  autoFocus
                                  className="w-6 h-6 text-xs text-center bg-transparent text-destructive border-0 outline-0 appearance-none font-bold"
                                  min="1"
                                  max="99"
                                />
                              ) : (
                                balloon.number
                              )}
                            </div>
                          ) : ((balloon as any).shape || 'circle') === 'diamond' ? (
                            <div
                              className={`w-8 h-8 flex items-center justify-center relative transition-all ${
                                selectedBalloon === balloon.id && isAnnotationMode
                                  ? 'scale-110'
                                  : ''
                              } ${isDragging && selectedBalloon === balloon.id ? 'shadow-2xl scale-110' : ''}`}
                            >
                              <div
                                className={`absolute inset-0 w-7 h-7 m-auto rotate-45 rounded-[2px] border-2 shadow-md transition-all ${
                                  selectedBalloon === balloon.id && isAnnotationMode
                                    ? 'border-destructive/40 bg-destructive/10 ring-2 ring-red-500/30'
                                    : `border-destructive/40 bg-card/95 ${isAnnotationMode ? 'hover:bg-destructive/10' : ''}`
                                }`}
                              />
                              <div className="relative z-10 flex items-center justify-center">
                                {editingNumber === balloon.id ? (
                                  <input
                                    type="number"
                                    value={tempNumber}
                                    onChange={(e) =>
                                      setTempNumber(parseInt(e.target.value) || 0)
                                    }
                                    onBlur={saveEditedNumber}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') saveEditedNumber();
                                      if (e.key === 'Escape') cancelEditNumber();
                                    }}
                                    onClick={(e) => e.stopPropagation()}
                                    autoFocus
                                    className="w-6 h-6 text-xs text-center bg-transparent text-destructive border-0 outline-0 appearance-none font-bold"
                                    min="1"
                                    max="99"
                                  />
                                ) : (
                                  <span className="text-xs font-bold text-destructive">
                                    {balloon.number}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div
                              className={`w-8 h-8 rounded-full border-2 flex items-center justify-center text-xs font-bold shadow-md transition-all ${
                                selectedBalloon === balloon.id && isAnnotationMode
                                  ? 'border-destructive/40 bg-destructive/10 text-destructive scale-110 ring-2 ring-red-500/30'
                                  : `border-destructive/40 bg-card/95 text-destructive ${isAnnotationMode ? 'hover:bg-destructive/10' : ''}`
                              } ${isDragging && selectedBalloon === balloon.id ? 'shadow-2xl scale-110' : ''}`}
                            >
                              {editingNumber === balloon.id ? (
                                <input
                                  type="number"
                                  value={tempNumber}
                                  onChange={(e) =>
                                    setTempNumber(parseInt(e.target.value) || 0)
                                  }
                                  onBlur={saveEditedNumber}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') saveEditedNumber();
                                    if (e.key === 'Escape') cancelEditNumber();
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  autoFocus
                                  className="w-6 h-6 text-xs text-center bg-transparent text-destructive border-0 outline-0 appearance-none font-bold"
                                  min="1"
                                  max="99"
                                />
                              ) : (
                                balloon.number
                              )}
                            </div>
                          )}
                          {selectedBalloon === balloon.id && isAnnotationMode && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteBalloon(balloon.id);
                              }}
                              className="absolute -top-1 -right-1 w-4 h-4 bg-card text-foreground rounded-full flex items-center justify-center text-xs hover:bg-accent z-20"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                  {balloons.filter((b) => (b.page || 1) === currentPage).length === 0 &&
                    isAnnotationMode && (
                      <div
                        className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/10"
                        style={{ zIndex: 5 }}
                      >
                        <div className="bg-card/95 rounded-lg p-4 text-center border border-destructive/40 shadow-lg">
                          <div className="w-8 h-8 bg-card rounded-full border-2 border-destructive/40 flex items-center justify-center mx-auto mb-2 shadow-xs">
                            <span className="text-destructive font-bold text-sm">
                              {balloons.length + 1}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-foreground">
                            Click anywhere on Sheet {currentPage} to place balloon #
                            {balloons.length + 1}
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">
                            Choose shape (Circle, Square, Diamond) or Sheet above
                          </p>
                        </div>
                      </div>
                    )}
                </>
              )}

              {pdfUrl && (
                <>
                  {currentPage > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCurrentPage((prev) => Math.max(1, prev - 1));
                        setSelectedBalloon(null);
                      }}
                      className="absolute left-3 top-1/2 -translate-y-1/2 z-40 bg-card/95 hover:bg-primary/10 border border-primary/40 text-primary rounded-full w-10 h-10 flex items-center justify-center shadow-lg transition-all text-lg font-extrabold hover:scale-105 select-none"
                      title="Previous Sheet (Scroll up)"
                    >
                      ‹
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCurrentPage((prev) => {
                        const next = prev + 1;
                        if (next > totalPages) setTotalPages(next);
                        return next;
                      });
                      setSelectedBalloon(null);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-40 bg-card/95 hover:bg-primary/10 border border-primary/40 text-primary rounded-full w-10 h-10 flex items-center justify-center shadow-lg transition-all text-lg font-extrabold hover:scale-105 select-none"
                    title="Next Sheet (Scroll down)"
                  >
                    ›
                  </button>

                  <div className="absolute bottom-4 right-4 z-40 bg-card/95 backdrop-blur-sm border border-primary/40 rounded-lg shadow-lg px-3 py-1.5 flex items-center gap-2 select-none">
                    <span className="text-xs font-bold text-foreground">
                      Sheet {currentPage} of {totalPages}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 w-6 p-0 text-xs font-bold"
                        disabled={currentPage <= 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCurrentPage((prev) => Math.max(1, prev - 1));
                          setSelectedBalloon(null);
                        }}
                      >
                        ‹
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 w-6 p-0 text-xs font-bold"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCurrentPage((prev) => {
                            const next = prev + 1;
                            if (next > totalPages) setTotalPages(next);
                            return next;
                          });
                          setSelectedBalloon(null);
                        }}
                      >
                        ›
                      </Button>
                    </div>
                    <span className="text-[11px] text-muted-foreground ml-1 font-medium">
                      ({balloons.filter((b) => (b.page || 1) === currentPage).length} on
                      this sheet)
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function QualityInspectionPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.id as string;
  const inspectionId = params.inspectionId as string;

  const { user } = useAuth();

  const inspectionQuery = useQualityInspection(inspectionId);
  const {
    data: inspection,
    isLoading: inspectionLoading,
    error: inspectionError,
  } = inspectionQuery;

  const bomItemsQuery = useQuery({
    queryKey: ['bom-items', 'list', inspection?.bomId],
    queryFn: async () => {
      const response = await fetch(
        `${apiConfig.endpoints.api.v1}/bom-items?bomId=${inspection?.bomId}`,
        {
          headers: JSON_HEADERS,
        },
      );

      if (!response.ok) throw new Error(`Failed to fetch BOM items: ${response.status}`);
      return await response.json();
    },
    enabled: !!user && !!inspection?.bomId,
    staleTime: 1000 * 60 * 2,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const {
    data: bomItemsData,
    isLoading: bomItemsLoading,
    error: bomItemsError,
  } = bomItemsQuery;

  const bomItems = useMemo(() => {
    const items: any[] = bomItemsData?.data?.items || bomItemsData?.items || [];
    const selected = new Set(inspection?.selectedItems ?? []);
    return items.filter((item: any) => selected.has(item.id));
  }, [bomItemsData, inspection?.selectedItems]);

  const saveInspectionReport = useSaveDetailedInspectionReport();
  const updateInspection = useUpdateQualityInspection();
  const { data: existingReport, isLoading: reportLoading } =
    useDetailedInspectionReport(inspectionId);

  const [balloonDrawingEditMode, setBalloonDrawingEditMode] = useState(false);
  const [finalInspectionEditMode, setFinalInspectionEditMode] = useState(false);
  const [inspectionTableEditMode, setInspectionTableEditMode] = useState(false);

  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [, setPartReports] = useState<Record<string, any>>({});

  const activeBomItem = useMemo(() => {
    if (!bomItems || bomItems.length === 0) return null;
    return (
      bomItems.find(
        (item: any, idx: number) =>
          (item.id || item.partNumber || `item-${idx}`) === selectedPartId,
      ) || bomItems[0]
    );
  }, [bomItems, selectedPartId]);

  const handlePartSwitch = (targetId: string) => {
    if (selectedPartId === targetId) return;
    const currentId =
      selectedPartId || bomItems[0]?.id || bomItems[0]?.partNumber || 'item-0';

    setPartReports((prev) => ({
      ...prev,
      [currentId]: {
        partName,
        material,
        surfaceTreatment,
        drawingTitle,
        drawingSize,
        rawMaterial,
        inspectionRows,
        generalRemarks,
      },
    }));

    setSelectedPartId(targetId);

    const targetItem =
      bomItems.find(
        (i: any, idx: number) => (i.id || i.partNumber || `item-${idx}`) === targetId,
      ) || bomItems[0];
    if (targetItem) {
      setPartReports((prev) => {
        const cached = prev[targetId];
        if (cached) {
          setPartName(cached.partName || targetItem.partNumber || targetItem.name || '');
          setMaterial(
            cached.material || targetItem.materialGrade || targetItem.material || '',
          );
          setSurfaceTreatment(cached.surfaceTreatment || '');
          setDrawingTitle(
            cached.drawingTitle ||
              (targetItem.partNumber || targetItem.name || '').toUpperCase(),
          );
          setDrawingSize(cached.drawingSize || 'A4');
          setRawMaterial(
            cached.rawMaterial || targetItem.materialGrade || targetItem.material || '',
          );
          setInspectionRows(cached.inspectionRows || []);
          setGeneralRemarks(cached.generalRemarks || '');
        } else {
          setPartName(targetItem.partNumber || targetItem.name || '');
          setMaterial(targetItem.materialGrade || targetItem.material || '');
          setSurfaceTreatment('');
          setDrawingTitle((targetItem.partNumber || targetItem.name || '').toUpperCase());
          setDrawingSize('A4');
          setRawMaterial(targetItem.materialGrade || targetItem.material || '');
          setInspectionRows([]);
          setGeneralRemarks('');
        }
        return prev;
      });
    }
  };

  const [partName, setPartName] = useState('');
  const [material, setMaterial] = useState('');
  const [surfaceTreatment, setSurfaceTreatment] = useState('');
  const [drawingTitle, setDrawingTitle] = useState('');
  const [drawingSize, setDrawingSize] = useState('A4');

  const [balloons, setBalloons] = useState<
    Array<{
      id: string;
      number: number;
      x: number;
      y: number;
    }>
  >([]);

  const [companyName, setCompanyName] = useState('');
  const [revisionNumber, setRevisionNumber] = useState('');
  const [inspectionDate, setInspectionDate] = useState<string>(
    new Date().toISOString().split('T')[0] ?? '',
  );
  const [rawMaterial, setRawMaterial] = useState('');
  const [inspectionBy, setInspectionBy] = useState('');
  const [approvedBy, setApprovedBy] = useState('');

  const [sampleCount, setSampleCount] = useState(5);

  const [inspectionRows, setInspectionRows] = useState<any[]>([]);

  const [generalRemarks, setGeneralRemarks] = useState('');
  const [status, setStatus] = useState('release');
  const [lastSavedTime, setLastSavedTime] = useState<string>('');

  const persistenceKey = `qc-inspection-${inspectionId}`;

  useEffect(() => {
    try {
      const savedData = localStorage.getItem(persistenceKey);
      if (savedData) {
        const parsed = JSON.parse(savedData);

        if (parsed.inspectionRows && parsed.inspectionRows.length > 0) {
          setInspectionRows(parsed.inspectionRows);
        }
        if (parsed.generalRemarks) {
          setGeneralRemarks(parsed.generalRemarks);
        }
        if (parsed.sampleCount) {
          setSampleCount(parsed.sampleCount);
        }

        if (parsed.partName) setPartName(parsed.partName);
        if (parsed.material) setMaterial(parsed.material);
        if (parsed.surfaceTreatment) setSurfaceTreatment(parsed.surfaceTreatment);
        if (parsed.drawingTitle) setDrawingTitle(parsed.drawingTitle);
        if (parsed.drawingSize) setDrawingSize(parsed.drawingSize);
        if (parsed.companyName) setCompanyName(parsed.companyName);
        if (parsed.revisionNumber) setRevisionNumber(parsed.revisionNumber);
        if (parsed.inspectionDate) setInspectionDate(parsed.inspectionDate);
        if (parsed.rawMaterial) setRawMaterial(parsed.rawMaterial);
        if (parsed.inspectionBy) setInspectionBy(parsed.inspectionBy);
        if (parsed.approvedBy) setApprovedBy(parsed.approvedBy);

        if (parsed.balloonData) {
          window.savedBalloonData = parsed.balloonData;
        }
      }
    } catch (error) {
      // Error loading persisted inspection data
    }
  }, [inspectionId]);

  useEffect(() => {
    const dataToSave = {
      inspectionRows,
      generalRemarks,
      sampleCount,
      partName,
      material,
      surfaceTreatment,
      drawingTitle,
      drawingSize,
      companyName,
      revisionNumber,
      inspectionDate,
      rawMaterial,
      inspectionBy,
      approvedBy,
      balloonData: window.balloonDataForSave || {},
      lastUpdated: new Date().toISOString(),
    };

    try {
      localStorage.setItem(persistenceKey, JSON.stringify(dataToSave));
    } catch (error) {
      // Error saving inspection data to localStorage
    }
  }, [
    inspectionRows,
    generalRemarks,
    sampleCount,
    partName,
    material,
    surfaceTreatment,
    drawingTitle,
    drawingSize,
    companyName,
    revisionNumber,
    inspectionDate,
    rawMaterial,
    inspectionBy,
    approvedBy,
    persistenceKey,
  ]);

  useEffect(() => {
    if (bomItems.length > 0) {
      if (!selectedPartId) {
        const initialId = bomItems[0].id || bomItems[0].partNumber || 'item-0';
        setSelectedPartId(initialId);
      }
      if (!partName && activeBomItem) {
        setPartName(activeBomItem.partNumber || activeBomItem.name || '');
        setMaterial(activeBomItem.materialGrade || activeBomItem.material || '');
        setRawMaterial(activeBomItem.materialGrade || activeBomItem.material || '');
        setDrawingTitle(
          (activeBomItem.partNumber || activeBomItem.name || '').toUpperCase(),
        );
      }
    }
  }, [bomItems, activeBomItem, selectedPartId, partName]);

  useEffect(() => {
    if (
      existingReport &&
      !reportLoading &&
      existingReport !== null &&
      typeof existingReport === 'object' &&
      existingReport.inspectionId
    ) {
      try {
        const { balloonDrawing } = existingReport;
        if (balloonDrawing) {
          setPartName(balloonDrawing.partName || '');
          setMaterial(balloonDrawing.material || '');
          setSurfaceTreatment(balloonDrawing.surfaceTreatment || '');
          setDrawingTitle(balloonDrawing.drawingTitle || '');
          setDrawingSize(balloonDrawing.drawingSize || 'A4');

          if (
            balloonDrawing.balloonAnnotations &&
            balloonDrawing.balloonAnnotations.length > 0
          ) {
            setBalloons(balloonDrawing.balloonAnnotations);
          }
        }

        const { finalInspectionReport } = existingReport;
        if (finalInspectionReport) {
          const todayStr: string = new Date().toISOString().slice(0, 10);
          setCompanyName(finalInspectionReport.companyName || '');
          setRevisionNumber(finalInspectionReport.revisionNumber || '');
          setInspectionDate(finalInspectionReport.inspectionDate || todayStr);
          setRawMaterial(finalInspectionReport.rawMaterial || '');
          setInspectionBy(finalInspectionReport.inspectionBy || '');
          setApprovedBy(finalInspectionReport.approvedBy || '');
          setGeneralRemarks(finalInspectionReport.generalRemarks || '');
          const dbStatus = finalInspectionReport.status || 'draft';
          setStatus(dbStatus);
        }

        const { inspectionTable } = existingReport;
        if (inspectionTable && inspectionTable.measurements) {
          setSampleCount(inspectionTable.samples || 5);
          setInspectionRows(
            inspectionTable.measurements.map((m) => ({
              id: m.id,
              specification: m.specification || '',
              nominal: m.nominal?.toString() || '',
              plusTol: m.plusTolerance?.toString() || '',
              minusTol: m.minusTolerance?.toString() || '',
              method: m.method || '',
              samples: Array.isArray(m.sampleValues)
                ? m.sampleValues.map((v) => v?.toString() || '')
                : Array(5).fill(''),
              remarks: m.remarks || '',
            })),
          );
        }
      } catch (error) {
        toast.error('Failed to load existing report data');
      }
    } else if (existingReport === null && !reportLoading) {
      if (inspectionRows.length === 0) {
        setInspectionRows([
          {
            id: 'row-1',
            specification: '',
            nominal: '',
            plusTol: '',
            minusTol: '',
            method: '',
            samples: Array(5).fill(''),
            remarks: '',
          },
        ]);
      }
    }
  }, [existingReport, reportLoading]);

  const updateSampleCount = (newCount: number) => {
    const limitedCount = Math.min(Math.max(newCount, 1), 5);
    setSampleCount(limitedCount);
    setInspectionRows(
      inspectionRows.map((row) => ({
        ...row,
        samples: Array(limitedCount)
          .fill('')
          .map((_, i) => row.samples[i] || ''),
      })),
    );
  };

  const addInspectionRow = () => {
    const maxNumericId =
      inspectionRows.length > 0
        ? Math.max(
            ...inspectionRows.map((row) => {
              if (typeof row.id === 'string' && row.id.includes('row-')) {
                return parseInt(row.id.replace('row-', ''), 10) || 0;
              } else if (typeof row.id === 'number') {
                return row.id;
              }
              return 0;
            }),
          )
        : 0;

    const newRow = {
      id: `row-${maxNumericId + 1}`,
      specification: '',
      nominal: '',
      plusTol: '',
      minusTol: '',
      method: '',
      samples: Array(sampleCount).fill(''),
      remarks: '',
    };
    setInspectionRows([...inspectionRows, newRow]);
  };

  const updateInspectionRow = (
    id: string | number,
    field: string,
    value: string,
    sampleIndex?: number,
  ) => {
    setInspectionRows(
      inspectionRows.map((row) => {
        if (row.id === id) {
          if (field === 'sample' && sampleIndex !== undefined) {
            const newSamples = [...row.samples];
            newSamples[sampleIndex] = value;
            return { ...row, samples: newSamples };
          }
          return { ...row, [field]: value };
        }
        return row;
      }),
    );
  };

  const removeInspectionRow = (id: string | number) => {
    setInspectionRows(inspectionRows.filter((row) => row.id !== id));
  };

  const validateRequiredFields = () => {
    const errors: string[] = [];

    if (!partName.trim()) errors.push('Part Name is required');
    if (!material.trim()) errors.push('Material is required');
    if (!inspectionBy.trim()) errors.push('Inspector name is required');
    if (!rawMaterial.trim()) errors.push('Raw Material is required');

    if (errors.length > 0) {
      toast.error(`Please fill required fields: ${errors.join(', ')}`);
      return false;
    }

    return true;
  };

  const saveToDatabaseSilently = async () => {
    if (!partName || !material || !drawingTitle) {
      return;
    }

    const reportData: DetailedInspectionReport = {
      inspectionId,
      balloonDrawing: {
        partName,
        material,
        ...(surfaceTreatment ? { surfaceTreatment } : {}),
        drawingTitle,
        drawingSize,
        balloonAnnotations: balloons,
      },
      finalInspectionReport: {
        companyName,
        ...(revisionNumber ? { revisionNumber } : {}),
        inspectionDate: inspectionDate || new Date().toISOString().slice(0, 10),
        rawMaterial,
        inspectionBy,
        ...(approvedBy ? { approvedBy } : {}),
        ...(generalRemarks ? { generalRemarks } : {}),
        status: 'draft',
      },
      inspectionTable: {
        samples: sampleCount,
        measurements: inspectionRows.map((row, index) => ({
          id: row.id?.toString() || `row-${index + 1}`,
          slNo:
            typeof row.id === 'string' && row.id.includes('row-')
              ? parseInt(row.id.replace('row-', ''), 10) || index + 1
              : typeof row.id === 'number'
                ? row.id
                : index + 1,
          specification: row.specification || '',
          nominal: enteredNumber(row.nominal),
          plusTolerance: enteredNumber(row.plusTol),
          minusTolerance: enteredNumber(row.minusTol),
          method: row.method || '',
          sampleValues: row.samples
            ? row.samples.map(enteredNumber)
            : Array(sampleCount).fill(null),
          remarks: row.remarks || '',
        })),
      },
    };

    try {
      await saveInspectionReport.mutateAsync(reportData);
    } catch (error) {
      // Auto-save failed silently
    }
  };

  const handleCompleteInspection = async () => {
    try {
      const updateData = {
        id: inspectionId,
        data: {
          checklist: [{ key: 'status', value: 'completed' }] as any[],
          quality_standards: { status: 'completed', notes: generalRemarks } as any,
        },
      };
      await updateInspection.mutateAsync(updateData);
      toast.success(
        'Inspection report submitted and completed successfully! You can now approve or reject it.',
      );
      router.push(`/projects/${projectId}/quality-control`);
    } catch (error) {
      toast.error('Failed to complete inspection');
    }
  };

  const handleSaveReport = async (isDraft = true, silent = false) => {
    if (!isDraft && !validateRequiredFields()) {
      return;
    }

    const validStatuses = ['draft', 'release', 'rejected'];
    let finalStatus = isDraft ? 'draft' : status.toLowerCase();

    if (!validStatuses.includes(finalStatus)) {
      finalStatus = 'draft';
    }

    const reportData: DetailedInspectionReport = {
      inspectionId,
      balloonDrawing: {
        partName,
        material,
        ...(surfaceTreatment ? { surfaceTreatment } : {}),
        drawingTitle,
        drawingSize,
        balloonAnnotations: balloons,
      },
      finalInspectionReport: {
        companyName,
        ...(revisionNumber ? { revisionNumber } : {}),
        inspectionDate: inspectionDate || new Date().toISOString().slice(0, 10),
        rawMaterial: rawMaterial || '',
        inspectionBy: inspectionBy || '',
        ...(approvedBy ? { approvedBy } : {}),
        ...(generalRemarks ? { generalRemarks } : {}),
        status: finalStatus as 'draft' | 'release' | 'rejected',
      },
      inspectionTable: {
        samples: sampleCount,
        measurements: inspectionRows.map((row, index) => ({
          id: row.id?.toString() || `row-${index + 1}`,
          slNo:
            typeof row.id === 'string' && row.id.includes('row-')
              ? parseInt(row.id.replace('row-', ''), 10) || index + 1
              : typeof row.id === 'number'
                ? row.id
                : index + 1,
          specification: row.specification || '',
          nominal: enteredNumber(row.nominal),
          plusTolerance: enteredNumber(row.plusTol),
          minusTolerance: enteredNumber(row.minusTol),
          method: row.method || '',
          sampleValues: row.samples
            ? row.samples.map(enteredNumber)
            : Array(sampleCount).fill(null),
          remarks: row.remarks || undefined,
        })),
      },
    };

    try {
      const savedReport = await saveInspectionReport.mutateAsync(reportData);

      if (savedReport?.finalInspectionReport?.status) {
        const newStatus = savedReport.finalInspectionReport.status;
        setStatus(newStatus);

        const now = new Date().toLocaleString();
        setLastSavedTime(now);

        if (!silent) {
          toast.success(
            `Inspection report ${isDraft ? 'saved as draft' : 'submitted'} successfully! Status: ${newStatus.toUpperCase()}`,
          );
        }
      } else {
        if (!silent) {
          toast.success(
            `Inspection report ${isDraft ? 'saved as draft' : 'submitted'} successfully.`,
          );
        }
      }
    } catch (error) {
      toast.error(`Failed to ${isDraft ? 'save draft' : 'submit'} inspection report`);
    }
  };

  const generateFormattedOutput = () => {
    let output = 'Inspection Table (Summary)\n\n';

    const headers = [
      'Sl. No',
      'Specification',
      'Nominal (mm)',
      '+ Tol',
      '- Tol',
      'Method',
    ];
    for (let i = 1; i <= sampleCount; i++) {
      headers.push(`Sample ${i}`);
    }
    headers.push('Remarks');

    output += headers.join('\t') + '\n';

    inspectionRows.forEach((row) => {
      const rowData = [
        row.id.toString(),
        row.specification || '',
        row.nominal || '',
        row.plusTol || '',
        row.minusTol || '',
        row.method || '',
      ];

      row.samples.forEach((sample: string) => {
        rowData.push(sample || '');
      });

      rowData.push(row.remarks || '');
      output += rowData.join('\t') + '\n';
    });

    output += `\nGeneral Remarks\n${generalRemarks}\n\nStatus\n${status}`;

    return output;
  };

  const copyFormattedOutput = () => {
    const output = generateFormattedOutput();
    navigator.clipboard
      .writeText(output)
      .then(() => {
        toast.success('Formatted output copied to clipboard.');
      })
      .catch(() => {
        toast.error('Failed to copy to clipboard');
      });
  };

  const generateComprehensivePDF = async () => {
    try {
      const { jsPDF } = await import('jspdf');

      const doc = new jsPDF('p', 'mm', 'a4');
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();

      doc.setFontSize(18);
      doc.text(
        `QC INSPECTION REPORT — PART: ${activeBomItem?.partNumber || activeBomItem?.name || partName || MISSING}`,
        pageWidth / 2,
        20,
        { align: 'center' },
      );

      doc.setFontSize(11);
      doc.text(
        `Part Name: ${partName || activeBomItem?.name || MISSING} | Inspection ID: ${inspectionId}`,
        20,
        32,
      );
      doc.text(
        `Generated: ${new Date().toLocaleString()} | Single-Part Report Mode`,
        20,
        40,
      );

      let yPos = 60;

      doc.setFontSize(14);
      doc.text('1.3 BALLOON DRAWING', 20, yPos);
      yPos += 15;

      doc.setFontSize(10);
      const balloonData: [string, string][] = [
        [`Part Name: ${partName || MISSING}`, `Material: ${material || MISSING}`],
        [
          `Surface Treatment: ${surfaceTreatment || MISSING}`,
          `Drawing Title: ${drawingTitle || MISSING}`,
        ],
        [
          `Drawing Size: ${drawingSize || 'A4'}`,
          `Balloons: ${balloons.length} annotations`,
        ],
      ];

      balloonData.forEach((row) => {
        doc.text(row[0], 20, yPos);
        doc.text(row[1], 120, yPos);
        yPos += 10;
      });

      yPos += 10;

      doc.setFontSize(14);
      doc.text('1.4 FINAL INSPECTION REPORT', 20, yPos);
      yPos += 15;

      doc.setFontSize(10);
      const inspectionData: [string, string][] = [
        [
          `Company Name: ${companyName || MISSING}`,
          `Revision Number: ${revisionNumber || MISSING}`,
        ],
        [
          `Inspection Date: ${inspectionDate || MISSING}`,
          `Raw Material: ${rawMaterial || MISSING}`,
        ],
        [
          `Inspection By: ${inspectionBy || MISSING}`,
          `Approved By: ${approvedBy || MISSING}`,
        ],
      ];

      inspectionData.forEach((row) => {
        doc.text(row[0], 20, yPos);
        doc.text(row[1], 120, yPos);
        yPos += 10;
      });

      yPos += 15;

      doc.setFontSize(14);
      doc.text('INSPECTION TABLE (SUMMARY)', 20, yPos);
      yPos += 10;

      doc.setFontSize(8);
      doc.setTextColor(128, 128, 128);
      doc.text('Legend: ', 20, yPos);
      let legendX = doc.getTextWidth('Legend: ') + 25;

      doc.setTextColor(34, 139, 34);
      doc.text('Green = Within Tolerance', legendX, yPos);
      legendX += doc.getTextWidth('Green = Within Tolerance') + 15;

      doc.setTextColor(220, 20, 60);
      doc.text('Red = Out of Tolerance', legendX, yPos);

      doc.setTextColor(0, 0, 0);
      yPos += 10;

      doc.setFontSize(8);
      const headers = ['Sl.No', 'Specification', 'Nominal', '+Tol', '-Tol', 'Method'];
      for (let i = 1; i <= sampleCount; i++) {
        headers.push(`S${i}`);
      }
      headers.push('Remarks');

      let xPos = 20;
      const colWidths = [15, 25, 20, 15, 15, 20, ...Array(sampleCount).fill(12), 25];

      doc.setFillColor(240, 240, 240);
      doc.rect(20, yPos - 5, pageWidth - 40, 8, 'F');

      headers.forEach((header, index) => {
        doc.text(header, xPos + 2, yPos);
        xPos += colWidths[index];
      });

      yPos += 10;

      inspectionRows.forEach((row, index) => {
        if (yPos > pageHeight - 30) {
          doc.addPage();
          yPos = 20;
        }

        const limits = toleranceLimits(row);

        if (index % 2 === 0) {
          doc.setFillColor(250, 250, 250);
          doc.rect(20, yPos - 5, pageWidth - 40, 8, 'F');
        }

        xPos = 20;

        const basicData = [
          (index + 1).toString(),
          row.specification || '',
          row.nominal || '',
          row.plusTol || '',
          row.minusTol || '',
          row.method || '',
        ];

        doc.setTextColor(0, 0, 0);
        basicData.forEach((data, colIndex) => {
          const text = data.toString().substring(0, 10);
          doc.text(text, xPos + 2, yPos);
          xPos += colWidths[colIndex];
        });

        row.samples.forEach((sample: string, sampleIndex: number) => {
          if (sample && sample.trim() !== '' && limits) {
            const sampleValue = parseFloat(sample);
            if (!isNaN(sampleValue)) {
              const isInTolerance =
                sampleValue >= limits.lower && sampleValue <= limits.upper;

              if (isInTolerance) {
                doc.setTextColor(34, 139, 34);
              } else {
                doc.setTextColor(220, 20, 60);
              }
            } else {
              doc.setTextColor(0, 0, 0);
            }
          } else {
            doc.setTextColor(128, 128, 128);
          }

          const text = (sample || '').toString().substring(0, 8);
          doc.text(text, xPos + 2, yPos);
          xPos += colWidths[6 + sampleIndex];
        });

        const allSamplesValid =
          limits !== null &&
          row.samples.every((sample: string) => {
            const value = parseFloat(sample);
            return !isNaN(value) && value >= limits.lower && value <= limits.upper;
          });

        const hasValues = row.samples.some((sample: string) => sample.trim() !== '');
        let resultText = '';

        if (hasValues && limits) {
          resultText = allSamplesValid ? 'OK' : 'NG';

          if (resultText === 'OK') {
            doc.setTextColor(34, 139, 34);
          } else {
            doc.setTextColor(220, 20, 60);
          }
        } else {
          doc.setTextColor(128, 128, 128);
        }

        doc.text(resultText, xPos + 2, yPos);

        doc.setTextColor(0, 0, 0);

        yPos += 8;
      });

      yPos += 15;

      if (generalRemarks) {
        if (yPos > pageHeight - 40) {
          doc.addPage();
          yPos = 20;
        }

        doc.setFontSize(12);
        doc.text('GENERAL REMARKS:', 20, yPos);
        yPos += 10;

        doc.setFontSize(10);
        const remarksLines = doc.splitTextToSize(generalRemarks, pageWidth - 40);
        doc.text(remarksLines, 20, yPos);
        yPos += remarksLines.length * 5;
      }

      yPos += 10;
      doc.setFontSize(12);
      doc.text('STATUS: ', 20, yPos);

      const statusValue = status || 'release';
      const statusX = doc.getTextWidth('STATUS: ') + 20;

      if (
        statusValue.toLowerCase().includes('release') ||
        statusValue.toLowerCase().includes('pass')
      ) {
        doc.setTextColor(34, 139, 34);
      } else if (
        statusValue.toLowerCase().includes('reject') ||
        statusValue.toLowerCase().includes('fail')
      ) {
        doc.setTextColor(220, 20, 60);
      } else {
        doc.setTextColor(255, 165, 0);
      }

      doc.text(statusValue, statusX, yPos);
      doc.setTextColor(0, 0, 0);

      const totalPages = doc.internal.pages.length - 1;
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.text(`Page ${i} of ${totalPages}`, pageWidth - 30, pageHeight - 10);
        doc.text('Generated by EMITHRAN QC System', 20, pageHeight - 10);
      }

      const safePartName = (
        activeBomItem?.partNumber ||
        activeBomItem?.name ||
        partName ||
        inspectionId
      ).replace(/[^a-zA-Z0-9-_]/g, '_');
      const filename = `QC-Part-Report-${safePartName}-${new Date().toISOString().split('T')[0]}.pdf`;
      doc.save(filename);

      toast.success(
        `QC Report exported for ${activeBomItem?.partNumber || activeBomItem?.name || 'this part'}.`,
      );
    } catch (error) {
      toast.error('Failed to generate PDF report');
    }
  };

  const clearInspectionData = () => {
    try {
      localStorage.removeItem(persistenceKey);

      setInspectionRows([]);
      setGeneralRemarks('');
      setStatus('release');
      setSampleCount(5);

      toast.success('Inspection data cleared');
    } catch (error) {
      toast.error('Failed to clear inspection data');
    }
  };

  const handleExtractedTableData = (tableData: any) => {
    if (tableData.inspectionRows && tableData.inspectionRows.length > 0) {
      const extractedRows = tableData.inspectionRows.map((row: any, index: number) => ({
        id: `row-${index + 1}`,
        specification: row.specification || '',
        nominal: row.nominal || '',
        plusTol: row.plusTol || '+0.1',
        minusTol: row.minusTol || '-0.1',
        method: row.method || 'Caliper',
        samples: row.samples || Array(sampleCount).fill(''),
        remarks: row.remarks || '',
      }));

      setInspectionRows(extractedRows);

      if (tableData.sampleCount && tableData.sampleCount !== sampleCount) {
        setSampleCount(tableData.sampleCount);
      }

      toast.success(
        `Successfully extracted ${extractedRows.length} inspection items from PDF.`,
      );
    }
  };

  if (inspectionError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-8 border-2 border-dashed border-border rounded-lg">
        <FileText className="h-12 w-12 text-destructive" />
        <p className="text-sm text-destructive">Failed to load the inspection</p>
        <p className="text-xs text-muted-foreground">
          {inspectionError instanceof Error
            ? inspectionError.message
            : String(inspectionError)}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => inspectionQuery.refetch()}>
            Try Again
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push(`/projects/${projectId}/quality-control`)}
          >
            Back to inspections
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-6 w-full min-w-0 max-w-full">
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-3 mb-3 sm:mb-4">
          <Button
            variant="outline"
            size="icon"
            className="mt-0.5 h-8 w-8 shrink-0"
            aria-label="Back to inspections"
            onClick={() => router.push(`/projects/${projectId}/quality-control`)}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0 flex-1">
            <PageHeader
              title="QC Inspection Report"
              description={inspection?.name ?? MISSING}
            />
          </div>
        </div>
        <ProjectNav projectId={projectId} className="mb-3 sm:mb-4" />
        <div className="w-full min-w-0">
          <Card>
            <CardHeader className="pb-2 sm:pb-3">
              <CardTitle className="text-base sm:text-lg">
                2D Technical Drawings
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-hidden">
              {inspectionLoading || bomItemsLoading ? (
                <div className="p-8 border-2 border-dashed border-border rounded-lg">
                  <ListSkeleton rows={3} label="Loading BOM items..." />
                </div>
              ) : bomItemsError ? (
                <div className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-border rounded-lg">
                  <FileText className="h-12 w-12 mb-3 text-destructive" />
                  <p className="text-sm text-destructive mb-2">Failed to load BOM data</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => bomItemsQuery.refetch()}
                  >
                    Try Again
                  </Button>
                </div>
              ) : bomItems.length > 0 ? (
                <div className="space-y-4 p-3 sm:p-4">
                  {bomItems.length > 1 && (
                    <div className="bg-muted/30 border rounded-xl p-3 sm:p-4 shadow-xs space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                            Select Part to Inspect & Report (Single-Part Mode)
                          </h4>
                          <p className="text-xs text-muted-foreground">
                            Each part has its own separate 2D drawing, balloon table, and
                            inspection report ({bomItems.length} parts available).
                          </p>
                        </div>
                        <Badge
                          variant="outline"
                          className="w-fit font-mono text-xs bg-primary/10 text-primary border-primary/30"
                        >
                          Active:{' '}
                          {activeBomItem?.partNumber ||
                            activeBomItem?.name ||
                            'Selected Part'}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-2 overflow-x-auto pb-1.5 pt-0.5 scrollbar-thin min-w-0">
                        {bomItems.map((item: any, idx: number) => {
                          const itemId = item.id || item.partNumber || `item-${idx}`;
                          const isSelected =
                            (selectedPartId ||
                              bomItems[0]?.id ||
                              bomItems[0]?.partNumber ||
                              'item-0') === itemId;
                          return (
                            <button
                              key={itemId}
                              type="button"
                              onClick={() => handlePartSwitch(itemId)}
                              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-all shrink-0 cursor-pointer ${
                                isSelected
                                  ? 'bg-primary text-primary-foreground border-primary shadow-md ring-2 ring-primary/20 scale-[1.02]'
                                  : 'bg-background hover:bg-muted/70 text-foreground border-border'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                                  isSelected
                                    ? 'bg-primary-foreground/20 text-primary-foreground'
                                    : 'bg-muted text-muted-foreground'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <span className="truncate max-w-[160px]">
                                {item.partNumber || item.name || `Part ${idx + 1}`}
                              </span>
                              {item.quantity && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                    isSelected
                                      ? 'bg-primary-foreground/15 text-primary-foreground'
                                      : 'bg-muted text-muted-foreground'
                                  }`}
                                >
                                  {item.quantity} {item.unitOfMeasure || item.unit || ''}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activeBomItem && (
                    <div className="border rounded-lg overflow-hidden bg-card shadow-xs">
                      <div className="flex items-center justify-between px-3.5 py-2.5 bg-muted/50 border-b">
                        <div className="flex items-center gap-2">
                          <h4 className="font-semibold text-sm text-foreground">
                            {activeBomItem.partNumber ||
                              activeBomItem.name ||
                              'Selected Part'}
                          </h4>
                          <Badge variant="secondary" className="text-xs font-mono">
                            {activeBomItem.itemType || 'Component'}
                          </Badge>
                        </div>
                        {bomItems.length > 1 && (
                          <span className="text-xs text-muted-foreground font-mono bg-background px-2 py-0.5 rounded border">
                            Part {bomItems.indexOf(activeBomItem) + 1} of{' '}
                            {bomItems.length}
                          </span>
                        )}
                      </div>

                      <InlinePDFViewer
                        key={
                          activeBomItem.id ||
                          activeBomItem.partNumber ||
                          `viewer-${bomItems.indexOf(activeBomItem)}`
                        }
                        bomItem={activeBomItem}
                        onBalloonsChanged={setBalloons}
                        inspectionId={inspectionId}
                        onSaveToDatabaseSilently={saveToDatabaseSilently}
                        onTableDataExtracted={handleExtractedTableData}
                      />

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-muted/30 border-t">
                        <div>
                          <p className="text-xs font-medium text-muted-foreground">
                            Material
                          </p>
                          <p className="text-sm font-mono">
                            {activeBomItem.materialGrade ||
                              activeBomItem.material ||
                              'Not specified'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs font-medium text-muted-foreground">
                            Quantity
                          </p>
                          <p className="text-sm font-mono">
                            {activeBomItem.quantity ?? MISSING}{' '}
                            {activeBomItem.unitOfMeasure || activeBomItem.unit || ''}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs font-medium text-muted-foreground">
                            Drawing Type
                          </p>
                          <p className="text-sm font-mono">2D Technical</p>
                        </div>
                        <div>
                          <p className="text-xs font-medium text-muted-foreground">
                            Description
                          </p>
                          <p className="text-sm font-mono truncate">
                            {activeBomItem.description || MISSING}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : !inspection?.bomId ? (
                <div className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-border rounded-lg">
                  <FileText className="h-12 w-12 mb-3 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    This inspection has no BOM
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-border rounded-lg">
                  <FileText className="h-12 w-12 mb-3 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    None of the BOM items selected for this inspection were found in its
                    BOM
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>{' '}
        {/* end 2D Drawing container */}
        <div className="space-y-4 sm:space-y-6 w-full min-w-0 mb-8">
          <Card className="min-w-0">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg">1.3 BALLOON DRAWING</CardTitle>
                <div className="flex gap-2">
                  {balloonDrawingEditMode ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setBalloonDrawingEditMode(false);
                          toast.success('Changes saved');
                        }}
                      >
                        <Check className="h-4 w-4 mr-1" />
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setBalloonDrawingEditMode(false)}
                      >
                        <X className="h-4 w-4 mr-1" />
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setBalloonDrawingEditMode(true)}
                    >
                      <Edit className="h-4 w-4 mr-1" />
                      Edit
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 p-3 sm:p-6">
              <DisplayField
                label="Part Name"
                value={partName}
                onChange={setPartName}
                placeholder="e.g., Camera Holder"
                isEditing={balloonDrawingEditMode}
                required
              />
              <DisplayField
                label="Material"
                value={material}
                onChange={setMaterial}
                placeholder="e.g., Aluminium 6061-T6"
                isEditing={balloonDrawingEditMode}
                required
              />
              <DisplayField
                label="Surface Treatment"
                value={surfaceTreatment}
                onChange={setSurfaceTreatment}
                placeholder="e.g., Black Anodized"
                isEditing={balloonDrawingEditMode}
              />
              <DisplayField
                label="Drawing Title"
                value={drawingTitle}
                onChange={setDrawingTitle}
                placeholder="e.g., CAMERA HOLDER"
                isEditing={balloonDrawingEditMode}
              />
              <DisplayField
                label="Drawing Size"
                value={drawingSize}
                onChange={setDrawingSize}
                placeholder="e.g., A4"
                isEditing={balloonDrawingEditMode}
              />
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg">1.4 FINAL INSPECTION REPORT</CardTitle>
                <div className="flex gap-2">
                  {finalInspectionEditMode ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setFinalInspectionEditMode(false);
                          toast.success('Changes saved');
                        }}
                      >
                        <Check className="h-4 w-4 mr-1" />
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFinalInspectionEditMode(false)}
                      >
                        <X className="h-4 w-4 mr-1" />
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setFinalInspectionEditMode(true)}
                    >
                      <Edit className="h-4 w-4 mr-1" />
                      Edit
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 sm:space-y-4 p-3 sm:p-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                <DisplayField
                  label="Company Name"
                  value={companyName}
                  onChange={setCompanyName}
                  placeholder="ACME"
                  isEditing={finalInspectionEditMode}
                />
                <DisplayField
                  label="Revision Number"
                  value={revisionNumber}
                  onChange={setRevisionNumber}
                  placeholder="—"
                  isEditing={finalInspectionEditMode}
                />
                <DisplayField
                  label="Inspection Date"
                  value={inspectionDate}
                  onChange={setInspectionDate}
                  type="date"
                  isEditing={finalInspectionEditMode}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                <DisplayField
                  label="Raw Material"
                  value={rawMaterial}
                  onChange={setRawMaterial}
                  placeholder="e.g., Aluminium 6061-T6"
                  isEditing={finalInspectionEditMode}
                  required
                />
                <DisplayField
                  label="Inspection By"
                  value={inspectionBy}
                  onChange={setInspectionBy}
                  placeholder="Inspector name"
                  isEditing={finalInspectionEditMode}
                  required
                />
                <DisplayField
                  label="Approved By"
                  value={approvedBy}
                  onChange={setApprovedBy}
                  placeholder="Approver name"
                  isEditing={finalInspectionEditMode}
                />
              </div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="pb-2 sm:pb-3 p-3 sm:p-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 sm:gap-3">
                <CardTitle className="text-base sm:text-lg w-full truncate">
                  Inspection Table (Summary)
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs sm:text-sm whitespace-nowrap">
                      Samples:
                    </Label>
                    <TableDisplayField
                      value={sampleCount.toString()}
                      onChange={(value) => updateSampleCount(parseInt(value) || 1)}
                      placeholder="5"
                      type="number"
                      isEditing={inspectionTableEditMode}
                      className="w-12 sm:w-16 text-xs sm:text-sm"
                    />
                  </div>
                  {inspectionTableEditMode ? (
                    <>
                      <Button onClick={addInspectionRow} size="sm">
                        Add Row
                      </Button>
                      <Button onClick={clearInspectionData} size="sm" variant="outline">
                        Clear All
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setInspectionTableEditMode(false);
                          toast.success('Table changes saved');
                        }}
                      >
                        <Check className="h-4 w-4 mr-1" />
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setInspectionTableEditMode(false)}
                      >
                        <X className="h-4 w-4 mr-1" />
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setInspectionTableEditMode(true)}
                    >
                      <Edit className="h-4 w-4 mr-1" />
                      Edit
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0">
              <div className="overflow-x-auto w-full pb-2">
                <div className="space-y-3 min-w-max">
                  <div
                    className={`grid gap-2 text-xs font-medium bg-muted p-2 rounded`}
                    style={{
                      gridTemplateColumns: `50px 120px 90px 70px 70px 80px repeat(${sampleCount}, 80px) 120px`,
                    }}
                  >
                    <div>Sl. No</div>
                    <div>Specification</div>
                    <div>Nominal (mm)</div>
                    <div>+ Tol</div>
                    <div>- Tol</div>
                    <div>Method</div>
                    {Array.from({ length: sampleCount }, (_, i) => (
                      <div key={i}>Sample {i + 1}</div>
                    ))}
                    <div>Remarks</div>
                  </div>

                  {inspectionRows.map((row, index) => (
                    <div
                      key={row.id}
                      className="grid gap-2 items-center"
                      style={{
                        gridTemplateColumns: `50px 120px 90px 70px 70px 80px repeat(${sampleCount}, 80px) 120px`,
                      }}
                    >
                      <div className="text-sm text-center">{index + 1}</div>
                      <TableDisplayField
                        value={row.specification}
                        onChange={(value) =>
                          updateInspectionRow(row.id, 'specification', value)
                        }
                        placeholder="Length"
                        isEditing={inspectionTableEditMode}
                      />
                      <TableDisplayField
                        value={row.nominal}
                        onChange={(value) =>
                          updateInspectionRow(row.id, 'nominal', value)
                        }
                        placeholder="40"
                        type="number"
                        isEditing={inspectionTableEditMode}
                      />
                      <TableDisplayField
                        value={row.plusTol}
                        onChange={(value) =>
                          updateInspectionRow(row.id, 'plusTol', value)
                        }
                        placeholder="0.1"
                        type="number"
                        isEditing={inspectionTableEditMode}
                      />
                      <TableDisplayField
                        value={row.minusTol}
                        onChange={(value) =>
                          updateInspectionRow(row.id, 'minusTol', value)
                        }
                        placeholder="-0.1"
                        type="number"
                        isEditing={inspectionTableEditMode}
                      />
                      <TableDisplayField
                        value={row.method}
                        onChange={(value) => updateInspectionRow(row.id, 'method', value)}
                        placeholder="DVC"
                        isEditing={inspectionTableEditMode}
                      />
                      {row.samples.map((sample: string, index: number) => (
                        <div key={index}>
                          {inspectionTableEditMode ? (
                            <Input
                              type="number"
                              value={sample}
                              onChange={(e) =>
                                updateInspectionRow(
                                  row.id,
                                  'sample',
                                  e.target.value,
                                  index,
                                )
                              }
                              placeholder="40.00"
                              className="text-xs"
                            />
                          ) : (
                            <div className="text-xs py-1">
                              {sample ? (
                                (() => {
                                  const limits = toleranceLimits(row);
                                  const sampleValue = parseFloat(sample);

                                  if (isNaN(sampleValue) || !limits) {
                                    return <span>{sample}</span>;
                                  }

                                  const isInTolerance =
                                    sampleValue >= limits.lower &&
                                    sampleValue <= limits.upper;
                                  const colorClass = isInTolerance
                                    ? 'text-success font-semibold'
                                    : 'text-destructive font-semibold';

                                  return <span className={colorClass}>{sample}</span>;
                                })()
                              ) : (
                                <span className="text-muted-foreground italic">
                                  Not set
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                      <div className="flex gap-1">
                        <div className="text-xs py-1 flex items-center flex-1">
                          {(() => {
                            const limits = toleranceLimits(row);
                            const hasValues = row.samples.some(
                              (sample: string) => sample.trim() !== '',
                            );

                            if (!hasValues || !limits) return '';

                            const allSamplesValid = row.samples.every(
                              (sample: string) => {
                                const value = parseFloat(sample);
                                return (
                                  !isNaN(value) &&
                                  value >= limits.lower &&
                                  value <= limits.upper
                                );
                              },
                            );

                            const result = allSamplesValid ? 'OK' : 'NG';
                            const colorClass =
                              result === 'OK'
                                ? 'text-success font-semibold'
                                : result === 'NG'
                                  ? 'text-destructive font-semibold'
                                  : '';

                            return <span className={colorClass}>{result}</span>;
                          })()}
                        </div>
                        {inspectionRows.length > 1 && (
                          <Button
                            onClick={() => removeInspectionRow(row.id)}
                            size="sm"
                            variant="outline"
                            className="px-2"
                          >
                            ×
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 space-y-4">
                <div className="flex items-center justify-between mb-4">
                  <div></div>
                  <div className="flex gap-2">
                    {inspectionTableEditMode ? (
                      <span className="text-xs text-muted-foreground">
                        Edit mode active above
                      </span>
                    ) : null}
                  </div>
                </div>
                <DisplayTextarea
                  label="General Remarks"
                  value={generalRemarks}
                  onChange={setGeneralRemarks}
                  placeholder="Add general remarks about the inspection..."
                  rows={3}
                  isEditing={inspectionTableEditMode}
                />
                <div className="grid grid-cols-1 gap-3 sm:gap-4">
                  <div key={`status-${status}`} className="space-y-2">
                    <Label className="flex items-center gap-2">
                      Status
                      <Badge
                        key={`status-badge-${status}`}
                        variant={
                          status === 'draft'
                            ? 'secondary'
                            : status === 'release'
                              ? 'default'
                              : 'destructive'
                        }
                        className={`text-xs ${status === 'release' ? 'bg-primary text-primary-foreground hover:bg-primary/80' : ''}`}
                      >
                        {status?.toUpperCase() || 'UNKNOWN'}
                      </Badge>
                    </Label>
                    {inspectionTableEditMode ? (
                      <Input
                        key={`status-input-${status}`}
                        value={status}
                        onChange={(e) => setStatus(e.target.value)}
                        placeholder="release"
                      />
                    ) : (
                      <div
                        key={`status-display-${status}`}
                        className="p-2 border rounded bg-primary/10 border-primary/20 text-primary font-medium"
                      >
                        {status?.toUpperCase() || 'Not Set'}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 sm:gap-4 pt-3 sm:pt-4 border-t">
            <div className="flex flex-wrap gap-2 justify-center sm:justify-start">
              <Button
                variant="outline"
                size="sm"
                onClick={generateComprehensivePDF}
                className="flex items-center gap-2 text-xs sm:text-sm bg-primary/5 border-primary/20 hover:bg-primary/10 text-primary font-medium"
              >
                <Download className="h-3 w-3 sm:h-4 sm:w-4" />
                <span className="hidden sm:inline">
                  Export Part PDF (
                  {activeBomItem?.partNumber || activeBomItem?.name || '1 Part'})
                </span>
                <span className="sm:hidden">Export Part PDF</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={copyFormattedOutput}
                className="flex items-center gap-2 text-xs sm:text-sm"
              >
                <FileText className="h-3 w-3 sm:h-4 sm:w-4" />
                <span className="hidden sm:inline">Copy Output</span>
                <span className="sm:hidden">Copy</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-2 justify-center sm:justify-end">
              <div
                className={`flex items-center gap-2 sm:gap-3 px-2 sm:px-3 py-2 rounded-md border text-xs sm:text-sm ${
                  status === 'draft'
                    ? 'bg-warning/10 border-warning/40 text-warning'
                    : status === 'release'
                      ? 'bg-primary/10 border-primary/20 text-primary'
                      : status === 'rejected'
                        ? 'bg-destructive/10 border-destructive/40 text-destructive'
                        : 'bg-muted border-border text-muted-foreground'
                }`}
              >
                <div
                  className={`${
                    status === 'draft'
                      ? 'text-warning'
                      : status === 'release'
                        ? 'text-primary'
                        : status === 'rejected'
                          ? 'text-destructive'
                          : 'text-muted-foreground'
                  }`}
                >
                  {status === 'draft' ? (
                    <Clock className="h-3 w-3 sm:h-4 sm:w-4" />
                  ) : status === 'release' ? (
                    <CheckCircle className="h-3 w-3 sm:h-4 sm:w-4" />
                  ) : status === 'rejected' ? (
                    <XCircle className="h-3 w-3 sm:h-4 sm:w-4" />
                  ) : (
                    <Clock className="h-3 w-3 sm:h-4 sm:w-4" />
                  )}
                </div>
                <div className="flex flex-col">
                  <span className="font-medium">
                    {status === 'draft'
                      ? 'Draft Saved'
                      : status === 'release'
                        ? 'Report Submitted'
                        : status === 'rejected'
                          ? 'Report Rejected'
                          : 'Not Saved'}
                  </span>
                  {lastSavedTime && (
                    <span className="text-xs opacity-70 hidden sm:block">
                      {lastSavedTime}
                    </span>
                  )}
                </div>
              </div>

              <Button
                variant="secondary"
                size="sm"
                className="flex items-center gap-2 text-xs sm:text-sm"
                onClick={() => handleSaveReport(true)}
                disabled={saveInspectionReport.isPending}
              >
                {saveInspectionReport.isPending ? (
                  <div className="animate-spin h-3 w-3 sm:h-4 sm:w-4">⟳</div>
                ) : (
                  <Save className="h-3 w-3 sm:h-4 sm:w-4" />
                )}
                <span className="hidden sm:inline">Save Draft</span>
                <span className="sm:hidden">Draft</span>
              </Button>
              {!inspectionLoading &&
                inspection?.status !== 'completed' &&
                inspection?.status !== 'approved' &&
                inspection?.status !== 'rejected' && (
                  <Button
                    size="sm"
                    className="flex items-center gap-2 text-xs sm:text-sm"
                    onClick={async () => {
                      await handleSaveReport(false, true);
                      await handleCompleteInspection();
                    }}
                    disabled={
                      saveInspectionReport.isPending ||
                      updateInspection.isPending ||
                      !inspectionBy
                    }
                  >
                    {saveInspectionReport.isPending || updateInspection.isPending ? (
                      <div className="animate-spin h-3 w-3 sm:h-4 sm:w-4">⟳</div>
                    ) : (
                      <Send className="h-3 w-3 sm:h-4 sm:w-4" />
                    )}
                    <span className="hidden sm:inline">Submit &amp; Complete</span>
                    <span className="sm:hidden">Submit</span>
                  </Button>
                )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
