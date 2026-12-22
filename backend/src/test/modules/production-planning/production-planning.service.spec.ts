import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ProductionPlanningService } from '../../../modules/production-planning/production-planning.service';
import { fakeClient, type Call, type Result } from '../../support/fake-db-client';

jest.mock('@/common/database/database.service', () => ({ DatabaseService: class {} }), {
  virtual: true,
});
jest.mock(
  '@/common/validators/uuid.validator',
  () => jest.requireActual('../../../common/validators/uuid.validator'),
  { virtual: true },
);
jest.mock(
  '@/common/decorators/validate-input.decorator',
  () => jest.requireActual('../../../common/decorators/validate-input.decorator'),
  { virtual: true },
);

const OWNER = 'owner-1';
const service = (client: unknown) =>
  new ProductionPlanningService({ getUserClient: () => client } as any);

const ownedProcess = (call: Call): Result => {
  if (call.table === 'production_processes' && call.op === 'select')
    return { data: { id: 'proc-1', production_lot_id: 'lot-1' }, error: null };
  if (call.table === 'production_lots' && call.op === 'select') {
    const owner = call.filters.find(([column]) => column === 'boms.user_id')?.[1];
    return { data: owner === OWNER ? { id: 'lot-1' } : null, error: null };
  }
  return { data: null, error: null };
};

describe('ProductionPlanningService process ownership', () => {
  const subtask = {
    productionProcessId: 'proc-1',
    taskName: 'Deburr',
    taskSequence: 1,
  } as any;
  const writes = (calls: Call[]) =>
    calls.filter((c) => c.op === 'insert' || c.op === 'update' || c.op === 'delete');

  it('refuses another user and changes nothing', async () => {
    const { client, calls } = fakeClient(ownedProcess);
    await expect(
      service(client).createProcessSubtask(subtask, 'someone-else'),
    ).rejects.toThrow(NotFoundException);
    expect(writes(calls)).toEqual([]);
  });

  it('fails closed without a user', async () => {
    const { client, calls } = fakeClient(ownedProcess);
    await expect(service(client).createProcessSubtask(subtask, '')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(writes(calls)).toEqual([]);
  });

  it('refuses a process whose lot has no BOM owned by the user', async () => {
    const { client } = fakeClient((call) =>
      call.table === 'production_lots' ? { data: null, error: null } : ownedProcess(call),
    );
    await expect(service(client).createProcessSubtask(subtask, OWNER)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('surfaces a failed ownership query instead of allowing the change', async () => {
    const { client, calls } = fakeClient((call) =>
      call.table === 'production_lots'
        ? { data: null, error: { message: 'boom' } }
        : ownedProcess(call),
    );
    await expect(service(client).createProcessSubtask(subtask, OWNER)).rejects.toThrow(
      InternalServerErrorException,
    );
    expect(writes(calls)).toEqual([]);
  });
});

describe('ProductionPlanningService.createProductionLot', () => {
  const dto = {
    bomId: 'bom-1',
    lotNumber: 'L1',
    productionQuantity: 1,
    plannedStartDate: '2026-01-01',
    plannedEndDate: '2026-02-01',
    selectedBomItemIds: ['item-1'],
  } as any;

  it('removes the lot and fails when the selected BOM items cannot be stored (missing table)', async () => {
    const { client, calls } = fakeClient(
      (call) => {
        if (call.table === 'boms')
          return { data: { id: 'bom-1', user_id: OWNER }, error: null };
        if (call.table === 'production_lots' && call.op === 'select')
          return { data: null, error: null };
        if (call.table === 'production_lots' && call.op === 'insert')
          return { data: { id: 'lot-1' }, error: null };
        if (call.table === 'production_lot_bom_items') {
          return {
            data: null,
            error: {
              message:
                "Could not find the table 'public.production_lot_bom_items' in the schema cache",
            },
          };
        }
        return { data: null, error: null };
      },
      () => ({ data: 0, error: null }),
    );
    await expect(service(client).createProductionLot(dto, OWNER)).rejects.toThrow(
      InternalServerErrorException,
    );
    expect(
      calls.some(
        (c) =>
          c.table === 'production_lots' &&
          c.op === 'delete' &&
          c.filters[0][1] === 'lot-1',
      ),
    ).toBe(true);
    expect(calls.some((c) => c.table === 'production_processes')).toBe(false);
  });
});

describe('ProductionPlanningService.createProcessSubtask', () => {
  const dto = {
    productionProcessId: 'proc-1',
    taskName: 'Cut blanks',
    taskSequence: 1,
    bomParts: [
      { bom_item_id: 'item-1', required_quantity: 3, unit: 'pcs' },
      { bom_item_id: 'item-2', required_quantity: 0, unit: 'pcs' },
    ],
  } as any;
  const withSubtask =
    (requirements: Result) =>
    (call: Call): Result => {
      if (call.table === 'process_subtasks' && call.op === 'insert')
        return { data: { id: 'sub-1' }, error: null };
      if (call.table === 'subtask_bom_requirements') return requirements;
      return ownedProcess(call);
    };

  it('saves the BOM items the subtask needs, in the name of the user who created it', async () => {
    const { client, calls } = fakeClient(withSubtask({ data: null, error: null }));
    await expect(service(client).createProcessSubtask(dto, OWNER)).resolves.toEqual({
      id: 'sub-1',
    });
    const saved = calls.find(
      (c) => c.table === 'subtask_bom_requirements' && c.op === 'insert',
    );
    expect(saved?.payload).toEqual([
      {
        subtask_id: 'sub-1',
        bom_item_id: 'item-1',
        required_quantity: 3,
        unit: 'pcs',
        requirement_status: 'PENDING',
        created_by: OWNER,
      },
    ]);
    expect(calls.some((c) => c.table === 'process_subtasks' && c.op === 'delete')).toBe(
      false,
    );
  });

  it('removes the subtask and fails when its requirements cannot be stored, instead of keeping a subtask without them', async () => {
    const refused = {
      data: null,
      error: {
        message:
          'new row violates row-level security policy for table "subtask_bom_requirements"',
      },
    };
    const { client, calls } = fakeClient(withSubtask(refused));
    await expect(service(client).createProcessSubtask(dto, OWNER)).rejects.toThrow(
      BadRequestException,
    );
    expect(
      calls.some(
        (c) =>
          c.table === 'process_subtasks' &&
          c.op === 'delete' &&
          c.filters[0][1] === 'sub-1',
      ),
    ).toBe(true);
  });
});
