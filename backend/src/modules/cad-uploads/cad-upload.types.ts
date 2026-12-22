export const CAD_BUCKET = 'bom-files';

export const rustCoreAnalyses = (): boolean => process.env.CAD_CORE === 'rust';

export interface CadUploadRow {
  id: string;
  organization_id: string;
  created_by: string;
  bom_id: string | null;
  held: boolean;
  approved_at: string | null;
  project_id: string | null;
  file_name: string;
  sha256: string;
  size_bytes: number;
  storage_path: string;
  status: 'queued' | 'running' | 'analysed' | 'materializing' | 'done' | 'failed';
  attempts: number;
  materialize_attempts: number;
  error_code: string | null;
  error_detail: string | null;
  result: unknown;
  created_item_ids: string[];
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  source_deleted_at: string | null;
}
