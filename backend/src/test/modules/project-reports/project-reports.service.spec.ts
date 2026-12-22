import { ProjectReportsService } from '../../../modules/project-reports/project-reports.service';

import type { DatabaseService } from '../../../common/database/database.service';
import type {
  CreateBalloonDiagramDto,
  DiagramAnnotationDto,
} from '../../../modules/project-reports/dto/project-reports.dto';

type FakeClient = Record<string, unknown>;

function fakeClient(): FakeClient {
  const result = { data: null, error: null };
  const builder: FakeClient = new Proxy(
    {},
    {
      get: (_t, prop): unknown => {
        if (prop === 'then') return (resolve: (v: unknown) => unknown) => resolve(result);
        return () => builder;
      },
    },
  );
  return builder;
}

const USER_ID = '11111111-1111-1111-1111-111111111111';
const ID = '22222222-2222-2222-2222-222222222222';
const createDto = { project_id: ID, name: 'd' } as unknown as CreateBalloonDiagramDto;
const annotation = {} as unknown as DiagramAnnotationDto;

describe('ProjectReportsService database client', () => {
  const calls: [string, (s: ProjectReportsService) => Promise<unknown>][] = [
    ['createBalloonDiagram', (s) => s.createBalloonDiagram(createDto, USER_ID)],
    ['getBalloonDiagrams', (s) => s.getBalloonDiagrams(ID, USER_ID)],
    ['addAnnotation', (s) => s.addAnnotation(ID, annotation, USER_ID)],
    ['updateAnnotation', (s) => s.updateAnnotation(ID, ID, annotation, USER_ID)],
    ['deleteAnnotation', (s) => s.deleteAnnotation(ID, ID, USER_ID)],
    ['generateInspectionReport', (s) => s.generateInspectionReport(ID, USER_ID)],
    ['generateCompleteReport', (s) => s.generateCompleteReport(ID, USER_ID)],
  ];

  it.each(calls)(
    '%s uses the request-scoped client, never the user id as a token',
    async (_name, call) => {
      const db = {
        getClient: jest.fn((): FakeClient => fakeClient()),
        getUserClient: jest.fn((): FakeClient => fakeClient()),
      };
      const service = new ProjectReportsService(db as unknown as DatabaseService);

      await call(service).catch(() => undefined);

      expect(db.getUserClient).toHaveBeenCalled();
      expect(db.getClient).not.toHaveBeenCalled();
    },
  );
});

describe('ProjectReportsService.generateInspectionReport', () => {
  function clientWith(
    results: Record<string, { data: unknown; error: null }>,
  ): FakeClient {
    return {
      from: (table: string): FakeClient => {
        const result = results[table] ?? { data: null, error: null };
        const builder: FakeClient = new Proxy(
          {},
          {
            get: (_t, prop): unknown => {
              if (prop === 'then')
                return (resolve: (v: unknown) => unknown) => resolve(result);
              return () => builder;
            },
          },
        );
        return builder;
      },
    };
  }

  function serviceWith(inspections: unknown[]): ProjectReportsService {
    const client = clientWith({
      projects: { data: { id: ID, name: 'Pump housing' }, error: null },
      quality_inspections: { data: inspections, error: null },
      balloon_diagrams: { data: [], error: null },
    });
    const db = { getUserClient: (): FakeClient => client };
    return new ProjectReportsService(db as unknown as DatabaseService);
  }

  it('invents no readings, people or part details when no inspection is completed', async () => {
    const report = await serviceWith([]).generateInspectionReport(ID, USER_ID);

    expect(report.inspection_details).toEqual([]);
    expect(report.general_notes).toEqual([]);
    expect(report.inspected_by).toBe('');
    expect(report.approved_by).toBe('');
    expect(report.part_name).toBe('Pump housing');
    for (const field of [
      'company_name',
      'part_number',
      'drawing_no',
      'revision',
      'material',
      'surface_treatment',
      'raw_material',
    ] as const) {
      expect(report[field]).toBe('');
    }
  });

  it('reports the recorded results and who inspected and approved the latest inspection', async () => {
    const report = await serviceWith([
      {
        inspector: 'Old inspector',
        approved_by_name: 'Old approver',
        actual_end_date: '2026-11-01T10:00:00Z',
        quality_inspection_results: [{ description: 'Bore', result: 'pass' }],
      },
      {
        inspector: 'R. Iyer',
        approved_by_name: 'S. Rao',
        actual_end_date: '2026-12-02T10:00:00Z',
        quality_inspection_results: [
          { description: 'Flatness', result: 'fail', notes: 'Rework' },
        ],
      },
    ]).generateInspectionReport(ID, USER_ID);

    expect(report.inspected_by).toBe('R. Iyer');
    expect(report.approved_by).toBe('S. Rao');
    expect(report.inspection_date).toBe(
      new Date('2026-12-02T10:00:00Z').toLocaleDateString('en-GB'),
    );
    expect(
      report.inspection_details.map((d) => [
        d.description,
        d.measurements,
        d.specification,
        d.remarks,
      ]),
    ).toEqual([
      ['Bore', [], '', 'OK'],
      ['Flatness', [], '', 'Rework'],
    ]);
  });

  it('prints no sample notes or section view on the complete report', async () => {
    const complete = (await serviceWith([]).generateCompleteReport(ID, USER_ID)) as {
      balloon_drawing: { general_notes: string[]; section: string };
    };
    expect(complete.balloon_drawing.general_notes).toEqual([]);
    expect(complete.balloon_drawing.section).toBe('');
  });
});

describe('ProjectReportsService project scoping', () => {
  function foreignCaller() {
    const writes: string[] = [];
    const from = (table: string): FakeClient => {
      const b: FakeClient = new Proxy(
        {},
        {
          get: (_t, prop): unknown => {
            if (prop === 'then')
              return (resolve: (v: unknown) => unknown) =>
                resolve({ data: null, error: null });
            if (prop === 'insert' || prop === 'update' || prop === 'delete')
              return () => {
                writes.push(`${table}.${String(prop)}`);
                return b;
              };
            return () => b;
          },
        },
      );
      return b;
    };
    const service = new ProjectReportsService({
      getUserClient: () => ({ from }),
    } as unknown as DatabaseService);
    return { service, writes };
  }

  it('answers not found and writes nothing for a project or diagram the caller cannot open', async () => {
    const { service, writes } = foreignCaller();
    await expect(service.createBalloonDiagram(createDto, USER_ID)).rejects.toThrow(
      'Project not found',
    );
    await expect(service.getBalloonDiagrams(ID, USER_ID)).rejects.toThrow(
      'Project not found',
    );
    await expect(service.addAnnotation(ID, annotation, USER_ID)).rejects.toThrow(
      'Balloon diagram not found',
    );
    await expect(service.updateAnnotation(ID, ID, annotation, USER_ID)).rejects.toThrow(
      'Balloon diagram not found',
    );
    await expect(service.deleteAnnotation(ID, ID, USER_ID)).rejects.toThrow(
      'Balloon diagram not found',
    );
    expect(writes).toEqual([]);
  });
});
