import { MAX_TOTAL_ATTACHMENT_BYTES, RfqEmailService } from './rfq-email.service';

describe('RfqEmailService attachments', () => {
  it('stops adding files once their total passes the limit', async () => {
    const big = Buffer.alloc(14 * 1024 * 1024);
    const fileAccess = { canRead: jest.fn().mockResolvedValue(true) };
    const objects = { get: jest.fn().mockResolvedValue(big) };
    const service = new RfqEmailService(
      {} as never,
      fileAccess as never,
      objects as never,
    );
    const items = [1, 2, 3].map((n) => ({
      id: `i${n}`,
      name: `n${n}`,
      partNumber: `p${n}`,
      file2dPath: `a/${n}.pdf`,
      file3dPath: null,
    }));
    const attachments = await (
      service as unknown as {
        prepareFileAttachments: (i: unknown[]) => Promise<unknown[]>;
      }
    ).prepareFileAttachments(items);
    expect(attachments).toHaveLength(1);
    expect(MAX_TOTAL_ATTACHMENT_BYTES).toBeLessThan(2 * big.length);
  });
});
