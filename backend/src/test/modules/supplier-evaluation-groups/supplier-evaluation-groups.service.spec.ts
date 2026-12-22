import { SupplierEvaluationGroupsService } from '../../../modules/supplier-evaluation-groups/supplier-evaluation-groups.service';
import { type DatabaseService } from '../../../common/database/database.service';
import { type Logger } from '../../../common/logger/logger.service';

function makeChain(result: { data: any; error: any }) {
  const chain: any = {};
  for (const m of ['select', 'eq', 'insert', 'single']) {
    chain[m] = jest.fn().mockReturnValue(chain);
  }
  chain.single = jest.fn().mockResolvedValue(result);
  chain.then = (resolve: any) => resolve(result);
  return chain;
}

describe('SupplierEvaluationGroupsService.create', () => {
  it('writes organization_id on the group, its bom_items, and its processes', async () => {
    const groupInsert = makeChain({ data: { id: 'group-1' }, error: null });
    const bomItemsInsert = makeChain({ data: null, error: null });
    const processesInsert = makeChain({ data: null, error: null });
    const rpcChain = makeChain({
      data: [
        {
          id: 'group-1',
          project_id: 'project-1',
          name: 'Test',
          bom_items: [],
          processes: [],
        },
      ],
      error: null,
    });

    const fromMock = jest.fn().mockImplementation((table: string) => {
      if (table === 'supplier_evaluation_groups') return groupInsert;
      if (table === 'supplier_evaluation_group_bom_items') return bomItemsInsert;
      if (table === 'supplier_evaluation_group_processes') return processesInsert;
      throw new Error(`unexpected table: ${table}`);
    });

    const databaseService = {
      getClient: jest
        .fn()
        .mockReturnValue({ from: fromMock, rpc: jest.fn().mockReturnValue(rpcChain) }),
    } as unknown as DatabaseService;

    const service = new SupplierEvaluationGroupsService(databaseService, {
      log: jest.fn(),
      error: jest.fn(),
    } as unknown as Logger);

    await service.create(
      'user-456',
      {
        projectId: 'project-1',
        name: 'Test',
        bomItems: [
          {
            id: 'item-1',
            name: 'Part A',
            partNumber: 'P-1',
            material: 'Steel',
            quantity: 1,
          },
        ],
        processes: [
          {
            id: 'proc-1',
            name: 'Machining',
            processGroup: 'CNC',
            type: 'manufacturing',
            isPredefined: false,
          },
        ],
      } as any,
      'token-abc',
      'org-789',
    );

    expect(groupInsert.insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-456', organization_id: 'org-789' }),
    );
    expect(bomItemsInsert.insert).toHaveBeenCalledWith([
      expect.objectContaining({ organization_id: 'org-789', bom_item_id: 'item-1' }),
    ]);
    expect(processesInsert.insert).toHaveBeenCalledWith([
      expect.objectContaining({ organization_id: 'org-789', process_id: 'proc-1' }),
    ]);
  });
});

describe('SupplierEvaluationGroupsService.findAll', () => {
  function setup(groups: any[], projects: any[]) {
    const groupsSelect = jest.fn();
    const groupsChain: any = {
      select: groupsSelect.mockImplementation(() => groupsChain),
      order: jest.fn().mockResolvedValue({ data: groups, error: null }),
    };
    const projectsIn = jest.fn().mockResolvedValue({ data: projects, error: null });
    const projectsChain: any = { select: jest.fn(() => projectsChain), in: projectsIn };
    const fromMock = jest.fn((table: string) => {
      if (table === 'supplier_evaluation_groups') return groupsChain;
      if (table === 'projects') return projectsChain;
      throw new Error(`unexpected table: ${table}`);
    });
    const databaseService = {
      getClient: jest.fn().mockReturnValue({ from: fromMock }),
    } as unknown as DatabaseService;
    const service = new SupplierEvaluationGroupsService(databaseService, {
      log: jest.fn(),
      error: jest.fn(),
    } as unknown as Logger);
    return { service, groupsSelect, projectsIn };
  }

  const group = (id: string, projectId: string, bom: number, proc: number) => ({
    id,
    project_id: projectId,
    name: `G ${id}`,
    status: 'draft',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    supplier_evaluation_group_bom_items: [{ count: bom }],
    supplier_evaluation_group_processes: [{ count: proc }],
  });

  it('does not embed projects, which has no relationship PostgREST can follow', async () => {
    const { service, groupsSelect } = setup([], []);
    await service.findAll('u1', 'token');
    expect(groupsSelect.mock.calls[0][0]).not.toMatch(/projects\s*!?\w*\s*\(/);
  });

  it('names each group by its project and reports the real child counts', async () => {
    const { service, projectsIn } = setup(
      [group('g1', 'p1', 3, 2), group('g2', 'p2', 0, 5), group('g3', 'p1', 1, 0)],
      [
        { id: 'p1', name: 'Pump' },
        { id: 'p2', name: 'Valve' },
      ],
    );
    const result = await service.findAll('u1', 'token');
    expect(projectsIn).toHaveBeenCalledWith('id', ['p1', 'p2']);
    expect(
      result.map((r) => [r.id, r.projectName, r.bomItemsCount, r.processesCount]),
    ).toEqual([
      ['g1', 'Pump', 3, 2],
      ['g2', 'Valve', 0, 5],
      ['g3', 'Pump', 1, 0],
    ]);
  });

  it('leaves out a group whose project cannot be read, as the inner join did', async () => {
    const { service } = setup(
      [group('g1', 'p1', 0, 0), group('g2', 'gone', 0, 0)],
      [{ id: 'p1', name: 'Pump' }],
    );
    const result = await service.findAll('u1', 'token');
    expect(result.map((r) => r.id)).toEqual(['g1']);
  });

  it('skips the project lookup when there are no groups', async () => {
    const { service, projectsIn } = setup([], []);
    await expect(service.findAll('u1', 'token')).resolves.toEqual([]);
    expect(projectsIn).not.toHaveBeenCalled();
  });
});
