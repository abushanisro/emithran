import { RfqService } from '../../../modules/rfq/rfq.service';
import { type DatabaseService } from '../../../common/database/database.service';
import { type RfqEmailService } from '../../../modules/rfq/services/rfq-email.service';
import { type RfqTrackingService } from '../../../modules/rfq/services/rfq-tracking.service';

function makeChain(result: { data: any; error: any; count?: number }) {
  const chain: any = {};
  const methods = ['select', 'eq', 'is', 'in', 'like', 'insert', 'update', 'order'];
  for (const m of methods) chain[m] = jest.fn().mockReturnValue(chain);
  chain.single = jest.fn().mockResolvedValue(result);
  chain.then = (resolve: any) => resolve(result);
  return chain;
}

describe('RfqService.create', () => {
  it('uses the RLS-scoped client (not the admin client) and writes organization_id', async () => {
    const rfqInsertChain = makeChain({
      data: { id: 'rfq-1', user_id: 'user-456', bom_item_ids: [], vendor_ids: [] },
      error: null,
    });
    const bomItemsChain = makeChain({ data: null, error: null, count: 1 });
    const vendorsChain = makeChain({ data: null, error: null, count: 1 });
    const rfqNumberChain = makeChain({ data: null, error: null, count: 0 });

    const rlsFromMock = jest.fn().mockImplementation((table: string) => {
      if (table === 'rfq_records') return rfqInsertChain;
      if (table === 'bom_items') return bomItemsChain;
      if (table === 'vendors') return vendorsChain;
      throw new Error(`unexpected table on RLS client: ${table}`);
    });
    const adminFromMock = jest.fn().mockReturnValue(rfqNumberChain);

    const databaseService = {
      getUserClient: jest.fn().mockReturnValue({ from: rlsFromMock }),
      getPrivilegedClient: jest.fn().mockReturnValue({ from: adminFromMock }),
    } as unknown as DatabaseService;

    const service = new RfqService(
      databaseService,
      {} as unknown as RfqEmailService,
      {} as unknown as RfqTrackingService,
    );

    await service.create(
      'user-456',
      { rfqName: 'Test RFQ', bomItemIds: ['item-1'], vendorIds: ['vendor-1'] } as any,
      'token-abc',
      'org-789',
    );

    expect(databaseService.getUserClient).toHaveBeenCalledWith('token-abc');
    expect(rfqInsertChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-456', organization_id: 'org-789' }),
    );
    expect(databaseService.getPrivilegedClient).not.toHaveBeenCalled();
    expect(adminFromMock).not.toHaveBeenCalled();
    expect(rfqInsertChain.eq).toHaveBeenCalledWith('organization_id', 'org-789');
    expect(rfqInsertChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ rfq_number: expect.stringMatching(/^RFQ-\d{6}-\d{3}$/) }),
    );
  });
});

describe('RfqService.findOne', () => {
  it('scopes the read through the RLS client without a manual user_id filter', async () => {
    const chain = makeChain({ data: { id: 'rfq-1', user_id: 'user-456' }, error: null });
    const fromMock = jest.fn().mockReturnValue(chain);
    const databaseService = {
      getUserClient: jest.fn().mockReturnValue({ from: fromMock }),
    } as unknown as DatabaseService;

    const service = new RfqService(
      databaseService,
      {} as unknown as RfqEmailService,
      {} as unknown as RfqTrackingService,
    );

    await service.findOne('rfq-1', 'user-456', 'token-abc');

    expect(databaseService.getUserClient).toHaveBeenCalledWith('token-abc');
    expect(chain.eq).not.toHaveBeenCalledWith('user_id', expect.anything());
  });
});

describe('RfqService.sendRfq email quota (migration 1262)', () => {
  const rfq = {
    id: 'rfq-1',
    status: 'draft',
    projectId: 'p1',
    rfqNumber: 'RFQ-1',
    vendorIds: ['v1', 'v2', 'v3'],
    bomItemIds: ['b1'],
    quoteDeadline: new Date(Date.now() + 86_400_000).toISOString(),
  };

  function setup(reserveResult: { data: any; error: any }) {
    const rpc = jest.fn().mockImplementation((name: string) => {
      if (name === 'reserve_rfq_emails') return Promise.resolve(reserveResult);
      return Promise.resolve({ data: null, error: null });
    });
    const databaseService = {
      getUserClient: jest.fn().mockReturnValue({ rpc }),
    } as unknown as DatabaseService;
    const emails = { sendRfqEmails: jest.fn().mockResolvedValue(undefined) };
    const service = new RfqService(
      databaseService,
      emails as unknown as RfqEmailService,
      {} as unknown as RfqTrackingService,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue(rfq as any);
    return { service, rpc, emails };
  }

  afterEach(() => {
    delete process.env.RFQ_EMAILS_PER_ORG_PER_DAY;
  });

  it('refuses with 429 over the limit, before the RFQ is marked sent and before any mail', async () => {
    const { service, rpc, emails } = setup({ data: false, error: null });
    await expect(service.sendRfq('rfq-1', 'u1', 'tok', 'org-1')).rejects.toMatchObject({
      status: 429,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('reserve_rfq_emails', {
      p_organization_id: 'org-1',
      p_count: 3,
      p_limit: 200,
    });
    expect(emails.sendRfqEmails).not.toHaveBeenCalled();
  });

  it('reserves one email per vendor with the configured limit, then sends', async () => {
    process.env.RFQ_EMAILS_PER_ORG_PER_DAY = '25';
    const { service, rpc, emails } = setup({ data: true, error: null });
    await service.sendRfq('rfq-1', 'u1', undefined, 'org-1');
    expect(rpc).toHaveBeenNthCalledWith(1, 'reserve_rfq_emails', {
      p_organization_id: 'org-1',
      p_count: 3,
      p_limit: 25,
    });
    expect(rpc).toHaveBeenNthCalledWith(2, 'send_rfq', {
      p_rfq_id: 'rfq-1',
      p_user_id: 'u1',
    });
    expect(emails.sendRfqEmails).toHaveBeenCalledTimes(1);
  });

  it('falls back to the default for a bad setting', async () => {
    process.env.RFQ_EMAILS_PER_ORG_PER_DAY = 'abc';
    const { service, rpc } = setup({ data: false, error: null });
    await expect(service.sendRfq('rfq-1', 'u1', 'tok', 'org-1')).rejects.toMatchObject({
      status: 429,
    });
    expect(rpc).toHaveBeenCalledWith(
      'reserve_rfq_emails',
      expect.objectContaining({ p_limit: 200 }),
    );
  });

  it('fails closed when the count cannot be read, and without an organization', async () => {
    const failing = setup({ data: null, error: { message: 'down' } });
    await expect(
      failing.service.sendRfq('rfq-1', 'u1', 'tok', 'org-1'),
    ).rejects.toMatchObject({ status: 500 });
    expect(failing.emails.sendRfqEmails).not.toHaveBeenCalled();
    const none = setup({ data: true, error: null });
    await expect(
      none.service.sendRfq('rfq-1', 'u1', 'tok', undefined),
    ).rejects.toMatchObject({ status: 400 });
    expect(none.rpc).not.toHaveBeenCalled();
  });

  it('gives the reservation back when the RFQ could not be marked sent', async () => {
    const { service, rpc } = setup({ data: true, error: null });
    rpc.mockImplementation((name: string) =>
      Promise.resolve(
        name === 'reserve_rfq_emails'
          ? { data: true, error: null }
          : name === 'send_rfq'
            ? { data: null, error: { message: 'boom' } }
            : { data: null, error: null },
      ),
    );
    await expect(service.sendRfq('rfq-1', 'u1', 'tok', 'org-1')).rejects.toMatchObject({
      status: 500,
    });
    expect(rpc).toHaveBeenCalledWith('release_rfq_emails', {
      p_organization_id: 'org-1',
      p_count: 3,
    });
  });
});
