import FormData from 'form-data';

import {
  type AssemblyReport,
  parseAssemblyReport,
} from '../../modules/cad-uploads/assembly-report';
import { expandArchiveInWorker } from '../heavy-work/heavy-work';
import { cadEngineHttp } from '../resilience/engine-http';
import { RESOURCE_LIMITS } from '../resource-limits';
import { MAX_CAD_FILE_BYTES } from '../upload-limits';

export interface FittedItem {
  name: string;
  quantity: number;
}

export interface MainPart {
  id: string;
  name: string;
  fitted: FittedItem[];
}

export const MAIN_PART_VOLUME_SHARE = 0.99;

export function statesAnAssembly(step: Buffer): boolean {
  return step.includes('NEXT_ASSEMBLY_USAGE_OCCURRENCE');
}

export function mainPartOf(report: Pick<AssemblyReport, 'parts'>): MainPart | null {
  const parts = report.parts.filter(
    (part) => (part.volume_mm3 ?? 0) > 0 && part.quantity_total > 0,
  );
  if (report.parts.length < 2 || parts.length === 0) return null;
  const total = parts.reduce(
    (sum, part) => sum + (part.volume_mm3 ?? 0) * part.quantity_total,
    0,
  );
  const main = parts.reduce((a, b) =>
    (b.volume_mm3 ?? 0) > (a.volume_mm3 ?? 0) ? b : a,
  );
  if (
    main.quantity_total !== 1 ||
    !((main.volume_mm3 ?? 0) >= MAIN_PART_VOLUME_SHARE * total)
  )
    return null;
  const fitted = report.parts
    .filter((part) => part.id !== main.id)
    .map((part) => ({ name: part.name, quantity: part.quantity_total }));
  return { id: main.id, name: main.name, fitted };
}

const partFileName = (id: string): string => `${id.replace(/:/g, '_')}.step`;

export async function partOfAssemblyFile(
  engineUrl: string,
  engineKey: string,
  fileName: string,
  bytes: Buffer,
): Promise<(MainPart & { bytes: Buffer }) | null> {
  if (!statesAnAssembly(bytes)) return null;
  const headers = (form: FormData) => ({
    ...form.getHeaders(),
    ...(engineKey && { 'X-API-Key': engineKey }),
  });
  const sent = (): FormData => {
    const form = new FormData();
    form.append('files', bytes, {
      filename: `0000_${fileName.split('/').pop() ?? fileName}`,
      contentType: 'application/step',
    });
    return form;
  };
  const asked = sent();
  const report = parseAssemblyReport(
    (
      await cadEngineHttp.post<unknown>(`${engineUrl}/analyze/assembly`, asked, {
        timeout: 300_000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        headers: headers(asked),
      })
    ).data,
  );
  const main = mainPartOf(report);
  if (!main) return null;
  const wanted = sent();
  wanted.append('parts', JSON.stringify([main.id]));
  const zip = Buffer.from(
    (
      await cadEngineHttp.post<ArrayBuffer>(`${engineUrl}/assembly/parts`, wanted, {
        timeout: 300_000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        headers: headers(wanted),
        responseType: 'arraybuffer',
      })
    ).data,
  );
  const archive = await expandArchiveInWorker('parts.zip', zip, {
    maxEntries: 10,
    maxEntryBytes: MAX_CAD_FILE_BYTES,
    maxTotalBytes: RESOURCE_LIMITS.archiveMaxExpandedBytes,
  });
  if (!archive.ok)
    throw new Error(
      `cad-engine returned an unreadable parts archive: ${archive.message}`,
    );
  const part = archive.entries.find((entry) => entry.name === partFileName(main.id));
  if (!part) throw new Error(`cad-engine did not return part ${main.id}`);
  return { ...main, bytes: part.bytes };
}
