import { VendorsService } from '../../../modules/vendors/vendors.service';
import { fakeClient } from '../../support/fake-db-client';

const DB_WORDS =
  'null value in column "supplier_code" of relation "vendors" violates not-null constraint';

function importing(
  handler: Parameters<typeof fakeClient>[0],
  csv = 'S.No,Supplier Name\n1,Acme Castings\n',
) {
  const warnings: string[] = [];
  const logger = {
    log: () => undefined,
    warn: (m: string) => {
      warnings.push(m);
    },
    error: () => undefined,
  };
  const db = fakeClient(handler);
  const service = new (VendorsService as any)(
    { getClient: () => db.client },
    logger,
  ) as VendorsService;
  const file = {
    originalname: 'v.csv',
    mimetype: 'text/csv',
    buffer: Buffer.from(csv),
  } as Express.Multer.File;
  return {
    run: () => service.importFromCsv(file, 'u', 't', 'org-1'),
    warnings,
    calls: db.calls,
  };
}

describe('vendor import row errors', () => {
  it('a save the database refuses is reported in plain words; its words go to the log', async () => {
    const { run, warnings } = importing((call) =>
      call.op === 'insert'
        ? { data: null, error: { message: DB_WORDS } }
        : { data: null, error: null },
    );
    const result = await run();
    expect(result.failed).toBe(1);
    expect(result.errors).toEqual([
      {
        row: 2,
        name: 'Acme Castings',
        error: 'Could not save "Acme Castings" just now.',
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/supplier_code|relation|constraint/);
    expect(warnings.join('\n')).toContain('supplier_code');
  });

  it('a duplicate check that fails is reported in plain words too', async () => {
    const { run, warnings } = importing(() => ({
      data: null,
      error: { code: '42501', message: 'permission denied for table vendors' },
    }));
    const result = await run();
    expect(result.errors).toEqual([
      {
        row: 2,
        name: 'Acme Castings',
        error: 'Could not check for an existing vendor just now.',
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/permission denied/);
    expect(warnings.join('\n')).toContain('permission denied for table vendors');
  });

  it('a duplicate name is still named as one', async () => {
    const { run } = importing((call) =>
      call.op === 'insert'
        ? {
            data: null,
            error: {
              message:
                'duplicate key value violates unique constraint "vendors_name_key"',
            },
          }
        : { data: null, error: null },
    );
    expect((await run()).errors).toEqual([
      { row: 2, name: 'Acme Castings', error: 'Vendor "Acme Castings" already exists.' },
    ]);
  });

  describe('a row with contacts is saved whole or not at all', () => {
    const cells = Array.from({ length: 35 }, () => '');
    Object.assign(cells, {
      0: '1',
      1: 'Acme Castings',
      27: 'Asha Rao',
      29: 'asha@example.test',
      31: 'Ravi Iyer',
    });
    const CSV = `S.No,Supplier Name\n${cells.join(',')}\n`;
    const db =
      (contacts: unknown, undo: unknown = null) =>
      (call: { table: string; op: string }) => {
        if (call.table === 'vendors' && call.op === 'insert')
          return { data: { id: 'v1', name: 'Acme Castings' }, error: null };
        if (call.table === 'vendor_contacts') return { data: null, error: contacts };
        if (call.table === 'vendors' && call.op === 'delete')
          return { data: null, error: undo };
        return { data: null, error: null };
      };

    it('both contacts go in one statement with the vendor saved', async () => {
      const { run, calls } = importing(db(null), CSV);
      const result = await run();
      expect(result).toMatchObject({ created: 1, failed: 0, errors: [] });
      const inserts = calls.filter((c) => c.table === 'vendor_contacts');
      expect(inserts).toHaveLength(1);
      expect(inserts[0].payload).toEqual([
        expect.objectContaining({
          vendor_id: 'v1',
          organization_id: 'org-1',
          name: 'Asha Rao',
          email: 'asha@example.test',
          is_primary: true,
        }),
        expect.objectContaining({
          vendor_id: 'v1',
          name: 'Ravi Iyer',
          is_primary: false,
        }),
      ]);
    });

    it('contacts the database refuses take the vendor out again: the row failed, in plain words', async () => {
      const { run, calls, warnings } = importing(
        db({
          message:
            'new row violates row-level security policy for table "vendor_contacts"',
        }),
        CSV,
      );
      const result = await run();
      expect(result).toMatchObject({ created: 0, failed: 1 });
      expect(result.errors).toEqual([
        {
          row: 2,
          name: 'Acme Castings',
          error:
            'The contacts of "Acme Castings" could not be saved just now, so the vendor was not added.',
        },
      ]);
      expect(
        calls.find((c) => c.table === 'vendors' && c.op === 'delete')?.filters,
      ).toEqual([['id', 'v1']]);
      expect(warnings.join('\n')).toContain('vendor_contacts');
    });

    it('if the vendor cannot be taken out either, the row says it was added without its contacts', async () => {
      const { run } = importing(db({ message: 'x' }, { message: 'y' }), CSV);
      const result = await run();
      expect(result).toMatchObject({ created: 1, failed: 0 });
      expect(result.errors).toEqual([
        {
          row: 2,
          name: 'Acme Castings',
          error:
            '"Acme Castings" was added, but its contacts could not be saved: add them on the vendor\'s page.',
        },
      ]);
    });
  });
});
