import { apiConfig } from '@/lib/api/config';

export async function downloadBomItemExcel(
  bomItemId: string,
  fallbackFilename: string,
  scenario?: { batchSize?: number; location?: string },
): Promise<void> {
  const params = new URLSearchParams();
  if (scenario?.batchSize != null) params.set('batchSize', String(scenario.batchSize));
  if (scenario?.location) params.set('location', scenario.location);
  const qs = params.toString();
  const res = await fetch(
    `${apiConfig.endpoints.api.v1}/cost-analysis/bom-item/${bomItemId}/excel${qs ? `?${qs}` : ''}`,
  );

  if (!res.ok) {
    throw new Error(`Excel export failed (${res.status})`);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="?([^";]+)"?/);
  const filename = match?.[1] ? decodeURIComponent(match[1]) : fallbackFilename;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
