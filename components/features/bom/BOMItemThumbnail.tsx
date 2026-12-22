'use client';

import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

import { Badge } from '@/components/ui/badge';
import { Box, Maximize2 } from '@/components/ui/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api/client';
import type { BOMItem } from '@/lib/api/hooks/useBOMItems';
import { useModelViewWatch } from '@/lib/api/model-preview';
import { isAwaitingModelView } from '@/lib/models/model-view';
import { isWebGLAvailable } from '@/lib/utils/webgl';

const thumbnailCache = new Map<string, string>();
const cacheKeyOf = (item: BOMItem, parts: readonly BOMItem[] = []) =>
  `${item.id}:${item.file3dPath ?? item.file2dPath ?? parts.map((part) => `${part.id}=${part.file3dPath ?? ''}`).join(',')}`;

const isDarkPicture = (url: string | undefined): boolean =>
  url?.startsWith('data:image/jpeg') === true;
const knownPictureOf = (item: BOMItem, parts: readonly BOMItem[] = []): string | null =>
  (isDarkPicture(item.thumbnailUrl) ? undefined : item.thumbnailUrl) ??
  thumbnailCache.get(cacheKeyOf(item, parts)) ??
  null;
const darkPictureOf = (item: BOMItem): string | null =>
  isDarkPicture(item.thumbnailUrl) ? (item.thumbnailUrl ?? null) : null;

type Phase = 'idle' | 'fetching' | 'rendering' | 'done' | 'error';
type FileCategory = 'stl' | 'obj' | 'step' | 'image' | 'pdf' | 'unknown';

export interface BOMItemThumbnailProps {
  item: BOMItem;
  onClick: () => void;
  size?: 'sm' | 'md';
  parts?: readonly BOMItem[];
}

function classifyFile(path: string | undefined): FileCategory {
  if (!path) return 'unknown';
  const base = path.split('?')[0] ?? '';
  const ext = (base.split('.').pop() ?? '').toLowerCase();
  if (ext === 'stl') return 'stl';
  if (ext === 'obj') return 'obj';
  if (ext === 'step' || ext === 'stp' || ext === 'iges' || ext === 'igs') return 'step';
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') return 'image';
  if (ext === 'pdf') return 'pdf';
  return 'unknown';
}

function disposeGroup(group: THREE.Group): void {
  group.children.forEach((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    (child.material as THREE.Material).dispose();
  });
}

interface STLCaptureProps {
  urls: string[];
  onCapture: (dataUrl: string) => void;
  onError: () => void;
}

const SINGLE_COLOR = 0x8899aa;
const PART_COLORS = [SINGLE_COLOR, 0x6f9fb8, 0x9bb08a, 0xc2a574, 0xa98fb5, 0xb98a8a];

function STLScene({ urls, onCapture, onError }: STLCaptureProps) {
  const { camera, scene, invalidate } = useThree();
  const capturedRef = useRef(false);
  const readyRef = useRef(false);
  const groupRef = useRef<THREE.Group | null>(null);
  const onCaptureRef = useRef(onCapture);
  const onErrorRef = useRef(onError);
  onCaptureRef.current = onCapture;
  onErrorRef.current = onError;

  useEffect(() => {
    let cancelled = false;
    const loader = new STLLoader();
    Promise.all(urls.map((url) => loader.loadAsync(url)))
      .then((geometries) => {
        if (cancelled) {
          geometries.forEach((geometry) => {
            geometry.dispose();
          });
          return;
        }

        const group = new THREE.Group();
        geometries.forEach((geometry, i) => {
          geometry.computeVertexNormals();
          group.add(
            new THREE.Mesh(
              geometry,
              new THREE.MeshStandardMaterial({
                color:
                  urls.length > 1
                    ? (PART_COLORS[i % PART_COLORS.length] ?? SINGLE_COLOR)
                    : SINGLE_COLOR,
                metalness: 0.2,
                roughness: 0.4,
                side: THREE.DoubleSide,
              }),
            ),
          );
        });

        const box = new THREE.Box3().setFromObject(group);
        const center = new THREE.Vector3();
        const size = new THREE.Vector3();
        box.getCenter(center);
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z);

        if (!isFinite(maxDim) || maxDim <= 0) {
          disposeGroup(group);
          onErrorRef.current();
          return;
        }

        group.position.sub(center);
        scene.add(group);
        groupRef.current = group;

        const cam = camera as THREE.PerspectiveCamera;
        const fovRad = cam.fov * (Math.PI / 180);
        const dist = (maxDim / 2 / Math.tan(fovRad / 2)) * 1.3;
        cam.position.set(dist * 0.7, dist * 0.45, dist);
        cam.near = maxDim * 0.001;
        cam.far = maxDim * 100;
        cam.lookAt(0, 0, 0);
        cam.updateProjectionMatrix();

        readyRef.current = true;
        invalidate();
      })
      .catch(() => {
        if (!cancelled) onErrorRef.current();
      });
    return () => {
      cancelled = true;
      if (groupRef.current) {
        scene.remove(groupRef.current);
        disposeGroup(groupRef.current);
        groupRef.current = null;
      }
      readyRef.current = false;
      capturedRef.current = false;
    };
  }, [urls, scene, camera, invalidate]);

  useFrame(({ gl, scene, camera }) => {
    if (capturedRef.current || !readyRef.current) return;
    capturedRef.current = true;
    try {
      gl.render(scene, camera);
      const dataUrl = gl.domElement.toDataURL('image/png');
      onCaptureRef.current(dataUrl);
    } catch {
      onErrorRef.current();
    }
  });

  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 10, 5]} intensity={1.2} />
      <directionalLight position={[-10, -10, -5]} intensity={0.4} />
      <hemisphereLight args={['#ffffff', '#444444', 0.6]} />
    </>
  );
}

const NO_PARTS: readonly BOMItem[] = [];

const SIGNED_URL_KEPT_MS = 30 * 60_000;
const signedUrls = new Map<string, { url: string; until: number }>();
function signedUrlOf(
  itemId: string,
  kind: '2d' | '3d',
  path: string | null | undefined,
  signal: AbortSignal,
): Promise<{ url: string } | null> {
  const key = `${itemId}:${kind}:${path ?? ''}`;
  const kept = signedUrls.get(key);
  if (kept && kept.until > Date.now()) return Promise.resolve({ url: kept.url });
  return apiClient
    .get<{ url: string }>(`/bom-items/${itemId}/file-url/${kind}`, {
      signal,
      silent: true,
    })
    .then((result) => {
      if (result?.url)
        signedUrls.set(key, { url: result.url, until: Date.now() + SIGNED_URL_KEPT_MS });
      return result;
    });
}

export function BOMItemThumbnail({
  item,
  onClick,
  size = 'md',
  parts = NO_PARTS,
}: BOMItemThumbnailProps) {
  const compact = size === 'sm';
  const containerRef = useRef<HTMLDivElement>(null);
  const cached = knownPictureOf(item, parts);
  const [phase, setPhase] = useState<Phase>(cached ? 'done' : 'idle');
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [partUrls, setPartUrls] = useState<string[]>([]);
  const [dataUrl, setDataUrl] = useState<string | null>(cached ?? darkPictureOf(item));

  const fileCategory = item.file3dPath
    ? classifyFile(item.file3dPath)
    : classifyFile(item.file2dPath ?? undefined);

  const is3d = !!item.file3dPath;
  const awaitingModelView = !cached && isAwaitingModelView(item, Date.now());
  useModelViewWatch(item.id, awaitingModelView);
  const isAssembly = !item.file3dPath && parts.length > 0;
  const partsKey = parts.map((part) => `${part.id}=${part.file3dPath ?? ''}`).join(',');
  const resolvedCategory = useRef<FileCategory>(fileCategory);

  const cacheKey = cacheKeyOf(item, parts);
  useEffect(() => {
    const known = knownPictureOf(item, parts);
    resolvedCategory.current = fileCategory;
    setFileUrl(null);
    setPartUrls([]);
    setDataUrl(known ?? darkPictureOf(item));
    setPhase(known ? 'done' : 'idle');
  }, [cacheKey, item.thumbnailUrl, fileCategory, partsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase !== 'idle') return;
    if (awaitingModelView) return;
    if (!containerRef.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && phase === 'idle') {
          setPhase('fetching');
        }
      },
      { rootMargin: '100px', threshold: 0.1 },
    );
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [phase, awaitingModelView]);

  useEffect(() => {
    if (phase !== 'fetching') return;
    const controller = new AbortController();

    if (isAssembly) {
      void Promise.all(
        parts.map((part) =>
          signedUrlOf(part.id, '3d', part.file3dPath, controller.signal).catch(
            () => null,
          ),
        ),
      ).then((results) => {
        if (controller.signal.aborted) return;
        const urls = results.flatMap((result) =>
          result && classifyFile(result.url.split('?')[0]) === 'stl' ? [result.url] : [],
        );
        setPartUrls(urls);
        setPhase(urls.length > 0 && isWebGLAvailable() ? 'rendering' : 'error');
      });
      return () => controller.abort();
    }

    signedUrlOf(
      item.id,
      is3d ? '3d' : '2d',
      is3d ? item.file3dPath : item.file2dPath,
      controller.signal,
    )
      .then((result) => {
        if (!result) {
          setPhase('error');
          return;
        }
        const url = result.url;
        const actualCategory = classifyFile(url.split('?')[0]);
        resolvedCategory.current =
          actualCategory === 'unknown' ? fileCategory : actualCategory;

        setFileUrl(url);
        const canRenderStl =
          resolvedCategory.current === 'stl' || resolvedCategory.current === 'obj';
        if (is3d && canRenderStl && isWebGLAvailable()) {
          setPhase('rendering');
        } else {
          setPhase('done');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPhase('error');
      });

    return () => controller.abort();
  }, [phase, item.id, is3d, isAssembly, partsKey, fileCategory]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCapture = useCallback(
    (url: string) => {
      thumbnailCache.set(cacheKeyOf(item, parts), url);
      setDataUrl(url);
      setPhase('done');
      void apiClient.patch(
        `/bom-items/${item.id}/thumbnail`,
        { thumbnailUrl: url },
        { silent: true },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [item, partsKey],
  );

  const handleCaptureError = useCallback(() => {
    setPhase('error');
  }, []);

  const sceneUrls = useMemo(
    () => (isAssembly ? partUrls : fileUrl ? [fileUrl] : []),
    [isAssembly, partUrls, fileUrl],
  );

  return (
    <div
      ref={containerRef}
      className={`relative shrink-0 overflow-hidden cursor-pointer group ${compact ? 'h-12 w-16 rounded' : 'w-[120px] h-[90px] rounded-md'}`}
      title={
        awaitingModelView
          ? `${item.name}: the 3D view is being prepared`
          : compact
            ? `${item.name}: open the viewer`
            : undefined
      }
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {(phase === 'idle' || phase === 'fetching' || phase === 'rendering') &&
        !dataUrl && <Skeleton className="w-full h-full rounded-md" />}

      {phase === 'rendering' && sceneUrls.length > 0 && (
        <div className="absolute inset-0 opacity-0 pointer-events-none overflow-hidden">
          <Canvas
            gl={{
              preserveDrawingBuffer: true,
              antialias: true,
              alpha: true,
              powerPreference: 'low-power',
            }}
            dpr={2}
            frameloop="demand"
            style={{ width: 120, height: 90 }}
          >
            <STLScene
              urls={sceneUrls}
              onCapture={handleCapture}
              onError={handleCaptureError}
            />
          </Canvas>
        </div>
      )}

      {dataUrl && (
        <img
          src={dataUrl}
          alt={item.name}
          className="w-full h-full object-contain rounded-md group-hover:ring-2 group-hover:ring-primary/50 transition-all"
        />
      )}

      {phase === 'done' &&
        !dataUrl &&
        fileUrl &&
        resolvedCategory.current === 'image' && (
          <img
            src={fileUrl}
            alt={item.name}
            className="w-full h-full object-cover rounded-md border border-border/40 group-hover:ring-2 group-hover:ring-primary/50 transition-all"
          />
        )}

      {phase === 'done' && !dataUrl && resolvedCategory.current !== 'image' && (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-muted/60 rounded-md border border-border/40 group-hover:ring-2 group-hover:ring-primary/50 transition-all">
          <Box
            className={compact ? 'h-5 w-5 text-primary/50' : 'h-7 w-7 text-primary/50'}
          />
          <span
            className={
              compact ? 'sr-only' : 'text-[9px] font-mono uppercase text-muted-foreground'
            }
          >
            {resolvedCategory.current === 'step'
              ? 'STEP'
              : resolvedCategory.current === 'obj'
                ? 'OBJ'
                : resolvedCategory.current === 'pdf'
                  ? 'PDF'
                  : '3D'}
          </span>
        </div>
      )}

      {phase === 'error' && !dataUrl && (
        <div className="w-full h-full flex items-center justify-center bg-muted rounded-md border border-border/40">
          <Box
            className={
              compact ? 'h-5 w-5 text-muted-foreground' : 'h-8 w-8 text-muted-foreground'
            }
          />
        </div>
      )}

      {phase === 'done' && (is3d || isAssembly) && !compact && (
        <Badge className="absolute bottom-1 left-1 h-4 px-1 text-[9px] bg-primary/80 text-primary-foreground pointer-events-none">
          3D
        </Badge>
      )}

      {phase === 'done' && !compact && (
        <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={onClick}
            title="Fit to view"
            className="h-6 w-6 flex items-center justify-center rounded bg-black/60 hover:bg-black/80 text-white transition-colors"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
