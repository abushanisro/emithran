import { ServiceUnavailableException } from '@nestjs/common';

import { runWithRequestAuth } from '../request-context/request-auth-context';
import { AuditService } from './audit.service';

function setup(
  rpcError: { message: string } | null = null,
  selectRow: unknown = { organization_id: 'org-7', name: 'Bracket' },
  administered: string[] = [],
) {
  const rpc = jest.fn(async (..._args: unknown[]) => ({ data: 1, error: rpcError }));
  const memberships: any = {
    eq: () => memberships,
    in: async () => ({
      data: administered.map((organization_id) => ({ organization_id })),
      error: null,
    }),
  };
  const client = {
    rpc,
    from: (table: string) => ({
      select: () =>
        table === 'organization_members'
          ? memberships
          : {
              eq: () => ({ maybeSingle: async () => ({ data: selectRow, error: null }) }),
            },
    }),
  };
  return {
    service: new AuditService({
      getPrivilegedClient: () => client,
      getUserClient: () => client,
    } as never),
    rpc,
  };
}
const asUser = <T>(fn: () => T) =>
  runWithRequestAuth(
    {
      accessToken: 't',
      userId: 'user-1',
      organizationId: 'org-1',
      ip: '203.0.113.9',
      requestId: 'req-1',
    },
    fn,
  );

const asUserWithoutOrganization = <T>(fn: () => T) =>
  runWithRequestAuth(
    { accessToken: 't', userId: 'user-1', ip: '203.0.113.9', requestId: 'req-1' },
    fn,
  );

describe('AuditService', () => {
  it("writes through record_audit_event with the request's actor, organization, address and request id", async () => {
    const { service, rpc } = setup();
    await asUser(() =>
      service.record({
        action: 'bom.deleted',
        targetType: 'bom',
        targetId: 'b-1',
        meta: { name: 'Main' },
      }),
    );
    expect(rpc).toHaveBeenCalledWith(
      'record_audit_event',
      expect.objectContaining({
        p_org: 'org-1',
        p_actor: 'user-1',
        p_actor_kind: 'user',
        p_action: 'bom.deleted',
        p_ip: '203.0.113.9',
        p_request_id: 'req-1',
        p_meta: { name: 'Main' },
      }),
    );
  });

  it('record() fails the request when the audit write fails', async () => {
    const { service } = setup({ message: 'db down' });
    await expect(
      asUser(() => service.record({ action: 'bom.deleted' })),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('recordBestEffort() never throws, whatever goes wrong', async () => {
    await expect(
      setup({ message: 'db down' }).service.recordBestEffort({
        action: 'upload.created',
      }),
    ).resolves.toBeUndefined();
    await expect(
      setup().service.recordBestEffort({ action: 'nope.nope' as never }),
    ).resolves.toBeUndefined();
  });

  describe('audited()', () => {
    it('records a success after it happened, and returns the result', async () => {
      const { service, rpc } = setup();
      const result = await asUser(() =>
        service.audited(
          { action: 'cost.applied', targetId: 'i-1' },
          async () => 'applied',
        ),
      );
      expect(result).toBe('applied');
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc.mock.calls[0]).toEqual([
        'record_audit_event',
        expect.objectContaining({ p_outcome: 'ok' }),
      ]);
    });

    it('records a failure as an error and rethrows the original error, not an audit one', async () => {
      const { service, rpc } = setup();
      const boom = new Error('delete refused');
      await expect(
        asUser(() =>
          service.audited({ action: 'bom_item.deleted' }, async () => {
            throw boom;
          }),
        ),
      ).rejects.toBe(boom);
      expect(rpc.mock.calls[0]).toEqual([
        'record_audit_event',
        expect.objectContaining({ p_outcome: 'error' }),
      ]);
    });

    it('fails the request when a successful action cannot be recorded', async () => {
      const { service } = setup({ message: 'db down' });
      await expect(
        asUser(() => service.audited({ action: 'bom.deleted' }, async () => 'deleted')),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it("does not let a failing audit write hide the action's own error", async () => {
      const { service } = setup({ message: 'db down' });
      const boom = new Error('delete refused');
      await expect(
        asUser(() =>
          service.audited({ action: 'bom.deleted' }, async () => {
            throw boom;
          }),
        ),
      ).rejects.toBe(boom);
    });
  });

  it('records a repeated denial once a minute per actor and reason, not once per request', async () => {
    const { service, rpc } = setup();
    for (let i = 0; i < 20; i++)
      await service.recordDenied('no_membership', 'user-1', {});
    await service.recordDenied('other_reason', 'user-1', {});
    await service.recordDenied('no_membership', 'user-2', {});
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls[0]).toEqual([
      'record_audit_event',
      expect.objectContaining({
        p_action: 'auth.forbidden',
        p_outcome: 'denied',
        p_meta: { reason: 'no_membership' },
      }),
    ]);
  });

  it("keys a denial by organization, so one organization's denial does not hide another's", async () => {
    const { service, rpc } = setup();
    await service.recordDenied('not_a_member', 'user-1', { organizationId: 'org-a' });
    await service.recordDenied('not_a_member', 'user-1', { organizationId: 'org-b' });
    await service.recordDenied('not_a_member', 'user-1', { organizationId: 'org-a' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('marks a denial only after it was written: a failed write is tried again by the next request', async () => {
    const { service, rpc } = setup({ message: 'db down' });
    await service.recordDenied('no_membership', 'user-1', {});
    await service.recordDenied('no_membership', 'user-1', {});
    expect(rpc).toHaveBeenCalledTimes(2);
    rpc.mockResolvedValue({ data: 1, error: null as never });
    await service.recordDenied('no_membership', 'user-1', {});
    await service.recordDenied('no_membership', 'user-1', {});
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it('records a bulk purge in the organizations the caller administers when the route resolved none', async () => {
    const { service, rpc } = setup(null, undefined, ['org-a', 'org-b']);
    await asUserWithoutOrganization(() =>
      service.purged('mhr', async () => ({ deleted: 4 })),
    );
    expect(rpc.mock.calls.map((c: any[]) => c[1].p_org)).toEqual(['org-a', 'org-b']);
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_action: 'reference_data.purged',
      p_outcome: 'ok',
      p_meta: { dataset: 'mhr', deleted: 4 },
    });
  });

  it("records a bulk purge in the request's organization when there is one, and without one when the caller administers none", async () => {
    const withOrg = setup(null, undefined, ['org-a']);
    await asUser(() => withOrg.service.purged('mhr', async () => ({ deleted: 1 })));
    expect(withOrg.rpc.mock.calls.map((c: any[]) => c[1].p_org)).toEqual(['org-1']);
    const none = setup();
    await asUserWithoutOrganization(() =>
      none.service.purged('mhr', async () => ({ deleted: 1 })),
    );
    expect(none.rpc.mock.calls.map((c: any[]) => c[1].p_org)).toEqual([null]);
  });

  it('describes a row (its organization and name), and is empty rather than throwing when it cannot', async () => {
    expect(await setup().service.describe('bom_items', 'i-1')).toEqual({
      organizationId: 'org-7',
      name: 'Bracket',
    });
    expect(await setup(null, null).service.describe('boms', 'b-1')).toEqual({});
    expect(
      await setup(null, { organization_id: null, name: null }).service.describe(
        'boms',
        'b-1',
      ),
    ).toEqual({});
  });
});
