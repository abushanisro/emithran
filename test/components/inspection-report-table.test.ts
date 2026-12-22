import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import InspectionReportTable from '@/components/features/project-reports/InspectionReportTable';
import type { InspectionReport } from '@/lib/api/project-reports';

const emptyReport = {
  company_name: '',
  part_name: 'Pump housing',
  part_number: '',
  drawing_no: '',
  revision: '',
  material: '',
  surface_treatment: '',
  inspection_date: '07/12/2026',
  general_notes: ['Do not scale the drawing.'],
  inspection_details: [],
  raw_material: '',
  inspected_by: '',
  approved_by: '',
} as unknown as InspectionReport;

const render = (report: InspectionReport) =>
  renderToStaticMarkup(createElement(InspectionReportTable, { report }));

describe('InspectionReportTable', () => {
  it('says there are no measurements instead of drawing an empty table', () => {
    const html = render(emptyReport);
    expect(html).toContain('No inspection measurements yet');
    expect(html).not.toContain('<table');
  });

  it('shows no Approved stamp when nobody approved the report', () => {
    expect(render(emptyReport)).not.toContain('Approved<');
  });

  it('shows a dash for each field with no recorded value, and the values it does have', () => {
    const html = render(emptyReport);
    expect(html).toContain('Pump housing');
    expect(html.match(/>—</g)?.length).toBeGreaterThanOrEqual(9);
  });

  it('draws the table and the Approved stamp for a report with results and an approver', () => {
    const html = render({
      ...emptyReport,
      approved_by: 'S. Rao',
      inspection_details: [
        {
          s_no: 1,
          description: 'Bore',
          specification: '10 ±0.1',
          gt: 0.1,
          lt: -0.1,
          uom: 'mm',
          measurements: [10.02],
          remarks: 'OK',
        },
      ],
    });
    expect(html).toContain('<table');
    expect(html).toContain('Bore');
    expect(html).toContain('Approved<');
    expect(html).not.toContain('No inspection measurements yet');
  });

  it('says no general notes are recorded instead of printing sample ones, and shows no made-up section', () => {
    const html = render({ ...emptyReport, general_notes: [] });
    expect(html).toContain('No general notes recorded.');
    expect(html).not.toContain('A–A');
  });

  it('lists the notes a report does have', () => {
    const html = render(emptyReport);
    expect(html).toContain('Do not scale the drawing.');
    expect(html).not.toContain('No general notes recorded.');
  });
});
