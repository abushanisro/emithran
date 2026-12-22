import { apiClient } from './client';

export type CadUploadStatus =
  'queued' | 'running' | 'analysed' | 'materializing' | 'done' | 'failed';

export interface AssemblyNode {
  definition: string;
  name: string;
  kind: 'part' | 'assembly' | 'empty_assembly';
  quantity: number;
  file: string;
  children: AssemblyNode[];
}

export interface AssemblyReport {
  status: 'complete' | 'partial';
  inputs: { file: string; status: 'ok' | 'unreadable'; inside: string | null }[];
  assembly: AssemblyNode[];
  parts: {
    id: string;
    name: string;
    quantityTotal: number;
    volumeMm3?: number | null;
    boundingBox?: { length: number; width: number; height: number } | null;
  }[];
  problems: { part: string; code: string }[];
}

export interface ConvertedFile {
  path: string;
  from: 'parasolid' | 'stl';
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

export interface CadUploadDrawing {
  path: string;
  sizeBytes: number | null;
  attached: boolean;
  pairedWith: string | null;
  pairedBy: 'same_name' | 'name_words' | 'only_model' | null;
  bomItemId: string | null;
  reason: string | null;
  partKey?: string | null;
  states?: DrawingStates | null;
  readError?: string | null;
}

export interface DrawingStates {
  partName: string | null;
  material: string | null;
  finish: string | null;
  weightG: number | null;
  process: string | null;
  notes: string[];
  unsure: string[];
}

export interface CadUpload {
  id: string;
  bomId: string;
  fileName: string;
  status: CadUploadStatus;
  attempts: number;
  errorCode: string | null;
  errorDetail: string | null;
  createdItemIds: string[];
  result: {
    report: AssemblyReport;
    skipped: { path: string; reason: string }[];
    items?: { id: string; definition: string | null }[];
    withoutModel?: { definition: string; name: string; reason: string }[];
    converted?: ConvertedFile[];
    drawingsOnly?: boolean;
    attachedDrawings?: { path: string; part: string; itemIds: string[] }[];
    unattachedDrawings?: { path: string; reason: string }[];
  } | null;
  drawings?: CadUploadDrawing[];
  held?: boolean;
  approvedAt?: string | null;
  duplicate?: boolean;
}

export const cadUploadsApi = {
  start(bomId: string, file: File): Promise<CadUpload> {
    const form = new FormData();
    form.append('file', file);
    form.append('bomId', bomId);
    return apiClient.uploadFiles<CadUpload>('/cad-uploads', form, { timeout: 180_000 });
  },
  startHeld(file: File): Promise<CadUpload> {
    const form = new FormData();
    form.append('file', file);
    form.append('held', 'true');
    return apiClient.uploadFiles<CadUpload>('/cad-uploads', form, { timeout: 180_000 });
  },
  approve(id: string, bomId: string): Promise<CadUpload> {
    return apiClient.post<CadUpload>(`/cad-uploads/${id}/approvals`, { bomId });
  },
  get(id: string): Promise<CadUpload> {
    return apiClient.get<CadUpload>(`/cad-uploads/${id}`);
  },
};
