import { isTrustedStorageUrl } from '@/lib/server/safe-fetch';
import { settingWithDevDefault } from '@/lib/utils/required-setting';

export { isTrustedStorageUrl };

const backendUrl = () =>
  settingWithDevDefault(
    process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL,
    'API_URL',
    'http://localhost:4000/api/v1',
  );

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BOM_ITEM_STORAGE_PATH =
  /^[^/]+\/[^/]+\/bom-items\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(2d|3d)\/[^/]+$/i;

export function parseBomItemStoragePath(
  path: string,
): { bomItemId: string; fileType: '2d' | '3d' } | null {
  const [, bomItemId, fileType] = BOM_ITEM_STORAGE_PATH.exec(path) ?? [];
  if (!bomItemId || !fileType) return null;
  return { bomItemId, fileType: fileType.toLowerCase() as '2d' | '3d' };
}

interface SignedUrlResponse {
  url?: string;
  downloadUrl?: string;
  fileUrl?: string;
  signedUrl?: string;
  data?: { url?: string };
}

export type BomItemFileUrlResult =
  | { ok: true; url: string }
  | { ok: false; status: number; error: string; details?: string };

export async function resolveBomItemFileUrl(
  bomItemId: string,
  fileType: '2d' | '3d',
  authorization: string,
): Promise<BomItemFileUrlResult> {
  if (!UUID.test(bomItemId)) {
    return { ok: false, status: 400, error: 'itemId must be a UUID' };
  }
  const res = await fetch(`${backendUrl()}/bom-items/${bomItemId}/file-url/${fileType}`, {
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
    },
    redirect: 'error',
  });

  if (!res.ok) {
    const details = await res.text().catch(() => res.statusText);
    return {
      ok: false,
      status: res.status,
      error: `Backend returned ${String(res.status)}`,
      details,
    };
  }

  const data = (await res.json()) as SignedUrlResponse | null;
  const url =
    data?.url ?? data?.downloadUrl ?? data?.fileUrl ?? data?.signedUrl ?? data?.data?.url;

  if (!url) {
    return { ok: false, status: 502, error: 'Backend did not return a file URL' };
  }
  if (!isTrustedStorageUrl(url)) {
    return { ok: false, status: 502, error: 'Backend returned an untrusted storage URL' };
  }
  return { ok: true, url };
}
