export interface ProblemDetails {
  type?: string;
  title?: string;
  status: number;
  detail?: string;
  instance?: string;
  code?: string;
  errors?: unknown;
  details?: unknown;
  requestId?: string;
}

export const PROBLEM_JSON = 'application/problem+json';

export function isProblemContentType(contentType: string | null | undefined): boolean {
  return !!contentType && contentType.toLowerCase().includes(PROBLEM_JSON);
}

export function fromProblemDetails(problem: ProblemDetails): {
  success: false;
  error: { code: string; message: string; details?: unknown };
  metadata: { timestamp: string; path?: string; requestId?: string };
} {
  return {
    success: false,
    error: {
      code: problem.code ?? 'HTTP_ERROR',
      message:
        problem.detail ?? problem.title ?? `Request failed with status ${problem.status}`,
      ...((problem.details ?? problem.errors) !== undefined && {
        details: problem.details ?? problem.errors,
      }),
    },
    metadata: {
      timestamp: new Date().toISOString(),
      ...(problem.instance && { path: problem.instance }),
      ...(problem.requestId && { requestId: problem.requestId }),
    },
  };
}
