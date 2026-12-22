import { NextRequest, NextResponse } from 'next/server';

import { requireUserWithinLimit } from '@/lib/server/auth';
import { refuseCrossOrigin } from '@/lib/server/bff/origin';
import {
  boundDimensionText,
  MAX_ITEMS_PER_BALLOON,
} from '@/lib/server/dimension-text-bounds';
import { readFormDataBody } from '@/lib/server/read-body';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_BODY_BYTES = MAX_PDF_BYTES + 1024 * 1024;
const MAX_BALLOONS = 500;

interface BalloonCoordinate {
  number: number;
  x: number;
  y: number;
}

function parseBalloons(
  raw: FormDataEntryValue | null,
): BalloonCoordinate[] | null | 'invalid' {
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'string') return 'invalid';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return 'invalid';
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_BALLOONS) return 'invalid';
  const balloons: BalloonCoordinate[] = [];
  for (const b of parsed) {
    const { number, x, y } = (b ?? {}) as Record<string, unknown>;
    if (![number, x, y].every((v) => typeof v === 'number' && Number.isFinite(v)))
      return 'invalid';
    balloons.push({ number: number as number, x: x as number, y: y as number });
  }
  return balloons.length > 0 ? balloons : null;
}

export async function POST(request: NextRequest) {
  const refused = refuseCrossOrigin(request);
  if (refused) return refused;
  const auth = await requireUserWithinLimit('extract-inspection-table');
  if (!auth.ok) return auth.response;

  try {
    const form = await readFormDataBody(request, MAX_BODY_BYTES);
    if (!form.ok) return form.response;
    const pdf = form.value.get('pdf');
    if (!(pdf instanceof Blob)) {
      return NextResponse.json(
        { error: 'A PDF file is required in the "pdf" field' },
        { status: 400 },
      );
    }
    if (pdf.size > MAX_PDF_BYTES) {
      return NextResponse.json({ error: 'PDF is too large' }, { status: 413 });
    }
    const rawFileName = form.value.get('fileName');
    const fileName = (
      typeof rawFileName === 'string' && rawFileName ? rawFileName : 'drawing'
    ).slice(0, 255);
    const balloonCoordinates = parseBalloons(form.value.get('balloonCoordinates'));
    if (balloonCoordinates === 'invalid') {
      return NextResponse.json(
        {
          error: `balloonCoordinates must be a JSON array of at most ${MAX_BALLOONS} {number, x, y}`,
        },
        { status: 400 },
      );
    }
    const buffer = Buffer.from(await pdf.arrayBuffer());

    if (balloonCoordinates) {
      const dimensionData = await extractDimensionsAtCoordinates(
        buffer,
        balloonCoordinates,
        fileName,
      );
      return NextResponse.json(dimensionData);
    }

    if (buffer.length < 100) {
      return NextResponse.json(
        { error: 'PDF buffer too small, likely corrupted', size: buffer.length },
        { status: 400 },
      );
    }

    let textContent = '';

    try {
      const PDFParser = require('pdf2json');
      const pdfParser = new PDFParser();

      const parsePromise = new Promise<string>((resolve, reject) => {
        pdfParser.on('pdfParser_dataError', (errData: any) => {
          reject(new Error(errData.parserError));
        });

        pdfParser.on('pdfParser_dataReady', (pdfData: any) => {
          try {
            let extractedText = '';

            if (pdfData.Pages && pdfData.Pages.length > 0) {
              for (const page of pdfData.Pages) {
                if (page.Texts && page.Texts.length > 0) {
                  const pageText = page.Texts.map((textObj: any) => {
                    return textObj.R.map((run: any) => decodeURIComponent(run.T)).join(
                      ' ',
                    );
                  }).join(' ');

                  extractedText += pageText + '\n';
                }
              }
            }

            resolve(extractedText);
          } catch (error) {
            reject(error);
          }
        });
      });

      pdfParser.parseBuffer(buffer);
      textContent = await parsePromise;
    } catch (parseError) {
      throw new Error(
        `Failed to parse PDF: ${parseError instanceof Error ? parseError.message : 'Unknown error'}`,
      );
    }

    return NextResponse.json({
      fileName,
      sampleCount: 5,
      inspectionRows: [],
      extractionMethod: 'manual-balloon-selection',
      message:
        'PDF loaded successfully. Please manually add balloons to select dimensions for inspection.',
      textContent: textContent.substring(0, 1000),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Failed to process PDF',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    );
  }
}

async function extractDimensionsAtCoordinates(
  buffer: Buffer,
  balloonCoordinates: any[],
  fileName: string,
) {
  let pdfData: any = null;

  try {
    const PDFParser = require('pdf2json');
    const pdfParser = new PDFParser();

    const parsePromise = new Promise<any>((resolve, reject) => {
      pdfParser.on('pdfParser_dataError', (errData: any) => {
        reject(new Error(errData.parserError));
      });

      pdfParser.on('pdfParser_dataReady', (data: any) => {
        resolve(data);
      });
    });

    pdfParser.parseBuffer(buffer);
    pdfData = await parsePromise;
  } catch (error) {
    throw new Error('Failed to parse PDF for coordinate extraction');
  }

  const inspectionRows = [];

  for (const balloon of balloonCoordinates) {
    let dimensionText = '';

    dimensionText = findTextNearCoordinates(pdfData, balloon.x, balloon.y, 15);

    if (!dimensionText) {
      const scaledX = balloon.x * 0.75;
      const scaledY = balloon.y * 0.75;
      dimensionText = findTextNearCoordinates(pdfData, scaledX, scaledY, 20);
    }

    if (!dimensionText) {
      dimensionText = findTextNearCoordinates(pdfData, balloon.x, balloon.y, 40);
    }

    if (dimensionText) {
      const dimension = extractDimensionFromText(
        dimensionText,
        balloon.number,
        balloonCoordinates.length,
      );

      if (dimension) {
        inspectionRows.push(dimension);
      } else {
        inspectionRows.push({
          slNo: balloon.number.toString(),
          specification: 'Failed',
          nominal: 'FAILED',
          plusTol: 'N/A',
          minusTol: 'N/A',
          method: 'N/A',
          samples: Array(Math.min(5, balloonCoordinates.length)).fill('FAILED'),
          remarks: `Extraction failed - No dimension pattern found near balloon ${balloon.number}`,
          balloonNumber: balloon.number,
          coordinates: { x: balloon.x, y: balloon.y },
          extractedText: dimensionText,
          status: 'failed',
          failureReason: 'No recognizable dimension pattern found in nearby text',
        });
      }
    } else {
      inspectionRows.push({
        slNo: balloon.number.toString(),
        specification: 'Failed',
        nominal: 'FAILED',
        plusTol: 'N/A',
        minusTol: 'N/A',
        method: 'N/A',
        samples: Array(Math.min(5, balloonCoordinates.length)).fill('FAILED'),
        remarks: `Extraction failed - No text found near balloon ${balloon.number} coordinates`,
        balloonNumber: balloon.number,
        coordinates: { x: balloon.x, y: balloon.y },
        status: 'failed',
        failureReason: 'No text detected within search radius of balloon coordinates',
      });
    }
  }

  inspectionRows.sort((a, b) => (a.balloonNumber || 0) - (b.balloonNumber || 0));

  const successfulExtractions = inspectionRows.filter(
    (row) => row.status !== 'failed',
  ).length;
  const failedExtractions = inspectionRows.filter(
    (row) => row.status === 'failed',
  ).length;

  return {
    fileName,
    sampleCount: Math.min(5, balloonCoordinates.length),
    inspectionRows,
    extractionMethod: 'coordinate-based-balloon-extraction',
    balloonsProcessed: balloonCoordinates.length,
    successfulExtractions: successfulExtractions,
    failedExtractions: failedExtractions,
    extractionSuccess: (successfulExtractions / balloonCoordinates.length) * 100,
    extractionSummary: {
      total: balloonCoordinates.length,
      successful: successfulExtractions,
      failed: failedExtractions,
      successRate: `${Math.round((successfulExtractions / balloonCoordinates.length) * 100)}%`,
    },
  };
}

function findTextNearCoordinates(
  pdfData: any,
  targetX: number,
  targetY: number,
  radius: number,
): string {
  let nearbyText = [];

  if (!pdfData.Pages || pdfData.Pages.length === 0) return '';

  for (const page of pdfData.Pages) {
    if (!page.Texts) continue;

    for (const textObj of page.Texts) {
      let textX, textY;

      textX = textObj.x || 0;
      textY = textObj.y || 0;

      const distance = Math.sqrt(
        Math.pow(textX - targetX, 2) + Math.pow(textY - targetY, 2),
      );

      if (distance <= radius) {
        const text =
          textObj.R?.map((run: any) => decodeURIComponent(run.T)).join('') || '';
        if (text.trim()) {
          const cleanText = boundDimensionText(text);
          if (isDimensionalText(cleanText)) {
            nearbyText.push({
              text: cleanText,
              distance: distance,
              x: textX,
              y: textY,
              priority: getPriorityScore(cleanText),
            });
          }
        }
      }
    }
  }

  nearbyText.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.distance - b.distance;
  });

  const dimensionalTexts = nearbyText
    .slice(0, MAX_ITEMS_PER_BALLOON)
    .map((item) => item.text);

  return dimensionalTexts.join(' ');
}

function getPriorityScore(text: string): number {
  let score = 0;

  if (/\d{2,}(?:\.\d+)?|\d+\.\d+/.test(text)) {
    const value = parseFloat(text.match(/\d+(?:\.\d+)?/)?.[0] || '0');
    if (value >= 1.0) score += 100;
    if (value >= 10.0) score += 50;
  }

  if (/[⌀∅øØΦφ]/.test(text)) score += 80;

  if (/\d+(?:\.\d+)?\s*[+]\s*\d+(?:\.\d+)?\s*[-−]\s*\d+(?:\.\d+)?/.test(text))
    score += 70;

  if (/\d+(?:\.\d+)?\s*[±]/.test(text)) score += 60;

  if (/\d+(?:\.\d+)?\s*[xX×]\s*\d+(?:\.\d+)?\s*[°◦]/.test(text)) score += 60;

  if (/^0\.[0-9]{1,2}$/.test(text)) {
    const value = parseFloat(text);
    if (value <= 0.1) score -= 50;
    if (value <= 0.05) score -= 100;
  }

  if (/^0\.0[0-9]$/.test(text)) score -= 150;

  return score;
}

function isDimensionalText(text: string): boolean {
  const nonDimensionalPatterns = [
    /^(SHEET|DWG|TITLE|SCALE|REVISION|DATE|MATERIAL|FINISH|SIGNATURE|NAME)$/i,
    /^(A4|A3|A2|A1)$/i,
    /^(WITHOUT|THE|WRITTEN|PERMISSION|OF|FORUS|HEALTH|PVT|LTD|IS|PROHIBITED)$/i,
    /^(INFORMATION|CONTAINED|DRAWING|SOLE|PROPERTY|ANY|REPRODUCTION|PART|WHOLE)$/i,
    /^(DO|NOT|SCALE|DRAWING|NOTICE|Flash|Tube|Spacer|Aluminium|Black|Anodized)$/i,
    /^(DEBURR|AND|BREAK|SHARP|EDGES|SECTION|A-A)$/i,
    /^(UNLESS|OTHERWISE|SPECIFIED|DIMENSIONS|ARE|IN|MILLIMETERS)$/i,
    /^(SURFACE|TOLERANCES|LINEAR|ANGULAR|DRAWN|CHK'D|APPV'D|MFG|Q\.A)$/i,
    /^(HARISH|SRIDHAR|VENKAT)$/i,
    /^\d{2}-\d{2}-\d{2}$/,
    /^[A-Z]$/,
    /^\d+$/,
  ];

  for (const pattern of nonDimensionalPatterns) {
    if (pattern.test(text)) {
      return false;
    }
  }

  const dimensionalIndicators = [
    /\d+\.?\d*\s*[±]\s*\d+\.?\d*/,
    /[⌀∅øØΦφ]\s*\d+\.?\d*/,
    /R\s*\d+\.?\d*/,
    /\d+\.?\d*\s*[xX×]\s*\d+\.?\d*\s*[°◦]/,
    /\d+\.?\d*\s*[°◦]/,
    /\d+\.?\d*\s*[+]\s*\d+\.?\d*\s*\/?\s*[-−]\s*\d+\.?\d*/,
    /^\d+\.?\d*$/,
  ];

  return dimensionalIndicators.some((pattern) => pattern.test(text));
}

interface ExtractedDimension {
  value: string;
  specification: string;
  method: string;
  type: string;
  plusTol?: string;
  minusTol?: string;
  additionalInfo?: string;
}

function extractDimensionFromText(
  text: string,
  balloonNumber: number,
  totalBalloons: number = 5,
): any | null {
  const patterns = [
    {
      regex:
        /[⌀∅øØΦφ]\s*(\d+(?:\.\d+)?)\s*(?:mm|cm|in|")?\s*\+\s*(\d+(?:\.\d+)?)\s*\/?\s*[-−]\s*(\d+(?:\.\d+)?)/,
      priority: 100,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        const plus = match[2];
        const minus = match[3];
        if (!value || !plus || !minus) return null;
        return {
          value,
          plusTol: `+${plus}`,
          minusTol: `-${minus}`,
          specification: 'Diameter',
          method: 'Micrometer',
          type: 'diameter_complex',
        };
      },
    },
    {
      regex:
        /(\d+(?:\.\d+)?)\s*(?:mm|cm|in|")?\s*\+\s*(\d+(?:\.\d+)?)\s*[-−]\s*(\d+(?:\.\d+)?)/,
      priority: 95,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        const plus = match[2];
        const minus = match[3];
        if (!value || !plus || !minus) return null;
        return {
          value,
          plusTol: `+${plus}`,
          minusTol: `-${minus}`,
          specification: 'Linear Dimension',
          method: 'Caliper',
          type: 'linear_complex',
        };
      },
    },
    {
      regex: /[⌀∅øØΦφ]\s*(\d+(?:\.\d+)?)\s*(?:mm|cm|in|")?\s*[±]\s*(\d+(?:\.\d+)?)/,
      priority: 90,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        const tol = match[2];
        if (!value || !tol) return null;
        return {
          value,
          plusTol: `+${tol}`,
          minusTol: `-${tol}`,
          specification: 'Diameter',
          method: 'Micrometer',
          type: 'diameter_toleranced',
        };
      },
    },
    {
      regex: /[⌀∅øØΦφ]\s*(\d+(?:\.\d+)?)/,
      priority: 85,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        if (!value) return null;
        return {
          value,
          specification: 'Diameter',
          method: 'Micrometer',
          type: 'diameter',
        };
      },
    },
    {
      regex: /(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)\s*[°◦]/,
      priority: 80,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        const angle = match[2];
        if (!value || !angle) return null;
        return {
          value,
          specification: 'Chamfer',
          method: 'Protractor/CMM',
          plusTol: '+0.1',
          minusTol: '-0.1',
          type: 'chamfer',
          additionalInfo: `${angle}°`,
        };
      },
    },
    {
      regex: /(\d+(?:\.\d+)?)\s*(?:mm|cm|in|")?\s*[±]\s*(\d+(?:\.\d+)?)/,
      priority: 75,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        const tol = match[2];
        if (!value || !tol) return null;
        return {
          value,
          plusTol: `+${tol}`,
          minusTol: `-${tol}`,
          specification: 'Linear Dimension',
          method: 'Caliper',
          type: 'linear_toleranced',
        };
      },
    },
    {
      regex: /R\s*(\d+(?:\.\d+)?)/,
      priority: 65,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        if (!value) return null;
        return {
          value,
          specification: 'Radius',
          method: 'Radius Gauge',
          type: 'radius',
        };
      },
    },
    {
      regex: /(\d+(?:\.\d+)?)\s*[°◦]/,
      priority: 60,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        if (!value) return null;
        return {
          value,
          specification: 'Angular Dimension',
          method: 'Protractor/CMM',
          plusTol: '+0.5',
          minusTol: '-0.5',
          type: 'angular',
        };
      },
    },
    {
      regex: /(?:Ra|Rz)\s*(\d+(?:\.\d+)?)/,
      priority: 55,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        if (!value) return null;
        return {
          value,
          specification: 'Surface Finish (Ra)',
          method: 'Surface Roughness Tester',
          plusTol: '+0',
          minusTol: '-0',
          type: 'surface',
        };
      },
    },
    {
      regex: /(\d{2,}(?:\.\d+)?|\d+\.\d+)/,
      priority: 50,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        if (!value) return null;
        const val = parseFloat(value);
        if (val >= 1.0) {
          return {
            value,
            specification: 'Linear Dimension',
            method: 'Caliper',
            type: 'linear_main',
          };
        }
        return null;
      },
    },
    {
      regex: /(0\.\d+)/,
      priority: 10,
      extract: (match: RegExpMatchArray): ExtractedDimension | null => {
        const value = match[1];
        if (!value) return null;
        return {
          value,
          specification: 'GD&T Tolerance',
          method: 'CMM',
          type: 'tolerance',
        };
      },
    },
  ];

  patterns.sort((a, b) => (b.priority || 0) - (a.priority || 0));

  for (const pattern of patterns) {
    const match = text.match(pattern.regex);
    if (match) {
      const extracted = pattern.extract(match);
      if (!extracted) continue;

      return {
        slNo: balloonNumber.toString(),
        specification: extracted.specification || 'Linear Dimension',
        nominal: extracted.value,
        plusTol: extracted.plusTol || '+0.1',
        minusTol: extracted.minusTol || '-0.1',
        method: extracted.method || 'Caliper',
        samples: Array(Math.min(5, totalBalloons)).fill(''),
        remarks: `Successfully extracted from balloon ${balloonNumber}: ${extracted.type}`,
        balloonNumber: balloonNumber,
        extractedText: text,
        dimensionType: extracted.type,
        status: 'success',
        extractedPattern: match[0],
      };
    }
  }

  return null;
}
