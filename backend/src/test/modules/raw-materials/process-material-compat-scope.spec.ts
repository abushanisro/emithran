import {
  ownOrShared,
  ProcessMaterialCompatService,
} from '../../../modules/raw-materials/process-material-compat.service';

describe('ProcessMaterialCompatService scope', () => {
  it("limits the materials read to the shared rows and the caller's own organization", async () => {
    const seen: string[] = [];
    const chain: any = {
      select: () => chain,
      order: () => chain,
      range: () => chain,
      or: (f: string) => (seen.push(f), chain),
      then: (resolve: (r: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    const database = { getUserClient: () => ({ from: () => chain }) };
    const service = new ProcessMaterialCompatService(
      database as never,
      { warn: () => undefined } as never,
    );
    await service.rules({ organizationId: 'org-a', accessToken: 't' });
    expect(seen).toEqual([ownOrShared('org-a')]);
    expect(ownOrShared('org-a')).toBe('organization_id.is.null,organization_id.eq.org-a');
  });
});
