'use client';

import { useEffect, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  Loader2,
  RefreshCw,
  UploadCloud,
  X,
  XCircle,
} from '@/components/ui/icons';
import { useCadUpload, useStartCadUpload } from '@/lib/api/hooks/useCadUploads';
import {
  describeFailure,
  isDrawingFile,
  isReadUpload,
  madeLine,
  packNameOf,
  rejectedFileMessage,
  sendingOf,
  summarize,
  UPLOAD_CARD_ACCEPT,
  visibleRows,
} from '@/lib/cad-uploads/upload-view';
import { cn } from '@/lib/utils';

const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB) || 50;
const MAX_FILE_SIZE_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

interface AssemblyTreeGeneratorProps {
  className?: string;
  bomId?: string;
  projectId?: string;
  onUploaded?: () => void;
}

interface Entry {
  key: string;
  file: File;
  uploadId: string | null;
  error: string | null;
  refused: boolean;
}

const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;

async function zipOf(files: readonly File[]): Promise<File> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const taken = new Set<string>();
  for (const file of files) {
    let name = file.name;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1)
      name = file.name.replace(/(\.[^.]+)?$/, ` (${n})$1`);
    taken.add(name.toLowerCase());
    zip.file(name, file);
  }
  const bytes = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  return new File([bytes], packNameOf(files), {
    type: 'application/zip',
    lastModified: Date.now(),
  });
}

export function AssemblyTreeGenerator({
  className,
  bomId,
  onUploaded,
}: AssemblyTreeGeneratorProps) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const start = useStartCadUpload(bomId ?? '');

  const patch = (key: string, change: Partial<Entry>) => {
    setEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...change } : e)));
  };

  const send = (entry: Entry) => {
    patch(entry.key, { error: null });
    start.mutate(entry.file, {
      onSuccess: (upload) => {
        patch(entry.key, { uploadId: upload.id });
      },
      onError: (error) => {
        patch(entry.key, {
          error: error instanceof Error ? error.message : 'The upload failed.',
        });
      },
    });
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: UPLOAD_CARD_ACCEPT,
    maxSize: MAX_FILE_SIZE_BYTES,
    multiple: true,
    disabled: !bomId,
    onDrop: (files) => {
      const unseen = files.filter((f) => !entries.some((e) => e.key === fileKey(f)));
      const taken = unseen.filter((f) => isReadUpload(f.name) || isDrawingFile(f.name));
      const refused = unseen
        .filter((f) => !taken.includes(f))
        .map((file) => ({
          key: fileKey(file),
          file,
          uploadId: null,
          error: rejectedFileMessage(file, MAX_UPLOAD_MB),
          refused: true,
        }));
      const { packed, alone } = sendingOf(taken);
      const fresh = alone.map((file) => ({
        key: fileKey(file),
        file,
        uploadId: null,
        error: null,
        refused: false,
      }));
      setEntries((prev) => [...prev, ...fresh, ...refused]);
      fresh.forEach(send);
      if (packed.length > 0) {
        void zipOf(packed).then(
          (file) => {
            const entry = {
              key: fileKey(file),
              file,
              uploadId: null,
              error: null,
              refused: false,
            };
            if (file.size > MAX_FILE_SIZE_BYTES) {
              setEntries((prev) => [
                ...prev,
                {
                  ...entry,
                  error: `${file.name}: the drawings and models dropped together are larger than ${MAX_UPLOAD_MB} MB. Drop fewer at a time.`,
                  refused: true,
                },
              ]);
              return;
            }
            setEntries((prev) => [...prev, entry]);
            send(entry);
          },
          () => {
            setEntries((prev) => [
              ...prev,
              ...packed.map((file) => ({
                key: fileKey(file),
                file,
                uploadId: null,
                error:
                  'These files could not be packed for sending. Zip them yourself and drop the zip.',
                refused: true,
              })),
            ]);
          },
        );
      }
    },
    onDropRejected: (rejections) => {
      const refused = rejections
        .filter(({ file }) => !entries.some((e) => e.key === fileKey(file)))
        .map(({ file }) => ({
          key: fileKey(file),
          file,
          uploadId: null,
          error: rejectedFileMessage(file, MAX_UPLOAD_MB),
          refused: true,
        }));
      setEntries((prev) => [...prev, ...refused]);
    },
  });

  return (
    <div className={cn('p-6 pt-0 space-y-4', className)}>
      <div
        {...getRootProps()}
        className={cn(
          'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed py-10 transition-colors',
          bomId ? 'cursor-pointer' : 'opacity-50',
          isDragActive
            ? 'border-primary/60 bg-primary/5'
            : 'border-border hover:border-primary/40 hover:bg-muted/40',
        )}
      >
        <input {...getInputProps()} />
        <UploadCloud
          className={cn(
            'h-9 w-9',
            isDragActive ? 'text-primary' : 'text-muted-foreground',
          )}
        />
        <div className="text-center">
          <p className="text-sm font-medium">
            {isDragActive
              ? 'Release to upload'
              : 'Drop a .zip of STEP, Parasolid or STL files, or the files themselves, with their drawings'}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            A zip or an assembly becomes a BOM with quantities. Parasolid (.x_t, .x_b) is
            converted and an STL mesh is rebuilt as a solid; other native CAD: export as
            STEP (AP242) first. Drawings (PDF, PNG, JPG) go inside the part or
            specification they are named after.
          </p>
        </div>
        <p className="text-[11px] text-muted-foreground/60">
          .zip · .step · .stp · .x_t · .x_b · .stl · .pdf · .png · .jpg · up to{' '}
          {MAX_UPLOAD_MB} MB
        </p>
      </div>

      {entries.map((entry) => (
        <UploadCard
          key={entry.key}
          entry={entry}
          onRetry={() => {
            send(entry);
          }}
          onRemove={() => {
            setEntries((prev) => prev.filter((e) => e.key !== entry.key));
          }}
          onDone={onUploaded}
        />
      ))}
    </div>
  );
}

function UploadCard({
  entry,
  onRetry,
  onRemove,
  onDone,
}: {
  entry: Entry;
  onRetry: () => void;
  onRemove: () => void;
  onDone: (() => void) | undefined;
}) {
  const { data: upload } = useCadUpload(entry.uploadId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(true);
  const announced = useRef(false);

  useEffect(() => {
    if (upload?.status === 'done' && !announced.current) {
      announced.current = true;
      onDone?.();
    }
  }, [upload?.status, onDone]);

  const status = entry.error ? 'failed' : (upload?.status ?? 'queued');
  const summary = upload ? summarize(upload) : null;
  const failure =
    entry.error ?? (upload?.status === 'failed' ? describeFailure(upload) : null);

  return (
    <div
      className={cn(
        'rounded-lg border',
        status === 'done' && 'border-green-500/20 bg-green-500/5',
        status === 'failed' && 'border-red-500/20 bg-red-500/5',
        (status === 'queued' || status === 'running') && 'border-primary/20 bg-primary/5',
      )}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        {status === 'done' ? (
          <CheckCircle2 className="h-4 w-4 text-green-500" />
        ) : status === 'failed' ? (
          <XCircle className="h-4 w-4 text-red-500" />
        ) : (
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{entry.file.name}</p>
          <p className="text-xs text-muted-foreground">
            {status === 'queued' &&
              (entry.uploadId ? 'Waiting to be processed' : 'Uploading')}
            {status === 'running' &&
              `Reading the CAD files${upload && upload.attempts > 1 ? ` (attempt ${upload.attempts})` : ''}`}
            {status === 'done' && summary && madeLine(summary)}
            {failure && <span className="text-red-600">{failure}</span>}
          </p>
        </div>
        {status === 'done' && upload?.duplicate && (
          <Badge variant="outline">Already uploaded</Badge>
        )}
        {status === 'failed' && !entry.refused && (
          <Button variant="ghost" size="sm" onClick={onRetry}>
            <RefreshCw className="mr-1 h-3 w-3" />
            Retry
          </Button>
        )}
        {status === 'done' && (
          <button
            type="button"
            onClick={() => {
              setOpen(!open);
            }}
            className="text-muted-foreground hover:text-foreground"
            aria-label={open ? 'Hide tree' : 'Show tree'}
          >
            {open ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
        )}
        {(status === 'done' || status === 'failed') && (
          <button
            type="button"
            onClick={onRemove}
            className="text-muted-foreground hover:text-foreground"
            aria-label="Remove"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {status === 'done' && summary && summary.warnings.length > 0 && (
        <ul className="space-y-1 border-t border-border/50 px-4 py-2">
          {summary.warnings.map((w) => (
            <li key={w} className="flex gap-2 text-xs text-amber-700">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              {w}
            </li>
          ))}
        </ul>
      )}

      {status === 'done' && open && upload?.result && (
        <div className="border-t border-border/50 py-1">
          {visibleRows(upload.result.report.assembly, collapsed).map((row) => (
            <div
              key={row.key}
              className="flex items-center gap-2 px-4 py-1 text-sm"
              style={{ paddingLeft: 16 + row.depth * 20 }}
            >
              {row.hasChildren ? (
                <button
                  type="button"
                  aria-label="Toggle"
                  onClick={() => {
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(row.key)) next.add(row.key);
                      return next;
                    });
                  }}
                >
                  {collapsed.has(row.key) ? (
                    <ChevronRight className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : (
                <span className="w-3" />
              )}
              {row.kind === 'part' ? (
                <Box className="h-3 w-3 text-muted-foreground" />
              ) : (
                <Layers className="h-3 w-3 text-muted-foreground" />
              )}
              <span className="truncate">{row.name}</span>
              {row.quantity > 1 && (
                <span className="text-xs text-muted-foreground">× {row.quantity}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
