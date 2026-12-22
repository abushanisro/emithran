import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api/client';
import { serverFieldError } from '@/lib/api/field-errors';
import { fromProblemDetails } from '@/lib/api/problem-details';

const RULE =
  'Project name can only contain letters, numbers, spaces, hyphens, dashes, underscores, periods, and common punctuation';

function refusalFromServer(): ApiError {
  const { error } = fromProblemDetails({
    status: 400,
    detail: RULE,
    code: 'BAD_REQUEST',
    errors: { name: [RULE] },
  });
  return new ApiError(error.message, 400, error.code, error.details);
}

describe('serverFieldError', () => {
  it("gives the server's rule for the field it refused", () => {
    expect(serverFieldError(refusalFromServer(), 'name')).toBe(RULE);
  });

  it('gives nothing for a field that broke no rule', () => {
    expect(serverFieldError(refusalFromServer(), 'description')).toBeUndefined();
  });

  it('gives nothing for other errors', () => {
    expect(
      serverFieldError(new ApiError('x', 409, 'CONFLICT', { name: ['taken'] }), 'name'),
    ).toBeUndefined();
    expect(serverFieldError(new Error('x'), 'name')).toBeUndefined();
    expect(serverFieldError(null, 'name')).toBeUndefined();
    expect(serverFieldError(new ApiError('x', 400), 'name')).toBeUndefined();
  });
});
