import FormData from 'form-data';

import { cadEngineHttp } from '../resilience/engine-http';

export type ConvertibleFormat = 'parasolid' | 'stl';

export const FORMAT_NAMES: Record<ConvertibleFormat, string> = {
  parasolid: 'Parasolid',
  stl: 'STL',
};

const ROUTES: Record<ConvertibleFormat, string> = {
  parasolid: '/convert/parasolid-to-step',
  stl: '/convert/mesh-to-step',
};

const CONVERSION_TIMEOUT_MS = 600_000;
const FILE_PROBLEM_STATUSES = new Set([400, 413, 415, 422]);

export interface ConvertedFile {
  path: string;
  from: ConvertibleFormat;
  writtenBy: string;
  faces: number | null;
  maxToleranceMm: number | null;
  sourceToleranceMm: number | null;
  filletsApproximated: number;
  mesh?: {
    triangles: number | null;
    unit: string;
    exactFaces: number | null;
    freeFormFaces: number | null;
    piecesLeftFlat: number | null;
    volumeMm3: number | null;
    meshVolumeMm3: number | null;
  };
}

export type FromConversion =
  | { kind: 'converted'; bytes: Buffer; report: Record<string, unknown> }
  | { kind: 'refused'; reason: string }
  | { kind: 'no_reader' };

export function refusalOf(data: unknown): string | undefined {
  try {
    const body =
      Buffer.isBuffer(data) || data instanceof ArrayBuffer
        ? JSON.parse(Buffer.from(data as ArrayBuffer).toString('utf8'))
        : data;
    const detail = (body as { detail?: unknown } | null)?.detail;
    if (typeof detail === 'string') return detail;
    const message = (detail as { message?: unknown } | null)?.message;
    return typeof message === 'string' ? message : undefined;
  } catch {
    return undefined;
  }
}

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export function convertedFile(
  path: string,
  from: ConvertibleFormat,
  report: Record<string, unknown>,
): ConvertedFile {
  const base: ConvertedFile = {
    path,
    from,
    writtenBy: typeof report['written_by'] === 'string' ? report['written_by'] : '',
    faces: finite(report['faces']),
    maxToleranceMm: finite(report['max_tolerance_mm']),
    sourceToleranceMm: finite(report['source_tolerance_mm']),
    filletsApproximated: finite(report['fillets_approximated']) ?? 0,
  };
  if (from !== 'stl') return base;
  const kinds =
    typeof report['faces_by_kind'] === 'object' && report['faces_by_kind'] !== null
      ? (report['faces_by_kind'] as Record<string, unknown>)
      : null;
  const freeForm = kinds ? (finite(kinds['free']) ?? 0) : null;
  return {
    ...base,
    mesh: {
      triangles: finite(report['triangles']),
      unit: typeof report['unit'] === 'string' ? report['unit'] : 'mm',
      exactFaces: base.faces !== null && freeForm !== null ? base.faces - freeForm : null,
      freeFormFaces: freeForm,
      piecesLeftFlat: finite(report['pieces_left_flat']),
      volumeMm3: finite(report['volume_mm3']),
      meshVolumeMm3: finite(report['mesh_volume_mm3']),
    },
  };
}

export async function convertToStep(
  engineUrl: string,
  engineKey: string,
  fileName: string,
  bytes: Buffer,
  format: ConvertibleFormat,
): Promise<FromConversion> {
  const form = new FormData();
  form.append('file', bytes, {
    filename: fileName.split('/').pop() ?? fileName,
    contentType: 'application/octet-stream',
  });
  try {
    const response = await cadEngineHttp.post(`${engineUrl}${ROUTES[format]}`, form, {
      timeout: CONVERSION_TIMEOUT_MS,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      responseType: 'arraybuffer' as const,
      headers: { ...form.getHeaders(), ...(engineKey && { 'X-API-Key': engineKey }) },
    });
    let report: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(
        String(
          (response.headers as Record<string, unknown> | undefined)?.[
            'x-conversion-report'
          ] ?? '{}',
        ),
      );
      if (typeof parsed === 'object' && parsed !== null)
        report = parsed as Record<string, unknown>;
    } catch {
      // the STEP is what matters; a report that cannot be read leaves the record's figures empty
    }
    return {
      kind: 'converted',
      bytes: Buffer.from(response.data as ArrayBuffer),
      report,
    };
  } catch (error: unknown) {
    const response = (error as { response?: { status?: number; data?: unknown } } | null)
      ?.response;
    const status = response?.status;
    if (status === 501 || status === 404) return { kind: 'no_reader' };
    if (response && status && FILE_PROBLEM_STATUSES.has(status))
      return {
        kind: 'refused',
        reason: refusalOf(response.data) ?? `the CAD engine answered ${status}`,
      };
    throw error;
  }
}
