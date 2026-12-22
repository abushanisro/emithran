import axios from 'axios';

import { PriceIndexReader } from './price-index-reader';

jest.mock('axios');

describe('PriceIndexReader', () => {
  it('reads the BLS answer with a size cap and without following redirects', async () => {
    const post = jest
      .mocked(axios.post)
      .mockResolvedValue({ data: { Results: { series: [] } } });
    await new PriceIndexReader().read('bls_ppi', ['WPU101']).catch(() => undefined);
    const options = post.mock.calls[0][2] as {
      maxContentLength?: number;
      maxRedirects?: number;
    };
    expect(options.maxContentLength).toBeGreaterThan(0);
    expect(options.maxRedirects).toBe(0);
  });
});
